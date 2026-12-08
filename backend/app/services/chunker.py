"""Turn parsed pages into retrievable chunks that remember where they came from.

Chunks are built per page (never spanning a page boundary) so that every chunk
maps to exactly one page of highlight rectangles. Packing is sentence-aware:
splitting mid-sentence hurts both embedding quality and the readability of a
quoted citation.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

from app.core.config import settings
from app.services.pdf_parser import ParsedDocument, ParsedPage, Word

# Rect coordinates are fractions of page width/height, so the frontend can
# scale them to whatever size it renders the page at.
Rect = tuple[float, float, float, float]


@dataclass
class Chunk:
    page_index: int  # 0-based
    chunk_index: int  # 0-based, unique within the document
    text: str
    rects: list[Rect] = field(default_factory=list)


# Sentence boundary: punctuation followed by whitespace, or a blank line.
_BOUNDARY = re.compile(r"(?<=[.!?])[\"')\]]*\s+|\n{2,}")

# Tokens that end in a period but rarely end a sentence.
_ABBREVIATIONS = {
    "mr", "mrs", "ms", "dr", "prof", "sr", "jr", "st",
    "inc", "ltd", "co", "corp", "dept", "univ",
    "fig", "eq", "no", "vol", "pp", "ch", "sec", "ref",
    "vs", "etc", "al", "approx", "est", "min", "max",
    "e.g", "i.e", "cf", "viz",
    "jan", "feb", "mar", "apr", "jun", "jul", "aug", "sep", "sept", "oct", "nov", "dec",
}


def _is_false_boundary(text: str, position: int) -> bool:
    """True if the candidate split at `position` is an abbreviation or initial."""
    head = text[:position].rstrip("\"')] \n")
    if not head.endswith("."):
        return False  # split came from a blank line, always genuine

    last = head[:-1].split()[-1].lower() if head[:-1].split() else ""
    if last in _ABBREVIATIONS:
        return True
    # Single letters: "J. Smith", "Section A."
    if len(last) == 1 and last.isalpha():
        return True
    # Decimals that survived tokenisation, e.g. "3.14"
    if last.isdigit() and position < len(text) and text[position:position + 1].isdigit():
        return True
    return False


def split_sentences(text: str) -> list[tuple[int, int]]:
    """Return (start, end) character spans of each sentence."""
    if not text.strip():
        return []

    spans: list[tuple[int, int]] = []
    start = 0
    for match in _BOUNDARY.finditer(text):
        end = match.start()
        if end <= start or _is_false_boundary(text, end):
            continue
        spans.append((start, end))
        start = match.end()

    if start < len(text):
        spans.append((start, len(text)))

    return [(s, e) for s, e in spans if text[s:e].strip()]


def _hard_split(span: tuple[int, int], limit: int) -> list[tuple[int, int]]:
    """Break a pathologically long 'sentence' into limit-sized pieces."""
    start, end = span
    if end - start <= limit:
        return [span]
    return [(pos, min(pos + limit, end)) for pos in range(start, end, limit)]


def _pack_sentences(
    sentences: list[tuple[int, int]], size: int, overlap: int
) -> list[tuple[int, int]]:
    """Group sentence spans into chunk spans of roughly `size` characters."""
    if not sentences:
        return []

    # Guarantee forward progress even with an absurd overlap setting.
    overlap = min(overlap, max(size - 1, 0))

    chunks: list[tuple[int, int]] = []
    current: list[tuple[int, int]] = []
    current_len = 0

    for sentence in sentences:
        for piece in _hard_split(sentence, size):
            piece_len = piece[1] - piece[0]

            if current and current_len + piece_len > size:
                chunks.append((current[0][0], current[-1][1]))

                # Retain trailing sentences until `overlap` chars are carried over.
                carried: list[tuple[int, int]] = []
                carried_len = 0
                for previous in reversed(current):
                    previous_len = previous[1] - previous[0]
                    if carried_len + previous_len > overlap:
                        break
                    carried.insert(0, previous)
                    carried_len += previous_len
                current = carried
                current_len = carried_len

            current.append(piece)
            current_len += piece_len

    if current:
        chunks.append((current[0][0], current[-1][1]))

    return chunks


def _words_in_span(page: ParsedPage, start: int, end: int) -> list[Word]:
    """Words whose character span overlaps [start, end)."""
    return [
        page.words[i]
        for i, (word_start, word_end) in enumerate(page.spans)
        if word_start < end and word_end > start
    ]


def words_to_rects(words: list[Word], width: float, height: float) -> list[Rect]:
    """Collapse words into one normalised rectangle per visual line.

    Words arrive in reading order, so a line break is detected by a downward
    jump larger than half the current line's height.
    """
    if not words or width <= 0 or height <= 0:
        return []

    lines: list[list[Word]] = [[words[0]]]
    for word in words[1:]:
        previous = lines[-1][-1]
        tolerance = max(previous.height * 0.5, 1.0)
        if abs(word.top - previous.top) > tolerance:
            lines.append([word])
        else:
            lines[-1].append(word)

    rects: list[Rect] = []
    for line in lines:
        x0 = min(w.x0 for w in line) / width
        x1 = max(w.x1 for w in line) / width
        top = min(w.top for w in line) / height
        bottom = max(w.bottom for w in line) / height

        # Clamp: a word can sit fractionally outside the CropBox.
        x0, x1 = max(0.0, x0), min(1.0, x1)
        top, bottom = max(0.0, top), min(1.0, bottom)
        if x1 > x0 and bottom > top:
            rects.append((round(x0, 5), round(top, 5), round(x1, 5), round(bottom, 5)))

    return rects


def chunk_document(
    document: ParsedDocument,
    *,
    size: int | None = None,
    overlap: int | None = None,
) -> list[Chunk]:
    """Produce chunks with page-relative highlight rectangles."""
    size = size or settings.chunk_size
    overlap = overlap if overlap is not None else settings.chunk_overlap

    chunks: list[Chunk] = []
    counter = 0

    for page in document.pages:
        for start, end in _pack_sentences(split_sentences(page.text), size, overlap):
            text = page.text[start:end].strip()
            if not text:
                continue

            words = _words_in_span(page, start, end)
            chunks.append(
                Chunk(
                    page_index=page.index,
                    chunk_index=counter,
                    text=text,
                    rects=words_to_rects(words, page.width, page.height),
                )
            )
            counter += 1

    return chunks
