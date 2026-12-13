"""
Building blocks for a designed 16:9 deck made from scratch with python-pptx:
a default template widened to 16:9, one palette, one grid, and the slide
compositions a business deck needs.

    import sys; sys.path.insert(0, "skills/pptx/scripts")
    from deck_kit import Deck, PALETTES

    deck = Deck(PALETTES["graphite"], lang="ja")
    deck.cover("FY26 Operations Review", "Leadership offsite · 2026-10-24")
    deck.stats("Costs fell while volume grew",
               [("18%", "lower unit cost"), ("2.4x", "orders per hour")])
    deck.save("fy26-review.pptx")

Every slide keeps its title in the layout's title placeholder, so PowerPoint's
outline, slide sorter and screen readers still see it; bodies are shapes and
text boxes on the shared grid. `references/design.md` says which composition
fits which content. A user's own template is never built this way — fill its
layouts and placeholders instead (SKILL.md).
"""

from __future__ import annotations

import re
from dataclasses import dataclass

from pptx import Presentation
from pptx.chart.data import CategoryChartData
from pptx.dml.color import RGBColor
from pptx.enum.chart import XL_CHART_TYPE, XL_LEGEND_POSITION
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, PP_ALIGN
from pptx.oxml.ns import qn
from pptx.util import Emu, Inches, Pt

W, H = Inches(13.333), Inches(7.5)
M = Inches(0.7)            # edge margin
GAP = Inches(0.3)          # gutter between cards and columns
TOP = Inches(1.95)         # where a content slide's body starts
NUMBER = re.compile(r"[-+−]?[¥$€£]?[\d,]+(\.\d+)?\s?(%|x|倍|円|件|人)?")


def cjk_region(lang):
    """Resolve the glyph variant; an explicit script takes precedence over region."""
    parts = lang.lower().replace("_", "-").split("-")
    if parts[0] == "ja":
        return "JP"
    if parts[0] != "zh":
        return None
    if "hans" in parts:
        return "SC"
    return "TC" if "hant" in parts or any(p in parts for p in ("tw", "hk", "mo")) else "SC"


def rgb(hex_value: str) -> RGBColor:
    return RGBColor.from_string(hex_value.lstrip("#").upper())


@dataclass(frozen=True)
class Palette:
    dark: str      # cover, section and closing backgrounds
    light: str     # content slide background
    surface: str   # cards and table bands on the light background
    ink: str       # text on light
    muted: str     # secondary text on light
    accent: str    # the one emphasis colour: numbers, key words, highlights
    on_dark: str   # text on dark
    accent_2: str  # second chart series only


PALETTES = {
    "graphite": Palette("1D2127", "FFFFFF", "F2F3F5", "1D2127", "5F6670", "E4572E", "F5F6F7", "9AA3AE"),
    "harbor":   Palette("0E3B43", "FFFFFF", "EDF4F4", "13262A", "54686C", "1F9E89", "EAF6F4", "F2A541"),
    "midnight": Palette("161A3A", "FFFFFF", "F0F1F8", "161A3A", "5B6080", "6C5CE7", "F1F0FF", "00B894"),
    "forest":   Palette("1F3A2D", "FFFFFF", "EFF4EF", "1C2B22", "5A6B60", "C9A227", "F1F5EF", "6E9E7B"),
    "plum":     Palette("3B1F3F", "FFFFFF", "F6F0F5", "2E1A31", "6F5C72", "E07A5F", "FAF1F6", "81B29A"),
}


class Deck:
    def __init__(self, palette: Palette, lang: str = "en", font: str = "Arial"):
        self.p = palette
        self.font = font
        region = cjk_region(lang)
        self.ea_font = f"Noto Sans CJK {region}" if region else None
        self.ea_language = {"JP": "ja-JP", "SC": "zh-CN", "TC": "zh-TW"}.get(region)
        self.prs = Presentation()
        scale = W / self.prs.slide_width
        self.prs.slide_width, self.prs.slide_height = W, H
        # The default template is 4:3; stretch its master and layouts so a
        # placeholder spans the 16:9 slide instead of its left 10 inches.
        for part in [*self.prs.slide_layouts, self.prs.slide_master]:
            for shape in part.placeholders:
                if shape._element.xpath("./p:spPr/a:xfrm"):
                    shape.left, shape.width = round(shape.left * scale), round(shape.width * scale)
        self._title_only = next(l for l in self.prs.slide_layouts if l.name == "Title Only")

    # --- primitives -------------------------------------------------------

    def run(self, paragraph, words: str, size: float, color: str, bold: bool = False):
        run = paragraph.add_run()
        run.text = words
        font = run.font
        font.size, font.bold, font.name = Pt(size), bold, self.font
        font.color.rgb = rgb(color)
        if self.ea_font:
            rPr = run._r.get_or_add_rPr()
            rPr.set("lang", self.ea_language)
            for old in rPr.findall(qn("a:ea")):
                rPr.remove(old)
            ea = rPr.makeelement(qn("a:ea"), {"typeface": self.ea_font})
            rPr.find(qn("a:latin")).addnext(ea)
        return run

    def text(self, slide, x, y, w, h, content, size, color=None, bold=False,
             align=PP_ALIGN.LEFT, anchor=MSO_ANCHOR.TOP, spacing=1.1):
        """A text box with no inner padding. `content` is a string or a list of
        paragraphs; each paragraph is a string or a (string, size, color, bold) tuple."""
        box = slide.shapes.add_textbox(x, y, w, h)
        frame = box.text_frame
        frame.word_wrap = True
        frame.margin_left = frame.margin_right = frame.margin_top = frame.margin_bottom = 0
        frame.vertical_anchor = anchor
        lines = content if isinstance(content, list) else [content]
        for i, line in enumerate(lines):
            paragraph = frame.paragraphs[0] if i == 0 else frame.add_paragraph()
            paragraph.alignment = align
            paragraph.line_spacing = spacing
            if i:
                paragraph.space_before = Pt(size * 0.6)
            words, s, c, b = (line, size, color, bold) if isinstance(line, str) else line
            self.run(paragraph, words, s, c or self.p.ink, b)
        return box

    @staticmethod
    def flat(shape):
        """No outline, no theme effects: the autoshape's <p:style> pulls in the
        theme's shadow, which LibreOffice draws even with an empty effect list."""
        shape.line.fill.background()
        style = shape._element.find(qn("p:style"))
        if style is not None:
            shape._element.remove(style)
        return shape

    def card(self, slide, x, y, w, h, fill=None):
        shape = slide.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, x, y, w, h)
        shape.adjustments[0] = min(0.12, Inches(0.18) / min(w, h))
        shape.fill.solid()
        shape.fill.fore_color.rgb = rgb(fill or self.p.surface)
        return self.flat(shape)

    def slide(self, title: str | None, dark: bool = False, notes: str | None = None,
              place=None, size: float = 30, anchor=MSO_ANCHOR.TOP):
        """A slide on the light (or dark) background. The title goes in the
        layout's title placeholder at `place` = (x, y, w, h); None drops it."""
        slide = self.prs.slides.add_slide(self._title_only)
        slide.background.fill.solid()
        slide.background.fill.fore_color.rgb = rgb(self.p.dark if dark else self.p.light)
        holder = slide.shapes.title
        if title is None:
            holder._element.getparent().remove(holder._element)
        else:
            holder.left, holder.top, holder.width, holder.height = place or (M, Inches(0.6), W - 2 * M, Inches(1.0))
            frame = holder.text_frame
            frame.word_wrap = True
            frame.vertical_anchor = anchor
            frame.margin_left = frame.margin_right = frame.margin_top = frame.margin_bottom = 0
            frame.text = ""
            paragraph = frame.paragraphs[0]
            paragraph.alignment = PP_ALIGN.LEFT
            self.run(paragraph, title, size, self.p.on_dark if dark else self.p.ink, True)
        if notes:
            slide.notes_slide.notes_text_frame.text = notes
        return slide

    def columns(self, count: int, left=M, right=None):
        right = W - M if right is None else right
        width = (right - left - GAP * (count - 1)) / count
        return [(Emu(round(left + i * (width + GAP))), Emu(round(width))) for i in range(count)]

    # --- compositions -----------------------------------------------------

    def cover(self, title, subtitle=None, kicker=None, notes=None):
        slide = self.slide(title, dark=True, notes=notes, size=48, anchor=MSO_ANCHOR.BOTTOM,
                           place=(M, Inches(2.2), W - 2 * M, Inches(2.8)))
        if kicker:
            self.text(slide, M, M, W - 2 * M, Inches(0.4), kicker.upper(), 14, self.p.accent, True)
        if subtitle:
            self.text(slide, M, Inches(5.25), W - 2 * M, Inches(1.4), subtitle, 20, self.p.on_dark)
        return slide

    def section(self, title, number=None, notes=None):
        slide = self.slide(title, dark=True, notes=notes, size=40,
                           place=(M, Inches(3.3), W - 2 * M, Inches(2.4)))
        if number is not None:
            label = f"{number:02d}" if isinstance(number, int) else str(number)
            self.text(slide, M, Inches(1.9), W - 2 * M, Inches(1.2), label, 60, self.p.accent, True,
                      anchor=MSO_ANCHOR.BOTTOM)
        return slide

    def statement(self, text, note=None, notes=None):
        slide = self.slide(None, notes=notes)
        lines = [(text, 40, self.p.ink, True)] + ([(note, 18, self.p.muted, False)] if note else [])
        self.text(slide, M, Inches(1.2), Inches(10.5), Inches(5.1), lines, 40, anchor=MSO_ANCHOR.MIDDLE)
        return slide

    def stats(self, title, items, notes=None):
        """2–4 headline numbers: (value, label) or (value, label, detail)."""
        slide = self.slide(title, notes=notes)
        height = Inches(2.9)
        top = TOP + (H - M - TOP - height) // 2
        for (x, w), item in zip(self.columns(len(items)), items):
            value, label, detail = (*item, None)[:3]
            self.card(slide, x, top, w, height)
            pad = Inches(0.4)
            lines = [(value, 60 if len(items) < 4 else 48, self.p.accent, True), (label, 18, self.p.ink, True)]
            if detail:
                lines.append((detail, 14, self.p.muted, False))
            self.text(slide, x + pad, top + pad, w - 2 * pad, height - 2 * pad, lines, 18,
                      anchor=MSO_ANCHOR.MIDDLE)
        return slide

    def steps(self, title, items, notes=None):
        """3–5 stages of a process or a timeline: (label, detail)."""
        slide = self.slide(title, notes=notes)
        rail_y = Inches(3.6)
        line = slide.shapes.add_connector(1, M, rail_y, W - M, rail_y)
        line.line.color.rgb = rgb(self.p.accent_2)
        line.line.width = Pt(2)
        dot = Inches(0.56)
        for i, ((x, w), (label, detail)) in enumerate(zip(self.columns(len(items)), items), 1):
            circle = slide.shapes.add_shape(MSO_SHAPE.OVAL, x, rail_y - dot / 2, dot, dot)
            circle.fill.solid()
            circle.fill.fore_color.rgb = rgb(self.p.accent)
            self.flat(circle)
            frame = circle.text_frame
            frame.margin_left = frame.margin_right = frame.margin_top = frame.margin_bottom = 0
            frame.paragraphs[0].alignment = PP_ALIGN.CENTER
            frame.vertical_anchor = MSO_ANCHOR.MIDDLE
            self.run(frame.paragraphs[0], str(i), 16, "FFFFFF", True)
            self.text(slide, x, rail_y + Inches(0.55), w, Inches(2.8),
                      [(label, 20, self.p.ink, True), (detail, 15, self.p.muted, False)], 20)
        return slide

    def split(self, title, points, image, notes=None):
        """Text on the left, an image (a chart export, photo, screenshot) on the right."""
        slide = self.slide(title, notes=notes)
        (lx, lw), (rx, rw) = self.columns(2)
        self.text(slide, lx, TOP + Inches(0.2), lw, H - TOP - M, list(points), 20)
        picture = slide.shapes.add_picture(image, rx, TOP)
        scale = min(rw / picture.width, (H - TOP - M) / picture.height)
        picture.width, picture.height = round(picture.width * scale), round(picture.height * scale)
        picture.left = rx + (rw - picture.width) // 2
        return slide

    def compare(self, title, left, right, highlight="right", notes=None):
        """Two options side by side: (heading, [points]) each."""
        slide = self.slide(title, notes=notes)
        top, height = TOP + Inches(0.1), H - TOP - M - Inches(0.1)
        for (x, w), (heading, points), side in zip(self.columns(2), (left, right), ("left", "right")):
            strong = side == highlight
            self.card(slide, x, top, w, height, fill=self.p.dark if strong else self.p.surface)
            pad = Inches(0.45)
            ink = self.p.on_dark if strong else self.p.ink
            lines = [(heading, 26, self.p.accent if strong else ink, True)] + [(f"• {p}", 20, ink, False) for p in points]
            self.text(slide, x + pad, top + pad, w - 2 * pad, height - 2 * pad, lines, 20)
        return slide

    def chart(self, title, categories, series: dict, kind="bar", takeaway=None, notes=None):
        """A native, editable chart. `series` maps a name to its values."""
        slide = self.slide(title, notes=notes)
        data = CategoryChartData()
        data.categories = categories
        for name, values in series.items():
            data.add_series(name, values)
        chart_type = {"bar": XL_CHART_TYPE.COLUMN_CLUSTERED, "line": XL_CHART_TYPE.LINE_MARKERS,
                      "hbar": XL_CHART_TYPE.BAR_CLUSTERED}[kind]
        width = W - 2 * M - (Inches(3.6) if takeaway else 0)
        chart = slide.shapes.add_chart(chart_type, M, TOP, width, H - TOP - M, data).chart
        chart.font.size, chart.font.name = Pt(13), self.ea_font or self.font
        chart.font.color.rgb = rgb(self.p.muted)
        chart.has_legend = len(series) > 1
        if chart.has_legend:
            chart.legend.position, chart.legend.include_in_layout = XL_LEGEND_POSITION.TOP, False
        for plot in chart.plots:
            last = len(plot.series) - 1
            for i, s in enumerate(plot.series):
                color = rgb(self.p.accent if i == last else self.p.accent_2)
                if kind == "line":
                    s.format.line.color.rgb = color
                    s.format.line.width = Pt(3)
                else:
                    s.format.fill.solid()
                    s.format.fill.fore_color.rgb = color
            if kind != "line":
                plot.gap_width = 60
        value_axis = chart.value_axis
        value_axis.has_major_gridlines = True
        value_axis.major_gridlines.format.line.color.rgb = rgb(self.p.surface)
        value_axis.format.line.fill.background()
        if takeaway:
            x = W - M - Inches(3.3)
            self.card(slide, x, TOP, Inches(3.3), Inches(2.4))
            self.text(slide, x + Inches(0.35), TOP + Inches(0.35), Inches(2.6), Inches(1.7), takeaway, 18, bold=True)
        return slide

    def table(self, title, header, rows, notes=None):
        slide = self.slide(title, notes=notes)
        row_h = Inches(0.6)
        shape = slide.shapes.add_table(len(rows) + 1, len(header), M, TOP, W - 2 * M, row_h * (len(rows) + 1))
        table = shape.table
        tbl_pr = shape._element.graphic.graphicData.tbl.tblPr
        style = tbl_pr.find(qn("a:tableStyleId"))
        if style is not None:
            tbl_pr.remove(style)
        numeric_cols = {c for c in range(len(header))
                        if rows and all(NUMBER.fullmatch(str(row[c]).strip()) for row in rows)}
        for r, values in enumerate([header, *rows]):
            for c, value in enumerate(values):
                cell = table.cell(r, c)
                cell.fill.solid()
                cell.fill.fore_color.rgb = rgb(self.p.dark if r == 0 else (self.p.surface if r % 2 == 0 else self.p.light))
                cell.margin_left = cell.margin_right = Inches(0.15)
                cell.vertical_anchor = MSO_ANCHOR.MIDDLE
                frame = cell.text_frame
                frame.text = ""
                paragraph = frame.paragraphs[0]
                text = str(value)
                paragraph.alignment = PP_ALIGN.RIGHT if c in numeric_cols else PP_ALIGN.LEFT
                self.run(paragraph, text, 16, self.p.on_dark if r == 0 else self.p.ink, r == 0)
        return slide

    def quote(self, text, source=None, notes=None):
        slide = self.slide(None, notes=notes)
        lines = [("“", 96, self.p.accent, True), (text, 32, self.p.ink, True)]
        if source:
            lines.append((f"— {source}", 16, self.p.muted, False))
        self.text(slide, Inches(1.5), Inches(0.8), Inches(10.3), Inches(5.9), lines, 32, anchor=MSO_ANCHOR.MIDDLE, spacing=1.0)
        return slide

    def bullets(self, title, points, notes=None):
        """Plain points. Prefer a composition above; keep this to 3–5 short lines."""
        slide = self.slide(title, notes=notes)
        self.text(slide, M, TOP + Inches(0.2), Inches(9.5), H - TOP - M, [f"• {p}" for p in points], 22)
        return slide

    def closing(self, title, points=(), notes=None):
        slide = self.slide(title, dark=True, notes=notes, size=40, anchor=MSO_ANCHOR.BOTTOM,
                           place=(M, Inches(1.0), W - 2 * M, Inches(1.8)))
        if points:
            self.text(slide, M, Inches(3.2), W - 2 * M, Inches(3.6),
                      [f"→  {p}" for p in points], 20, self.p.on_dark)
        return slide

    def save(self, path: str):
        self.prs.save(path)
        return path
