"""Query -> ranked, citable chunks.

Most questions go through three stages:

1. **Hybrid recall.** Dense vectors catch paraphrase; BM25 catches exact tokens
   (names, figures, part numbers) that embeddings routinely blur. RRF fuses them.
2. **Cross-encoder rerank.** The bi-encoder scores query and chunk separately;
   the cross-encoder reads them together and is far more accurate over a short
   candidate list.
3. **Relevance floor.** Below it, we return nothing rather than feed the model
   weak context — that is what turns "I don't know" into a hallucination.

**Overview questions take a different path entirely.** "Summarise these", "read
those CVs", "compare the candidates" name no topic, so there is nothing for BM25
to match and nothing for the cross-encoder to score against. Every chunk lands
around -10, far below the floor, and the user gets "I could not find anything"
about documents that are sitting right there. Those questions are answered with
breadth instead — see `_is_overview_question`.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

from app.core.config import settings
from app.core.logging import get_logger
from app.services import embeddings, vector_store
from app.services.chunker import Rect

logger = get_logger(__name__)

# Asking *for* an overview: summarise, describe, list, compare, go through…
#
# This can afford to be generous. A false positive only tops up a result set
# that search already left short, so the cost of over-matching is a few extra
# excerpts from documents the user selected anyway.
_OVERVIEW_VERB = re.compile(
    r"("
    r"\b(?:summar(?:y|ise|ize|ising|izing)|overview|outline|recap|gist|tl;?dr)\b|"
    r"\b(?:describe|explain|compare|contrast|review|analyse|analyze|assess)\b|"
    r"\b(?:read|go through|walk me through|look at|check|see|list|extract)\b|"
    r"\b(?:key|main|important) (?:points?|findings?|details?)\b|"
    r"\b(?:takeaways?|highlights?)\b|"
    r"\btell me\b|\bcontains?\b|"
    r"\bwhat(?:'s| is| are)? (?:in|inside|written in)\b|"
    r"\babout\s*[?.!]*\s*$"  # "…what is this paper about?"
    r")",
    re.IGNORECASE,
)

# …*of the documents themselves*, rather than of some topic inside them.
_DOCUMENT_REFERENT = re.compile(
    r"\b("
    r"these|those|them|both|all of (?:them|these|those)|"
    # A determiner may be separated from the noun by a count or adjective:
    # "the three candidates", "my two uploaded reports".
    r"(?:the|my|this|each|every|any|uploaded|attached|selected)\s+"
    r"(?:\w+\s+){0,2}"
    r"(?:document|file|pdf|paper|report|cv|resume|candidate|applicant|"
    r"attachment)s?|"
    r"documents?|files?|pdfs?|cvs?|resumes?|candidates?|applicants?"
    r")\b",
    re.IGNORECASE,
)

# Judgement and comparison: "whose CV is better", "who is most likely to…".
# These are document-level too — the answer depends on weighing every document
# against the others, so retrieving the passages that happen to match a few
# words leaves the model unable to compare at all.
_COMPARATIVE = re.compile(
    r"\b("
    r"better|best|worse|worst|strong(?:er|est)|weak(?:er|est)|"
    r"more|most|less|least|higher|highest|lower|lowest|"
    r"likely|suitable|qualified|experienced|impressive|competent|"
    r"rank|ranking|prefer|preferable|choose|pick|hire|shortlist|recommend|"
    r"stands? out|top candidate|fit for|suited"
    r")\b",
    re.IGNORECASE,
)

# "who", "whose", "which" turn a comparison into a question *about* the set.
_SUBJECT_QUESTION = re.compile(r"\b(who|whose|whom|which)\b", re.IGNORECASE)

# Self-contained overview requests that name no referent at all.
_BARE_OVERVIEW = re.compile(
    r"^\s*("
    r"summar(?:y|ise|ize)(\s+(it|this|that))?|tl;?dr|overview|recap|"
    r"what(?:'s| is| are)? (?:this|it|these) about|"
    r"what (?:do|does) (?:this|it|these|they) say"
    r")\s*[.?!]*\s*$",
    re.IGNORECASE,
)


def is_overview_question(query: str) -> bool:
    """True when the user is asking about the documents rather than a topic.

    Deliberately a pattern match, not an LLM call: this sits on the critical
    path before the first token, and a wrong answer here is cheap — an overview
    misread as a search still runs a normal search, and a search misread as an
    overview still hands the model real excerpts from the selected documents,
    which it is instructed to use only if they actually cover the question.
    """
    if _BARE_OVERVIEW.match(query):
        return True
    if _OVERVIEW_VERB.search(query) and _DOCUMENT_REFERENT.search(query):
        return True
    # "whose CV is better?" / "who is more likely to get hired?" — a judgement
    # across the whole set, whether or not it names the documents explicitly.
    return bool(
        _COMPARATIVE.search(query)
        and (_SUBJECT_QUESTION.search(query) or _DOCUMENT_REFERENT.search(query))
    )


def _overview_chunks(query: str, document_ids: list[str] | None) -> list[RetrievedChunk]:
    """Answer an overview question with coverage across every selected document."""
    budget = max(settings.overview_top_k, 1)

    # First pass only counts the documents in scope, so the budget can be split
    # evenly instead of being spent entirely on whichever document sorts first.
    probe = vector_store.sample_by_document(
        document_ids=document_ids, per_document=budget
    )
    if not probe:
        logger.info("Overview: no indexed chunks in scope for %r", query[:60])
        return []

    document_count = len({hit.document_id for hit in probe})
    per_document = max(1, budget // document_count)

    kept: dict[str, int] = {}
    hits = []
    for hit in probe:  # already ordered by document, then chunk_index
        if kept.get(hit.document_id, 0) >= per_document:
            continue
        kept[hit.document_id] = kept.get(hit.document_id, 0) + 1
        hits.append(hit)

    logger.info(
        "Overview: %d chunks across %d document(s) for %r",
        len(hits),
        document_count,
        query[:60],
    )
    return [
        RetrievedChunk(
            document_id=hit.document_id,
            filename=hit.filename,
            page=hit.page,
            chunk_index=hit.chunk_index,
            text=hit.text,
            rects=hit.rects,
            score=hit.score,
        )
        for hit in hits
    ]


@dataclass(frozen=True)
class RetrievedChunk:
    document_id: str
    filename: str
    page: int  # 0-based
    chunk_index: int
    text: str
    rects: list[Rect]
    score: float  # cross-encoder logit


def _normalise(text: str) -> str:
    return " ".join(text.lower().split())


def _is_duplicate(candidate: str, accepted: list[str]) -> bool:
    """Reject chunks that mostly repeat one already selected.

    Consecutive chunks share `chunk_overlap` characters by construction, so
    without this the model often receives the same sentences twice and cites
    two "different" sources that are really one.
    """
    normalised = _normalise(candidate)
    if not normalised:
        return True

    for previous in accepted:
        if normalised in previous or previous in normalised:
            return True

        shorter, longer = sorted((normalised, previous), key=len)
        # Cheap containment probe on the shorter chunk's middle section.
        probe = shorter[len(shorter) // 4 : len(shorter) // 4 + 120]
        if len(probe) >= 60 and probe in longer:
            return True

    return False


def retrieve(
    query: str,
    *,
    document_ids: list[str] | None = None,
    top_k: int | None = None,
    mode: str = "strict",
) -> list[RetrievedChunk]:
    """Return the best chunks for a question, most relevant first."""
    query = query.strip()
    if not query:
        return []

    top_k = top_k or settings.retrieval_top_k
    overview = is_overview_question(query)
    floor = (
        settings.open_relevance_floor
        if mode == "open"
        else settings.relevance_floor
    )

    candidates = vector_store.hybrid_search(
        dense_query=embeddings.embed_query(query),
        sparse_query=embeddings.sparse_query(query),
        document_ids=document_ids,
        limit=settings.retrieval_candidates,
    )
    if not candidates:
        logger.info("No candidates for query %r", query[:60])
        return _overview_chunks(query, document_ids) if overview else []

    scores = embeddings.rerank(query, [hit.text for hit in candidates])
    ranked = sorted(zip(candidates, scores), key=lambda pair: pair[1], reverse=True)

    selected: list[RetrievedChunk] = []
    accepted_texts: list[str] = []

    for hit, score in ranked:
        if len(selected) >= top_k:
            break
        if score < floor:
            break  # ranked descending, so everything after is worse too
        if _is_duplicate(hit.text, accepted_texts):
            continue

        selected.append(
            RetrievedChunk(
                document_id=hit.document_id,
                filename=hit.filename,
                page=hit.page,
                chunk_index=hit.chunk_index,
                text=hit.text,
                rects=hit.rects,
                score=float(score),
            )
        )
        accepted_texts.append(_normalise(hit.text))

    logger.info(
        "Retrieved %d/%d chunks for %r (best score %.2f)",
        len(selected),
        len(candidates),
        query[:60],
        ranked[0][1],
    )

    # An overview question that search could not fill: top up with coverage
    # across the selected documents. Search results are kept and come first —
    # this only ever adds, so a question misread as an overview cannot lose the
    # hits it legitimately found.
    if overview and len(selected) < top_k:
        selected = _top_up_with_coverage(query, selected, document_ids)

    return selected


def _top_up_with_coverage(
    query: str,
    selected: list[RetrievedChunk],
    document_ids: list[str] | None,
) -> list[RetrievedChunk]:
    """Extend a thin result set with a spread of chunks from each document."""
    seen = {(chunk.document_id, chunk.chunk_index) for chunk in selected}
    budget = max(settings.overview_top_k, len(selected))

    combined = list(selected)
    for chunk in _overview_chunks(query, document_ids):
        if len(combined) >= budget:
            break
        if (chunk.document_id, chunk.chunk_index) in seen:
            continue
        seen.add((chunk.document_id, chunk.chunk_index))
        combined.append(chunk)

    if len(combined) > len(selected):
        logger.info(
            "Overview top-up: %d search + %d coverage chunk(s)",
            len(selected),
            len(combined) - len(selected),
        )
    return combined
