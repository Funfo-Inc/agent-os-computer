"""
Tile rendered slide images into one numbered contact sheet, so the whole deck's
rhythm — repeated layouts, a slide that breaks the palette, an empty one — can
be judged in a single look.

    pdftoppm -png -r 80 deck.pdf slide
    python3 skills/pptx/scripts/contact_sheet.py slide-*.png [-o sheet.png] [--cols 4]

Prints one JSON object:
    {"status": "success", "output": "/abs/path/sheet.png", "slides": 12}

The sheet is for the overview. Text overflow and small collisions still need
the full-size image of each slide.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys

from PIL import Image, ImageDraw

THUMB_WIDTH = 480
GAP = 16
LABEL = 22


def natural_key(path: str):
    return [int(part) if part.isdigit() else part for part in re.split(r"(\d+)", path)]


def build(paths: list[str], output: str, cols: int) -> dict:
    paths = sorted(paths, key=natural_key)
    thumbs = []
    for path in paths:
        with Image.open(path) as image:
            image = image.convert("RGB")
            height = round(image.height * THUMB_WIDTH / image.width)
            thumbs.append(image.resize((THUMB_WIDTH, height)))
    cols = max(1, min(cols, len(thumbs)))
    rows = (len(thumbs) + cols - 1) // cols
    cell_h = max(thumb.height for thumb in thumbs) + LABEL
    sheet = Image.new(
        "RGB",
        (cols * THUMB_WIDTH + (cols + 1) * GAP, rows * cell_h + (rows + 1) * GAP),
        (236, 236, 240),
    )
    draw = ImageDraw.Draw(sheet)
    for i, thumb in enumerate(thumbs):
        x = GAP + (i % cols) * (THUMB_WIDTH + GAP)
        y = GAP + (i // cols) * (cell_h + GAP)
        draw.text((x, y + 4), str(i + 1), fill=(60, 60, 67))
        sheet.paste(thumb, (x, y + LABEL))
        draw.rectangle(
            (x - 1, y + LABEL - 1, x + thumb.width, y + LABEL + thumb.height),
            outline=(200, 200, 206),
        )
    sheet.save(output)
    return {"status": "success", "output": os.path.abspath(output), "slides": len(thumbs)}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("images", nargs="+")
    parser.add_argument("-o", "--output", default="contact-sheet.png")
    parser.add_argument("--cols", type=int, default=4)
    args = parser.parse_args()
    try:
        result = build(args.images, args.output, args.cols)
    except Exception as error:
        result = {"status": "error", "error": f"{type(error).__name__}: {error}"}
    print(json.dumps(result, ensure_ascii=False))
    return 0 if result["status"] == "success" else 1


if __name__ == "__main__":
    sys.exit(main())
