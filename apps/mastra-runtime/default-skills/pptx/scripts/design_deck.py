"""Editorial, Signal and Documentary decks with editable PowerPoint content.

Use DesignDeck(style="editorial" | "signal" | "documentary", lang="en").
Run font_setup.py first. A person's existing template takes precedence.
See references/art-directions.md for composition, fonts and image guidance.
"""

from __future__ import annotations

from pptx.chart.data import CategoryChartData
from pptx.enum.chart import XL_CHART_TYPE, XL_LEGEND_POSITION
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, PP_ALIGN
from pptx.oxml.ns import qn
from pptx.oxml.xmlchemy import OxmlElement
from pptx.util import Inches, Pt

from deck_kit import Deck, Palette, W, H, M, rgb, cjk_region


STYLES = {
    "editorial": Palette("283C33", "F2EEE6", "E5E1D7", "252720", "5E6256", "A4422B", "FCF4E8", "C9C6BA"),
    "signal": Palette("151714", "F2F0E7", "E0E2D8", "151714", "50564B", "244CE5", "F2F0E7", "B8BEB0"),
    "documentary": Palette("101E26", "E7EEEB", "CFDCD5", "15262B", "425751", "235F55", "F3F1E8", "A9BAB4"),
}
DISPLAY_FONTS = {"editorial": "Instrument Serif", "signal": "Barlow Condensed", "documentary": "Manrope"}


class DesignDeck(Deck):
    def __init__(self, style="editorial", lang="en"):
        if style not in STYLES:
            raise ValueError(f"Unknown direction {style!r}; choose {', '.join(STYLES)}")
        super().__init__(STYLES[style], lang=lang, font="Manrope")
        self.style = style
        self.display_font = DISPLAY_FONTS[style]
        self.lang = lang
        region = cjk_region(lang)
        self.display_ea_font = f"Noto Serif CJK {region}" if region and style == "editorial" else self.ea_font

    def _type(self, shape, display=False, color=None, italic=False, bold=None):
        for paragraph in shape.text_frame.paragraphs:
            paragraph.line_spacing = 1.0
            for run in paragraph.runs:
                run.font.name = self.display_font if display else self.font
                run.font.italic = italic and not self.ea_font
                if self.ea_font:
                    props = run._r.get_or_add_rPr()
                    ea = props.find(qn("a:ea"))
                    if ea is None:
                        ea = OxmlElement("a:ea")
                        props.append(ea)
                    ea.set("typeface", self.display_ea_font if display else self.ea_font)
                if bold is not None:
                    run.font.bold = bold
                elif display:
                    run.font.bold = self.style == "signal"
                if color:
                    run.font.color.rgb = rgb(color)
        return shape

    def _box(self, slide, x, y, w, h, text, size, color=None, display=False, italic=False, bold=None):
        shape = self.text(slide, Inches(x), Inches(y), Inches(w), Inches(h),
                          str(text), size, color or self.p.ink)
        return self._type(shape, display=display, italic=italic, bold=bold)

    def slide(self, title, dark=False, notes=None, place=None, size=36, anchor=MSO_ANCHOR.TOP):
        result = super().slide(title, dark=dark, notes=notes, place=place, size=size, anchor=anchor)
        if title is not None:
            self._type(result.shapes.title, display=True)
        return result

    @staticmethod
    def _background(slide, color):
        slide.background.fill.solid()
        slide.background.fill.fore_color.rgb = rgb(color)

    def _frame(self, title, background, ink, bounds, size, notes=None):
        slide = self.slide(title, place=tuple(Inches(v) for v in bounds), size=size, notes=notes)
        self._background(slide, background)
        frame = slide.shapes.title.text_frame
        frame.clear()
        for index, line in enumerate(title.split("\n")):
            paragraph = frame.paragraphs[0] if index == 0 else frame.add_paragraph()
            paragraph.alignment = PP_ALIGN.LEFT
            self.run(paragraph, line, size, ink)
        self._type(slide.shapes.title, display=True, color=ink)
        return slide

    def _rule(self, slide, x, y, width, color):
        line = slide.shapes.add_connector(1, Inches(x), Inches(y), Inches(x + width), Inches(y))
        line.line.color.rgb = rgb(color)
        line.line.width = Pt(0.7)

    def _photo(self, slide, path, x, y, w, h, behind=False):
        """Center-crop without stretching. Use contain for evidence/screenshots."""
        picture = slide.shapes.add_picture(str(path), Inches(x), Inches(y), Inches(w), Inches(h))
        iw, ih = picture.image.size
        source, target = iw / ih, w / h
        if source > target:
            picture.crop_left = picture.crop_right = (1 - target / source) / 2
        else:
            picture.crop_top = picture.crop_bottom = (1 - source / target) / 2
        if behind:
            slide.shapes._spTree.insert(2, picture._element)
        return picture

    def _overlay(self, slide, color, opacity=65):
        shape = slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, 0, 0, W, H)
        shape.fill.solid()
        shape.fill.fore_color.rgb = rgb(color)
        alpha = OxmlElement("a:alpha")
        alpha.set("val", str(opacity * 1000))
        shape.fill._xPr.solidFill.srgbClr.append(alpha)
        self.flat(shape)
        slide.shapes._spTree.insert(3, shape._element)

    @staticmethod
    def _credit(slide, credit):
        if credit:
            frame = slide.notes_slide.notes_text_frame
            frame.text = (frame.text.strip() + "\n\nImage: " + credit).strip()

    def cover(self, title, subtitle=None, kicker=None, notes=None, image=None, image_credit=None, mark=None):
        """Two-line title. Documentary requires a local photo; Signal's mark is optional."""
        if self.style == "documentary" and image is None:
            raise ValueError("Documentary cover requires image= with a relevant local photograph")
        if self.style == "editorial":
            slide = self._frame(title, self.p.light, self.p.ink, (.7, 1.8, 7.3 if image else 11.9, 3.2), 88, notes)
            if image:
                self._photo(slide, image, 8.3, 1.05, 4.3, 5.4, behind=True)
            # The final line is an expressive second voice, still in the title placeholder.
            lines = slide.shapes.title.text_frame.paragraphs
            if len(lines) > 1:
                for run in lines[-1].runs:
                    run.font.italic = not self.ea_font
                    run.font.color.rgb = rgb(self.p.accent)
            ink, sw = self.p.ink, 7.1 if image else 11.9
        elif self.style == "signal":
            slide = self._frame(title, "E8FF79", self.p.ink, (.6, 1.25, 12, 4.2), 104 if self.ea_font else 138, notes)
            if mark:
                self._box(slide, 9.6, 3.8, 3, 2.5, mark, 190, self.p.accent, display=True)
            ink, sw = self.p.ink, 8.1 if mark else 11.9
        else:
            slide = self._frame(title, self.p.dark, self.p.on_dark, (.7, 2, 11.7, 3.3), 80, notes)
            self._photo(slide, image, 0, 0, 13.333, 7.5, behind=True)
            self._overlay(slide, self.p.dark)
            ink, sw = self.p.on_dark, 11.9
        if kicker:
            self._box(slide, .7, .5, 11.8, .4, kicker, 12, ink)
        if subtitle:
            self._box(slide, .7, 6.2, sw, .8, subtitle, 19, ink)
        self._credit(slide, image_credit)
        return slide

    def section(self, title, number=None, notes=None):
        bg, ink = (self.p.accent, self.p.on_dark) if self.style == "editorial" else (self.p.dark, self.p.on_dark)
        slide = self._frame(title, bg, ink, (.7, 3.6, 11.9, 2.4), 68, notes)
        if number is not None:
            label = f"{number:02d}" if isinstance(number, int) else str(number)
            self._box(slide, .7, .8, 8, 2.4, label, 140, "E8FF79" if self.style == "signal" else ink, display=True)
        return slide

    def stats(self, title, items, notes=None):
        if not 2 <= len(items) <= 4 or any(len(i) not in (2, 3) for i in items):
            raise ValueError("stats takes 2–4 (value, label[, detail]) items")
        bg = self.p.accent if self.style in ("editorial", "signal") else self.p.dark
        ink = self.p.on_dark
        accent = {"editorial": ink, "signal": "E8FF79", "documentary": "A9D9D3"}[self.style]
        slide = self._frame(title, bg, ink, (.7, .7, 11.8, 1.65), 48, notes)
        if self.style == "signal" or len(items) == 4:
            columns = self.columns(len(items))
            for (x, width), item in zip(columns, items):
                x, width = x / 914400, width / 914400
                self._rule(slide, x, 3, width, ink)
                self._box(slide, x, 3.3, width, 2, item[0], 118 if len(items) < 4 else 84, accent, display=True)
                self._box(slide, x, 5.6, width, 1.1, "\n".join(item[1:]), 17, ink)
        else:
            self._box(slide, .7, 2.9, 7.2, 2.8, items[0][0], 180, accent, display=True)
            self._box(slide, .7, 6.1, 7.2, .9, "\n".join(items[0][1:]), 17, ink)
            for i, item in enumerate(items[1:]):
                y = 2.6 + i * 2.05
                self._rule(slide, 8.7, y, 3.9, ink)
                self._box(slide, 8.7, y + .12, 3.9, 1.05, item[0], 66, ink, display=True)
                self._box(slide, 8.7, y + 1.2, 3.9, .75, "\n".join(item[1:]), 15, ink)
        return slide

    def chart(self, title, categories, series, kind="bar", takeaway=None, notes=None, metric=None, unit=None):
        if not categories or not series or any(len(values) != len(categories) for values in series.values()):
            raise ValueError("Each chart series must match the nonempty categories")
        wide = self.style == "documentary"
        title_place = (.7, .75, 8.8 if wide else 4.4, 1.5 if wide else 2.5)
        slide = self._frame(title, self.p.light, self.p.ink, title_place, 40 if wide else 48, notes)
        data = CategoryChartData()
        data.categories = categories
        for name, values in series.items():
            data.add_series(name, values)
        chart_type = {"bar": XL_CHART_TYPE.COLUMN_CLUSTERED, "hbar": XL_CHART_TYPE.BAR_CLUSTERED,
                      "line": XL_CHART_TYPE.LINE_MARKERS}[kind]
        bounds = (.7, 2.65, 11.9, 3.9) if wide else (5.5, 1.3, 7.1, 5.3)
        chart = slide.shapes.add_chart(chart_type, *(Inches(v) for v in bounds), data).chart
        chart.font.name, chart.font.size = self.ea_font or self.font, Pt(14)
        chart.font.color.rgb = rgb(self.p.muted)
        chart.has_legend = len(series) > 1
        if chart.has_legend:
            chart.legend.position = XL_LEGEND_POSITION.TOP
            chart.legend.include_in_layout = False
        for i, item in enumerate(chart.series):
            color = self.p.accent if i == len(chart.series) - 1 else self.p.accent_2
            if kind == "line":
                item.format.line.color.rgb = rgb(color)
                item.format.line.width = Pt(3)
            else:
                item.format.fill.solid()
                item.format.fill.fore_color.rgb = rgb(color)
                item.format.line.fill.background()
        chart.value_axis.has_major_gridlines = True
        chart.value_axis.major_gridlines.format.line.color.rgb = rgb(self.p.surface)
        chart.value_axis.format.line.fill.background()
        chart.category_axis.format.line.fill.background()
        if kind != "line" and all(v >= 0 for values in series.values() for v in values):
            chart.value_axis.minimum_scale = 0
        if metric:
            self._box(slide, 10 if wide else .7, .8 if wide else 4.1, 2.6 if wide else 4.4,
                      1.25 if wide else 1.45, metric, 52 if wide else 82, self.p.accent, display=True)
        if takeaway:
            self._box(slide, 9.5 if wide else .7, 2.1 if wide else 5.75,
                      3.1 if wide else 4.4, .55 if wide else .9, takeaway, 14 if wide else 17, self.p.muted)
        if unit:
            self._box(slide, .7, 6.85, 11.9, .3, unit, 11, self.p.muted)
        return slide

    def closing(self, title, points=(), notes=None, image=None, image_credit=None):
        if len(points) > 4:
            raise ValueError("Use at most four closing items, or split the slide")
        photo = self.style == "documentary" and image is not None
        slide = self._frame(title, self.p.dark, self.p.on_dark,
                            (5.8, 1, 6.8, 1.2) if photo else (.7, 1.7, 4.7, 2.8),
                            40 if photo else 66, notes)
        if photo:
            self._photo(slide, image, 0, 0, 5, 7.5, behind=True)
        if self.style == "signal":
            self._type(slide.shapes.title, display=True, color="E8FF79")
        x, top, width = (5.8, 2.7, 6.8) if photo else (6.7, 1.7, 5.9)
        row_h = min(1.55, (6.8 - top) / max(len(points), 1))
        for i, point in enumerate(points):
            heading, detail = (point, None) if isinstance(point, str) else point
            y = top + i * row_h
            self._rule(slide, x, y, width, "778A7D")
            self._box(slide, x, y + .27, .5, .4, f"{i + 1:02d}", 12, self.p.on_dark)
            self._box(slide, x + .7, y + .18, width - .7, .65, heading, 30 if self.style != "documentary" else 23,
                      self.p.on_dark, display=True)
            if detail:
                self._box(slide, x + .7, y + .92, width - .7, .4, detail, 14, self.p.on_dark)
        self._credit(slide, image_credit)
        return slide

    def statement(self, text, note=None, notes=None):
        slide = self._frame(text, self.p.light, self.p.ink, (.7, 1.5, 11.9, 3.5), 62, notes)
        if note:
            self._box(slide, .7, 5.7, 11.9, 1, note, 19, self.p.muted)
        return slide

    def quote(self, text, source=None, notes=None):
        slide = self._frame(text, self.p.light, self.p.ink, (1.2, 1.5, 10.9, 3.8), 54, notes)
        if source:
            self._box(slide, 1.2, 5.8, 10.9, .8, source, 18, self.p.muted)
        return slide

    def card(self, slide, x, y, w, h, fill=None):
        # Inherited comparisons remain editable; flat surfaces keep the direction's language.
        shape = slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, x, y, w, h)
        shape.fill.solid()
        shape.fill.fore_color.rgb = rgb(fill or self.p.surface)
        return self.flat(shape)

    def compare(self, title, left, right, highlight="right", notes=None):
        slide = super().compare(title, left, right, highlight=highlight, notes=notes)
        # The light-surface accent is too dark on the recommended option's dark surface.
        color = {"editorial": "C4D6A4", "signal": "E8FF79", "documentary": "A9D9D3"}[self.style]
        for shape in slide.shapes:
            if shape.has_text_frame:
                for paragraph in shape.text_frame.paragraphs:
                    for run in paragraph.runs:
                        if run.font.color.type is not None and run.font.color.rgb == rgb(self.p.accent):
                            run.font.color.rgb = rgb(color)
        return slide
