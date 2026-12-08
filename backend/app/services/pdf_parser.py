"""PDF text extraction that preserves per-word geometry.

The highlighting feature lives or dies here: every word we extract carries its
bounding box, so a chunk can later be traced back to the exact rectangles it
occupies on the page.

Coordinate system
-----------------
pdfplumber reports `top`/`bottom` measured downward from the top of the page,
which is the same orientation pdf.js uses when it renders — no Y-flip needed.

Two subtleties are handled explicitly:

* **CropBox offset.** Word coordinates are absolute within the MediaBox, but
  viewers render the CropBox. We subtract `page.bbox` origin so that (0,0) is
  the top-left of what the user actually sees.
* **Page rotation.** pdfplumber applies `/Rotate` to both `page.width/height`
  and the word coordinates, matching pdf.js's rotated viewport. Normalising
  against `page.bbox` therefore stays correct for rotated pages.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

import pdfplumber

from app.core.exceptions import NoExtractableTextError
from app.core.logging import get_logger

logger = get_logger(__name__)


@dataclass(frozen=True)
class Word:
    """A single word with its box, in CropBox-relative points."""

    text: str
    x0: float
    top: float
    x1: float
    bottom: float

    @property
    def height(self) -> float:
        return self.bottom - self.top


@dataclass
class ParsedPage:
    index: int  # 0-based
    width: float
    height: float
    words: list[Word]
    text: str
    # Character span in `text` for each word, parallel to `words`.
    spans: list[tuple[int, int]]


@dataclass
class ParsedDocument:
    pages: list[ParsedPage]

    @property
    def page_count(self) -> int:
        return len(self.pages)

    @property
    def total_words(self) -> int:
        return sum(len(p.words) for p in self.pages)


def _build_page_text(words: list[Word]) -> tuple[str, list[tuple[int, int]]]:
    """Join words into readable text while recording each word's char span.

    Words that start a new visual line are separated by a newline rather than a
    space, which keeps the text legible for the LLM and helps sentence
    splitting without complicating the offset map.
    """
    parts: list[str] = []
    spans: list[tuple[int, int]] = []
    cursor = 0
    prev: Word | None = None

    for word in words:
        if prev is not None:
            # A new line starts when the baseline moves by more than half the
            # previous word's height — robust to sub-pixel jitter within a line.
            # Compared absolutely so that jumping *up* into a new table column
            # also breaks the line, matching `words_to_rects`.
            tolerance = max(prev.height * 0.5, 1.0)
            separator = "\n" if abs(word.top - prev.top) > tolerance else " "
            parts.append(separator)
            cursor += len(separator)

        start = cursor
        parts.append(word.text)
        cursor += len(word.text)
        spans.append((start, cursor))
        prev = word

    return "".join(parts), spans


def parse_pdf(
    path: Path, *, on_progress: Callable[[int, int], None] | None = None
) -> ParsedDocument:
    """Extract words + geometry from every page.

    `on_progress(pages_done, page_total)` is called after each page. Parsing is
    the slowest phase for large documents, so the UI needs this to avoid sitting
    at a frozen percentage.

    Raises `NoExtractableTextError` when the file yields no selectable text at
    all, which almost always means it is a scan and needs OCR.
    """
    pages: list[ParsedPage] = []

    with pdfplumber.open(str(path)) as pdf:
        total = len(pdf.pages)
        for index, page in enumerate(pdf.pages):
            # bbox is the CropBox: (x0, top, x1, bottom) in MediaBox space.
            origin_x, origin_y, far_x, far_y = page.bbox
            width = far_x - origin_x
            height = far_y - origin_y

            if width <= 0 or height <= 0:  # malformed page; skip rather than crash
                logger.warning("Page %d has a degenerate bbox, skipping", index + 1)
                if on_progress:
                    on_progress(index + 1, total)
                continue

            raw_words = page.extract_words(
                use_text_flow=True,
                keep_blank_chars=False,
                extra_attrs=[],
            )

            words = [
                Word(
                    text=w["text"],
                    x0=w["x0"] - origin_x,
                    top=w["top"] - origin_y,
                    x1=w["x1"] - origin_x,
                    bottom=w["bottom"] - origin_y,
                )
                for w in raw_words
                if w["text"].strip()
            ]

            text, spans = _build_page_text(words)
            pages.append(
                ParsedPage(
                    index=index,
                    width=width,
                    height=height,
                    words=words,
                    text=text,
                    spans=spans,
                )
            )

            # pdfplumber keeps per-page caches that dominate memory on large
            # documents; we already have everything we need from this page.
            page.flush_cache()

            if on_progress:
                on_progress(index + 1, total)

    document = ParsedDocument(pages=pages)

    if document.total_words == 0:
        raise NoExtractableTextError(
            "This PDF contains no selectable text. It is most likely a scanned "
            "image — run it through OCR first, then upload again."
        )

    logger.info(
        "Parsed %s: %d pages, %d words",
        path.name,
        document.page_count,
        document.total_words,
    )
    return document
