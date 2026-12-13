"""Create an offline, editable HTML starter in one of three art directions.

python3 skills/html-design/scripts/create_deck.py editorial review.html --image photo.jpg
python3 skills/html-design/scripts/create_deck.py signal pitch.html
python3 skills/html-design/scripts/create_deck.py documentary story.html --image photo.jpg

Replace the four sample slides with the person's content. Keep the player,
embedded fonts, print CSS and audit. No network requests or extra packages.
"""

import argparse
import base64
import html
from pathlib import Path
import re

ASSETS = Path(__file__).resolve().parents[1] / "assets"
STYLES = ("editorial", "signal", "documentary")
FONT_FILES = {
    "Manrope": [("Manrope-Regular.ttf", "normal", 400), ("Manrope-Bold.ttf", "normal", 700)],
    "Instrument Serif": [("InstrumentSerif-Regular.ttf", "normal", 400), ("InstrumentSerif-Italic.ttf", "italic", 400)],
    "Barlow Condensed": [("BarlowCondensed-Bold.ttf", "normal", 700)],
}


def data_uri(path, mime):
    return "data:" + mime + ";base64," + base64.b64encode(Path(path).read_bytes()).decode("ascii")


def image_uri(path):
    data = Path(path).read_bytes()
    if data.startswith(b"\xff\xd8\xff"):
        mime = "image/jpeg"
    elif data.startswith(b"\x89PNG\r\n\x1a\n"):
        mime = "image/png"
    elif data.startswith(b"RIFF") and data[8:12] == b"WEBP":
        mime = "image/webp"
    else:
        raise ValueError("Use a JPEG, PNG or WebP image (SVG/HTML is not accepted as a photograph)")
    return "data:" + mime + ";base64," + base64.b64encode(data).decode("ascii")


def font_css(style):
    families = ["Manrope"] + ({"editorial": ["Instrument Serif"], "signal": ["Barlow Condensed"]}.get(style, []))
    css = []
    for family in families:
        for name, font_style, weight in FONT_FILES[family]:
            css.append(f'@font-face{{font-family:"{family}";font-style:{font_style};font-weight:{weight};'
                       f'src:url("{data_uri(ASSETS / "fonts" / name, "font/ttf")}") format("truetype")}}')
    return "\n".join(css)


def sample_chart(style):
    """SVG geometry from the sample numbers, with a zero baseline and explicit units."""
    accent, old, ink, line = {
        "editorial": ("#a4422b", "#c9c6ba", "#42463d", "#d1cec3"),
        "signal": ("#244ce5", "#b8beb0", "#33382e", "#d6d8ce"),
        "documentary": ("#235f55", "#a9bab4", "#344a43", "#c6d3cd"),
    }[style]
    wide = style == "documentary"
    width, height, left, bar = (1040, 280, 44, 42) if wide else (600, 400, 40, 35)
    bottom, top = height - 36, 60
    band = (width - left - 15) / 4
    parts = [f'<svg viewBox="0 0 {width} {height}" role="img" aria-label="Illustrative revenue in millions of yen. '
             'FY25: 12, 12.8, 13.2, 14. FY26: 13.4, 15, 16.6, 17.8. Scale starts at zero.">',
             f'<g font-size="{19 if wide else 17}" fill="{ink}">']
    for tick in (0, 10, 20):
        y = bottom - tick / 20 * (bottom - top)
        parts.append(f'<line x1="{left}" x2="{width - 15}" y1="{y}" y2="{y}" stroke="{line}"/>'
                     f'<text x="{left - 10}" y="{y + 6}" text-anchor="end">{tick}</text>')
    for offset, color, label in [(207, old, "FY25"), (105, accent, "FY26")]:
        parts.append(f'<rect x="{width - offset}" y="11" width="12" height="12" fill="{color}"/>'
                     f'<text x="{width - offset + 20}" y="23">{label}</text>')
    for i, (before, now) in enumerate(zip([12, 12.8, 13.2, 14], [13.4, 15, 16.6, 17.8])):
        x = left + band * (i + .5)
        h1, h2 = before / 20 * (bottom - top), now / 20 * (bottom - top)
        parts.append(f'<rect x="{x - bar - 4}" y="{bottom - h1}" width="{bar}" height="{h1}" fill="{old}"/>'
                     f'<rect x="{x + 4}" y="{bottom - h2}" width="{bar}" height="{h2}" fill="{accent}"/>'
                     f'<text x="{x + bar / 2 + 4}" y="{bottom - h2 - 12}" text-anchor="middle" fill="{accent}">{now}</text>'
                     f'<text x="{x}" y="{height - 8}" text-anchor="middle">Q{i + 1}</text>')
    return "".join(parts) + "</g></svg>"


def create(style, image=None, image_credit="", lang="en"):
    if style not in STYLES:
        raise ValueError(f"Choose one of {', '.join(STYLES)}")
    if style == "documentary" and image is None:
        raise ValueError("Documentary needs --image with a relevant local photograph")
    source = (ASSETS / "art-directions.html").read_text(encoding="utf-8")
    css = re.search(r"<style>(.*?)</style>", source, re.S).group(1)
    slides = re.findall(r'<template id="' + style + r'-\d">(.*?)</template>', source, re.S)
    uri = image_uri(image) if image else None
    content = []
    for index, slide in enumerate(slides):
        if uri:
            slide = slide.replace("__IMAGE__", uri)
        else:
            slide = re.sub(r'<div class="cover-photo">.*?</div>', "", slide, flags=re.S)
            slide = slide.replace('class="slide editorial cover"', 'class="slide editorial cover no-image"')
        slide = re.sub(r'<div class="chart-wrap" data-chart="[a-z]+"></div>',
                       lambda _: '<div class="chart-wrap">' + sample_chart(style) + '</div>', slide)
        note = "Design starter: illustrative figures and copy. Replace with the person's content before delivery."
        if image_credit:
            note += " Image: " + image_credit
        slide = slide.replace('</article>', '<aside class="notes">' + html.escape(note) + '</aside></article>')
        if index == 0:
            slide = slide.replace('</article>', '<p class="sample-label">Design starter / sample content</p></article>')
        content.append(slide)
    licenses = "\n".join(p.read_text(encoding="utf-8") for p in sorted((ASSETS / "fonts").glob("*-OFL.txt")))
    # CSS, player code and fonts are trusted bundled files; all caller text is escaped.
    return ('<!doctype html>\n<html lang="' + html.escape(lang, quote=True) + '"><head>\n'
            '<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
            '<title>' + style.title() + ' deck starter</title>\n<style>\n' + font_css(style) + '\n' + css + '\n'
            + (ASSETS / "deck-player.css").read_text(encoding="utf-8") + '</style>\n'
            '<!-- Font licenses\n' + licenses.replace("--", "—") + '\n--></head><body>\n'
            '<main id="deck" class="deck">' + '\n'.join(content) + '</main>\n'
            '<nav class="hud" aria-label="Presentation controls"><button id="previous" aria-label="Previous slide">←</button>'
            '<span id="counter" aria-live="polite"></span><button id="next" aria-label="Next slide">→</button>'
            '<button id="notes-toggle">Notes</button></nav>\n<script>\n'
            + (ASSETS / "deck-player.js").read_text(encoding="utf-8") + '\n</script></body></html>')


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("style", choices=STYLES)
    parser.add_argument("output", type=Path)
    parser.add_argument("--image", type=Path)
    parser.add_argument("--image-credit", default="")
    parser.add_argument("--lang", default="en", help="Sets locale-specific font fallbacks; sample copy stays English")
    args = parser.parse_args()
    try:
        args.output.write_text(create(args.style, args.image, args.image_credit, args.lang), encoding="utf-8")
        print(f"Created {args.output}; replace the four sample slides, then audit and export.")
    except (OSError, ValueError) as error:
        parser.exit(1, f"{error}\n")
