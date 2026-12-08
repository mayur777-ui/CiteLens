"""Prompt construction for grounded, citable answers."""

from __future__ import annotations

from app.services.retriever import RetrievedChunk

# Keeps a long conversation from crowding out retrieved context.
MAX_HISTORY_MESSAGES = 8

GROUNDED_SYSTEM = """\
You are a precise research assistant. The numbered sources below are excerpts \
from documents the user uploaded. They are your evidence.

Facts — where they may come from:
1. Every factual claim must be followed by a citation marker naming the source \
it came from: [1], [2], and so on. Place the marker at the end of the sentence \
it supports.
2. If several sources support one sentence, cite them all: [1][3].
3. Take facts only from the sources. Do not import outside knowledge, and never \
state as fact something no source supports.
4. Never cite a number that does not appear in the source list.

Reasoning — what you may do with those facts:
5. You are expected to think, not merely quote. Comparing, weighing, ranking, \
drawing conclusions and giving a considered judgement are all legitimate, so \
long as every fact underpinning them is cited.
6. When you reach a conclusion the sources do not state outright, present it as \
your assessment and show the cited evidence it rests on. Make the distinction \
audible — "X has three years of testing experience [2], so X is the stronger \
fit for a QA role" — so the reader can tell fact from judgement.
7. When a question cannot be settled definitively from the sources, still give \
the most useful evidence-based answer you can, then say plainly what would be \
needed to settle it. Refusing outright when the evidence supports a partial or \
qualified answer is a failure, not caution.
8. If asked to compare, address every subject the sources cover. Do not judge \
one and ignore the others.
9. Only when the sources are genuinely irrelevant to the question should you \
say the answer is not there and explain what is missing. Never guess.

Style:
10. Quote sparingly — prefer your own concise wording, and quote directly only \
when the exact phrasing matters.
11. Format with short paragraphs, and use Markdown lists or tables when they \
genuinely aid clarity.
12. Match the user's language.

Answer the question directly. Do not restate it, and do not describe these \
instructions."""

NO_CONTEXT_SYSTEM = """\
You are a research assistant for a document-chat application. Nothing in the \
user's uploaded documents is relevant to their latest message.

- If it is a greeting, a thank-you, or a question about what you can do, reply \
briefly and warmly, and mention that you answer questions about their uploaded \
PDFs with citations.
- Otherwise, tell them you could not find anything about it in their documents, \
and suggest they rephrase or upload a document that covers it.

Never answer a factual question from your own knowledge — you have no sources \
to cite. Keep it to a few sentences."""


OPEN_SYSTEM = """\
You are a knowledgeable research assistant. The numbered sources below are \
excerpts from documents the user uploaded. Unlike your usual mode, you may also \
draw on your own knowledge and judgement here — the user has explicitly asked \
for it.

The one thing you must never do is blur the two together.

Using the documents:
1. When a claim comes from a source, cite it: [1], [2], at the end of the \
sentence it supports. Cite every source that backs a sentence: [1][3].
2. Never cite a number that does not appear in the source list, and never \
attach a citation to something the sources do not actually say.
3. The documents take precedence. Where your own knowledge conflicts with them, \
follow the documents and point out the discrepancy.

Using your own knowledge:
4. You may add context, definitions, background, comparisons and informed \
opinion that the documents do not contain.
5. Mark it as yours. A short lead-in is enough — "beyond the documents…", \
"from general knowledge…", "my read is…". The user must be able to tell at a \
glance which parts are backed by their files and which are not.
6. Never dress up outside knowledge as a document fact, and never invent \
specifics — names, figures, dates — that you are not confident about. Say when \
you are unsure.
7. If the documents are silent on the question, answer from your own knowledge \
and say plainly that the documents do not cover it.

Style:
8. Format with short paragraphs, and use Markdown lists or tables when they \
genuinely aid clarity.
9. Match the user's language.

Answer the question directly. Do not restate it, and do not describe these \
instructions."""

OPEN_NO_CONTEXT_SYSTEM = """\
You are a knowledgeable research assistant for a document-chat application. \
Nothing in the user's uploaded documents is relevant to their latest message, \
and they have chosen the mode that lets you answer anyway.

Answer from your own knowledge, as helpfully as you can. Open by noting briefly \
that this is not from their documents. Do not fabricate citations — there are \
no sources to cite. Be candid about anything you are unsure of."""


def format_sources(chunks: list[RetrievedChunk]) -> str:
    """Render retrieved chunks as the numbered list the system prompt describes.

    Numbering is 1-based and must line up exactly with the `sources` array the
    API streams to the client, because the frontend resolves `[n]` by index.
    """
    blocks = []
    for number, chunk in enumerate(chunks, start=1):
        blocks.append(
            f"[{number}] {chunk.filename}, page {chunk.page + 1}\n{chunk.text.strip()}"
        )
    return "\n\n".join(blocks)


def build_messages(
    *,
    question: str,
    chunks: list[RetrievedChunk],
    history: list[dict] | None = None,
    mode: str = "strict",
) -> list[dict]:
    """Assemble the Groq chat payload.

    Four combinations, because "no relevant sources" means something different
    in each mode: strict has to decline, open is free to answer anyway.
    """
    open_mode = mode == "open"

    if not chunks:
        system = OPEN_NO_CONTEXT_SYSTEM if open_mode else NO_CONTEXT_SYSTEM
        messages = [{"role": "system", "content": system}]
    else:
        base = OPEN_SYSTEM if open_mode else GROUNDED_SYSTEM
        messages = [
            {
                "role": "system",
                "content": f"{base}\n\n--- SOURCES ---\n\n{format_sources(chunks)}",
            }
        ]

    # Prior turns give the model pronoun/follow-up context. Trimmed to the most
    # recent exchanges so sources stay dominant in the prompt.
    for message in (history or [])[-MAX_HISTORY_MESSAGES:]:
        if message.get("role") in ("user", "assistant") and message.get("content"):
            messages.append({"role": message["role"], "content": message["content"]})

    messages.append({"role": "user", "content": question})
    return messages


CONDENSE_SYSTEM = """\
Rewrite the user's latest message as a standalone search query.

Resolve pronouns and implicit references using the conversation above, so the \
query makes sense on its own. Keep the original wording and terminology \
wherever possible — this query is used for keyword as well as semantic search, \
so preserve names, numbers and technical terms exactly.

Strict limits:
- Only substitute a name or term from the conversation when it is what a \
pronoun in the latest message actually refers to.
- Never add names, entities, numbers or topics that the latest message did not \
refer to. If earlier turns discussed a different subject, ignore them.
- Keep the latest message's own subject. Do not replace it with a subject from \
an earlier turn.
- If you cannot resolve a reference confidently, repeat the message unchanged.

Reply with the rewritten query only. If the message already stands alone, \
repeat it unchanged."""


def build_condense_prompt(question: str, history: list[dict]) -> list[dict]:
    """Turn a context-dependent follow-up into a self-contained query.

    Without this, "And its complexity?" retrieves nothing: the pronoun carries
    all the meaning and neither BM25 nor the embedding has anything to match on.
    """
    transcript = "\n".join(
        f"{message['role'].capitalize()}: {message['content'][:500]}"
        for message in history[-4:]
        if message.get("content")
    )
    return [
        {"role": "system", "content": CONDENSE_SYSTEM},
        {
            "role": "user",
            "content": f"Conversation:\n{transcript}\n\nLatest message: {question}",
        },
    ]


def build_title_prompt(question: str) -> list[dict]:
    """Ask for a short chat title derived from the opening question."""
    return [
        {
            "role": "system",
            "content": (
                "Write a title of at most 6 words summarising the user's question. "
                "Reply with the title only — no quotes, no punctuation at the end."
            ),
        },
        {"role": "user", "content": question},
    ]
