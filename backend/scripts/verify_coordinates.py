"""Visual proof that chunk rectangles land on the right text.

The citation feature depends entirely on chunk -> rectangle mapping being
correct, and that is not something a unit test can convincingly assert. This
script renders each page and paints every chunk's rectangles over it, so you can
confirm by eye.

Usage:
    python scripts/verify_coordinates.py <file.pdf> [--pages 3] [--out debug_out]

Each chunk gets its own colour. Boxes should sit snugly over lines of text; if
they are offset, scaled, or vertically flipped, the CropBox/rotation handling in
pdf_parser.py is wrong.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

# Allow running as `python scripts/verify_coordinates.py` from backend/.
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import pypdfium2 as pdfium  # noqa: E402
from PIL import Image, ImageDraw  # noqa: E402

from app.services.chunker import chunk_document  # noqa: E402
from app.services.pdf_parser import parse_pdf  # noqa: E402

PALETTE = [
    (239, 68, 68),
    (34, 197, 94),
    (59, 130, 246),
    (234, 179, 8),
    (168, 85, 247),
    (236, 72, 153),
    (20, 184, 166),
    (249, 115, 22),
]


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("pdf", type=Path)
    parser.add_argument("--pages", type=int, default=3, help="how many pages to render")
    parser.add_argument("--start", type=int, default=1, help="1-based first page to render")
    parser.add_argument("--out", type=Path, default=Path("debug_out"))
    parser.add_argument("--scale", type=float, default=2.0)
    args = parser.parse_args()

    args.out.mkdir(parents=True, exist_ok=True)

    document = parse_pdf(args.pdf)
    chunks = chunk_document(document)
    print(f"pages={document.page_count}  words={document.total_words}  chunks={len(chunks)}")

    by_page: dict[int, list] = {}
    for chunk in chunks:
        by_page.setdefault(chunk.page_index, []).append(chunk)

    rendered = pdfium.PdfDocument(str(args.pdf))
    problems = 0

    first = max(args.start - 1, 0)
    for page_index in range(first, min(first + args.pages, document.page_count)):
        parsed = document.pages[page_index]
        page = rendered[page_index]

        # Cross-check the two libraries agree on page geometry. A mismatch here
        # is the usual cause of offset highlights.
        pdfium_w, pdfium_h = page.get_size()
        if abs(pdfium_w - parsed.width) > 1.0 or abs(pdfium_h - parsed.height) > 1.0:
            print(
                f"  !! page {page_index + 1}: geometry mismatch "
                f"pdfplumber={parsed.width:.1f}x{parsed.height:.1f} "
                f"pdfium={pdfium_w:.1f}x{pdfium_h:.1f}"
            )
            problems += 1

        image = page.render(scale=args.scale).to_pil().convert("RGB")
        overlay = Image.new("RGBA", image.size, (0, 0, 0, 0))
        draw = ImageDraw.Draw(overlay)
        width, height = image.size

        page_chunks = by_page.get(page_index, [])
        for order, chunk in enumerate(page_chunks):
            colour = PALETTE[chunk.chunk_index % len(PALETTE)]
            for x0, top, x1, bottom in chunk.rects:
                box = [x0 * width, top * height, x1 * width, bottom * height]
                draw.rectangle(box, fill=(*colour, 60), outline=(*colour, 220), width=2)

        out_path = args.out / f"page_{page_index + 1:03d}.png"
        Image.alpha_composite(image.convert("RGBA"), overlay).convert("RGB").save(out_path)

        rect_total = sum(len(c.rects) for c in page_chunks)
        empty = sum(1 for c in page_chunks if not c.rects)
        if empty:
            print(f"  !! page {page_index + 1}: {empty} chunk(s) produced no rectangles")
            problems += 1
        print(f"  page {page_index + 1}: {len(page_chunks)} chunks, {rect_total} rects -> {out_path}")

    print("\nSample chunk text:")
    for chunk in chunks[:2]:
        preview = chunk.text[:180].replace("\n", " ")
        print(f"  [p{chunk.page_index + 1}] {preview}...")

    print("\nNo geometry problems detected." if not problems else f"\n{problems} problem(s) found.")
    return 1 if problems else 0


if __name__ == "__main__":
    raise SystemExit(main())
