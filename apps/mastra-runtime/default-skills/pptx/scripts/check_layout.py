"""
Check a deck's geometry and text for the mistakes a render can hide in a small
thumbnail, and report them as JSON so the calling agent can fix them before it
looks at the slides.

    python3 skills/pptx/scripts/check_layout.py deck.pptx [--margin 0.3]

Prints one JSON object:
    {"status": "clean", "slides": 12, "issues": []}
    {"status": "issues", "slides": 12, "issues": [
        {"slide": 3, "shape": "TextBox 7", "kind": "off-slide", "detail": "..."}]}

Kinds:
- off-slide            the shape's box runs past a slide edge
- near-edge            a text box sits closer than --margin inches to an edge
- text-overlap         two text-bearing shapes share space
- empty-placeholder    a kept placeholder holds no text (PowerPoint shows
                       "Click to add text" while editing)
- possible-placeholder text that looks like leftover template or draft text
- small-text           an explicit font size under 10 pt

This is geometry, not layout: python-pptx cannot tell whether text overflows
its own box. Rendering and looking at every slide is still required.
"""

import argparse
import json
import re
import sys

from pptx import Presentation
from pptx.util import Emu, Pt

EMU_PER_INCH = 914400
LEFTOVER = re.compile(
    r"lorem|ipsum|\bTODO\b|\bTBD\b|\[insert|click to (add|edit)|xxxx|〇〇|○○|ＸＸ",
    re.IGNORECASE,
)


def inches(value: int) -> float:
    return round(value / EMU_PER_INCH, 2)


def box(shape):
    if None in (shape.left, shape.top, shape.width, shape.height):
        return None
    return (shape.left, shape.top, shape.left + shape.width, shape.top + shape.height)


def text_of(shape) -> str:
    return shape.text_frame.text.strip() if shape.has_text_frame else ""


def overlap_area(a, b) -> int:
    width = min(a[2], b[2]) - max(a[0], b[0])
    height = min(a[3], b[3]) - max(a[1], b[1])
    return width * height if width > 0 and height > 0 else 0


def check(path: str, margin_in: float) -> dict:
    prs = Presentation(path)
    slide_w, slide_h = prs.slide_width, prs.slide_height
    margin = int(margin_in * EMU_PER_INCH)
    issues = []

    def report(slide_no, shape, kind, detail):
        issues.append({"slide": slide_no, "shape": shape.name, "kind": kind, "detail": detail})

    for slide_no, slide in enumerate(prs.slides, 1):
        texts = []
        for shape in slide.shapes:
            b = box(shape)
            text = text_of(shape)

            if b:
                past = [side for side, over in (
                    ("left", -b[0]), ("top", -b[1]),
                    ("right", b[2] - slide_w), ("bottom", b[3] - slide_h),
                ) if over > Emu(Pt(1))]
                if past:
                    report(slide_no, shape, "off-slide",
                           f"runs past the {', '.join(past)} edge "
                           f"(box {inches(b[0])},{inches(b[1])} to {inches(b[2])},{inches(b[3])} in; "
                           f"slide {inches(slide_w)} x {inches(slide_h)} in)")
                elif text and min(b[0], b[1], slide_w - b[2], slide_h - b[3]) < margin:
                    report(slide_no, shape, "near-edge",
                           f"text sits within {margin_in} in of the slide edge")
                if text:
                    texts.append((shape, b))

            if shape.is_placeholder and shape.has_text_frame and not text:
                report(slide_no, shape, "empty-placeholder",
                       "fill it or remove it from the slide")
            if text and LEFTOVER.search(text):
                report(slide_no, shape, "possible-placeholder",
                       f"looks like leftover text: {text[:60]!r}")
            small = next((
                run for paragraph in shape.text_frame.paragraphs for run in paragraph.runs
                if run.font.size is not None and run.font.size < Pt(10) and run.text.strip()
            ), None) if shape.has_text_frame else None
            if small:
                report(slide_no, shape, "small-text",
                       f"{small.font.size.pt:g} pt: {small.text.strip()[:40]!r}")

        for i, (a, box_a) in enumerate(texts):
            for b, box_b in texts[i + 1:]:
                shared = overlap_area(box_a, box_b)
                smaller = min(
                    (box_a[2] - box_a[0]) * (box_a[3] - box_a[1]),
                    (box_b[2] - box_b[0]) * (box_b[3] - box_b[1]),
                )
                if smaller and shared / smaller > 0.02:
                    report(slide_no, a, "text-overlap", f"shares space with {b.name!r}")

    return {
        "status": "issues" if issues else "clean",
        "slides": len(prs.slides),
        "issues": issues,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("deck")
    parser.add_argument("--margin", type=float, default=0.3,
                        help="minimum distance (inches) between text and the slide edge")
    args = parser.parse_args()
    try:
        result = check(args.deck, args.margin)
    except Exception as error:  # a deck python-pptx cannot open is itself the finding
        result = {"status": "error", "error": f"{type(error).__name__}: {error}"}
    print(json.dumps(result, ensure_ascii=False, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main())
