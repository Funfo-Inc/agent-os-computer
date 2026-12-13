"""
Map a company template before building on it: every layout with its
placeholders (idx, type, name, position in inches), where each layout's body
area starts, and the sample slides the template ships with.

    python3 skills/pptx/scripts/inventory.py template.pptx
    python3 skills/pptx/scripts/inventory.py template.potx

Prints one JSON object. Placeholders are addressed by `idx` when you fill
them; `body_top` is the top of a layout's body (or object) placeholder — the
line free shapes, tables and charts should start below, because templates
often leave a gap under the title that the title's own box does not show.

A .potx (PowerPoint template) is read from a temporary copy whose package type
is switched to a presentation, the same switch `open_template` in
`references/python-pptx-recipes.md` makes when you build from one.
"""

from __future__ import annotations

import json
import os
import sys
import tempfile
import zipfile

from pptx import Presentation

EMU_PER_INCH = 914400
TEMPLATE_TYPE = b"presentationml.template.main+xml"
PRESENTATION_TYPE = b"presentationml.presentation.main+xml"
BODY_TYPES = {"BODY", "OBJECT"}


def as_presentation_copy(path: str, workdir: str) -> str:
    target = os.path.join(workdir, "template.pptx")
    with zipfile.ZipFile(path) as source, zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as out:
        for item in source.infolist():
            data = source.read(item.filename)
            if item.filename == "[Content_Types].xml":
                data = data.replace(TEMPLATE_TYPE, PRESENTATION_TYPE)
            out.writestr(item, data)
    return target


def inches(value) -> float | None:
    return None if value is None else round(value / EMU_PER_INCH, 2)


def placeholder(ph) -> dict:
    fmt = ph.placeholder_format
    return {
        "idx": fmt.idx,
        "type": fmt.type.name if fmt.type is not None else None,
        "name": ph.name,
        "x": inches(ph.left), "y": inches(ph.top),
        "w": inches(ph.width), "h": inches(ph.height),
    }


def inventory(path: str) -> dict:
    with tempfile.TemporaryDirectory() as workdir:
        source = as_presentation_copy(path, workdir) if path.lower().endswith(".potx") else path
        prs = Presentation(source)
        layouts = []
        for index, layout in enumerate(prs.slide_layouts):
            holders = [placeholder(ph) for ph in layout.placeholders]
            body = [h["y"] for h in holders if h["type"] in BODY_TYPES and h["y"] is not None]
            layouts.append({
                "index": index,
                "name": layout.name,
                "placeholders": holders,
                "body_top": min(body) if body else None,
            })
        slides = []
        for number, slide in enumerate(prs.slides, 1):
            title = slide.shapes.title
            slides.append({
                "slide": number,
                "layout": slide.slide_layout.name,
                "title": title.text_frame.text.strip()[:80] if title is not None and title.has_text_frame else None,
            })
        return {
            "status": "success",
            "slide_size_in": [inches(prs.slide_width), inches(prs.slide_height)],
            "layouts": layouts,
            "sample_slides": slides,
        }


def main() -> int:
    if len(sys.argv) != 2:
        print(__doc__.strip().split("\n\n")[1], file=sys.stderr)
        return 2
    try:
        result = inventory(sys.argv[1])
    except Exception as error:
        result = {"status": "error", "error": f"{type(error).__name__}: {error}"}
    print(json.dumps(result, ensure_ascii=False, indent=1))
    return 0 if result["status"] == "success" else 1


if __name__ == "__main__":
    sys.exit(main())
