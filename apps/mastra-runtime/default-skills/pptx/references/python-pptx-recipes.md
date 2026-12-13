# python-pptx recipes

Everything here assumes `from pptx import Presentation` and a saved file at the
end. Run with `python3`.

## Units

```python
from pptx.util import Inches, Pt, Emu, Cm
```

Positions and sizes are EMU under the hood; always wrap numbers in `Inches`/
`Cm`/`Pt`. A bare integer is EMU (1/914400 inch) and produces an invisible shape.

## Opening a .potx template

python-pptx only opens presentations; a `.potx` differs in one content type.
Open a copy with that switched:

```python
import io, zipfile
from pptx import Presentation

def open_template(path):
    if not path.lower().endswith(".potx"):
        return Presentation(path)
    buffer = io.BytesIO()
    with zipfile.ZipFile(path) as src, zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as out:
        for item in src.infolist():
            data = src.read(item.filename)
            if item.filename == "[Content_Types].xml":
                data = data.replace(b"presentationml.template.main+xml",
                                    b"presentationml.presentation.main+xml")
            out.writestr(item, data)
    buffer.seek(0)
    return Presentation(buffer)
```

Save the result as `.pptx`.

## A 16:9 deck from the default template

`Presentation()` is 4:3 (10 × 7.5 in). Setting a 16:9 slide size does not move
its layouts' placeholders, so titles and bodies stay in the left 10 inches.
Stretch the master and layouts horizontally once, before adding slides
(`scripts/deck_kit.py` does this for you):

```python
from pptx.util import Inches

def new_deck_16x9():
    prs = Presentation()
    scale = Inches(13.333) / prs.slide_width
    prs.slide_width, prs.slide_height = Inches(13.333), Inches(7.5)
    for part in [*prs.slide_layouts, prs.slide_master]:
        for shape in part.placeholders:
            if shape._element.xpath("./p:spPr/a:xfrm"):   # only positions it owns
                shape.left, shape.width = round(shape.left * scale), round(shape.width * scale)
    return prs
```

## Inspecting a template before you use it

`python3 skills/pptx/scripts/inventory.py template.pptx` prints all of this as
JSON, with positions in inches. By hand — layout indices differ per template, so
print them instead of guessing:

```python
prs = Presentation("client-template.pptx")
for i, layout in enumerate(prs.slide_layouts):
    holders = [(p.placeholder_format.idx, p.placeholder_format.type, p.name)
               for p in layout.placeholders]
    print(i, layout.name, holders)
```

Pick by name, which survives a template update:

```python
def layout_by_name(prs, name, fallback=1):
    for layout in prs.slide_layouts:
        if layout.name.strip().lower() == name.lower():
            return layout
    return prs.slide_layouts[fallback]

slide = prs.slides.add_slide(layout_by_name(prs, "Title and Content"))
```

Placeholders on a new slide are addressed by `idx`, not position:

```python
for ph in slide.placeholders:
    print(ph.placeholder_format.idx, ph.placeholder_format.type, ph.name)
```

An unfilled placeholder renders as "Click to add text" in PowerPoint. Fill every
placeholder you keep, and remove the ones you don't:

```python
ph = slide.placeholders[2]
ph._element.getparent().remove(ph._element)
```

## Text frames, paragraphs, runs

```python
tf = slide.placeholders[1].text_frame
tf.text = "First bullet"                 # replaces the whole frame

p = tf.add_paragraph()
p.text = "Sub-point"
p.level = 1                              # 0-4, drives the bullet style

run = p.runs[0]
run.font.size = Pt(18)
run.font.bold = True
```

`tf.text = ...` wipes existing paragraphs; `tf.add_paragraph()` appends. Setting
`p.text` replaces that paragraph's runs, so apply run formatting afterwards.

## Autofit — stopping overflow

```python
from pptx.enum.text import MSO_AUTO_SIZE

tf.word_wrap = True
tf.auto_size = MSO_AUTO_SIZE.TEXT_TO_FIT_SHAPE
```

Important: python-pptx **cannot compute the shrunken font size** — it only sets
the flag, and PowerPoint applies it on open. LibreOffice's PDF render does apply
it, which is why rendering is the real check. When a slide is stubbornly
overfull, fix it by cutting text or splitting the slide, not by trusting autofit.

## Text boxes (only when no layout fits)

```python
box = slide.shapes.add_textbox(Inches(0.8), Inches(1.6), Inches(11.7), Inches(4.5))
tf = box.text_frame
tf.word_wrap = True
tf.text = "Standalone callout"
```

## Tables

```python
rows, cols = 4, 3
shape = slide.shapes.add_table(rows, cols, Inches(0.8), Inches(1.8),
                               Inches(11.7), Inches(3.2))
table = shape.table

for c, text in enumerate(["Region", "Q2", "Q3"]):
    cell = table.cell(0, c)
    cell.text = text
    cell.text_frame.paragraphs[0].runs[0].font.bold = True

table.columns[0].width = Inches(5)
table.rows[0].height = Inches(0.5)

table.cell(1, 0).merge(table.cell(1, 2))     # merge across a row
```

Table cell font size does not inherit from the theme reliably — set it:

```python
for row in table.rows:
    for cell in row.cells:
        for p in cell.text_frame.paragraphs:
            for r in p.runs:
                r.font.size = Pt(14)
```

## Charts

```python
from pptx.chart.data import CategoryChartData
from pptx.enum.chart import XL_CHART_TYPE, XL_LEGEND_POSITION

data = CategoryChartData()
data.categories = ["Q1", "Q2", "Q3", "Q4"]
data.add_series("Revenue", (12.1, 13.4, 15.0, 16.8))

frame = slide.shapes.add_chart(
    XL_CHART_TYPE.COLUMN_CLUSTERED,
    Inches(1), Inches(1.8), Inches(11), Inches(4.5), data,
)
chart = frame.chart
chart.has_legend = True
chart.legend.position = XL_LEGEND_POSITION.BOTTOM
chart.legend.include_in_layout = False
```

Common types: `COLUMN_CLUSTERED`, `BAR_CLUSTERED`, `LINE`, `LINE_MARKERS`, `PIE`,
`DOUGHNUT`, `XY_SCATTER`. A chart embeds a small worksheet, so the numbers stay
editable in PowerPoint — prefer it over pasting a chart image.

## Images

```python
slide.shapes.add_picture("chart.png", Inches(1), Inches(1.5), width=Inches(8))
```

Pass only `width` OR only `height` to preserve the aspect ratio. To cover a
region without distortion, compute the scale yourself from the source size.

## Colours

```python
from pptx.dml.color import RGBColor
from pptx.enum.dml import MSO_THEME_COLOR

run.font.color.rgb = RGBColor(0x1A, 0x73, 0x40)
run.font.color.theme_color = MSO_THEME_COLOR.ACCENT_1     # follows the template

shape.fill.solid()
shape.fill.fore_color.rgb = RGBColor(0xED, 0xF5, 0xEE)
shape.line.color.rgb = RGBColor(0xD6, 0xE3, 0xDA)
shape.shadow.inherit = False                              # flat, no drop shadow
```

Prefer `theme_color` in a client template — hard-coded RGB stops following the
deck's palette.

## Japanese and Chinese text

`font.name` sets only the Latin font. CJK characters use the East Asian font
(`<a:ea>`), which python-pptx has no property for; without it PowerPoint picks
one from the theme, often a different family from the Latin text:

```python
from pptx.oxml.ns import qn

def set_east_asian_font(run, typeface="Noto Sans CJK JP"):  # SC / TC for Chinese
    run.font.name = run.font.name or "Arial"           # <a:latin> must come first
    rPr = run._r.get_or_add_rPr()
    for old in rPr.findall(qn("a:ea")):
        rPr.remove(old)
    ea = rPr.makeelement(qn("a:ea"), {"typeface": typeface})
    rPr.find(qn("a:latin")).addnext(ea)
```

Use `Noto Serif CJK JP` / `SC` / `TC` for Editorial display text. The named
Noto faces are installed on the agent computer; do not rely on a missing
Windows font being substituted with the correct regional glyphs.

## Speaker notes

```python
slide.notes_slide.notes_text_frame.text = "Numbers are from the July close."
```

Reading them back is how you check a deck kept its narration:

```python
for i, s in enumerate(prs.slides, 1):
    if s.has_notes_slide:
        print(i, s.notes_slide.notes_text_frame.text)
```

## Reordering and deleting slides

There is no public API; operate on the XML slide-id list.

```python
def move_slide(prs, old_index, new_index):
    sldIdLst = prs.slides._sldIdLst
    ids = list(sldIdLst)
    sldIdLst.remove(ids[old_index])
    sldIdLst.insert(new_index, ids[old_index])

def delete_slide(prs, index):
    sldIdLst = prs.slides._sldIdLst
    entry = list(sldIdLst)[index]
    prs.part.drop_rel(entry.rId)          # the slide's part leaves the package too
    sldIdLst.remove(entry)

def delete_all_slides(prs):               # a template's sample slides
    while len(prs.slides):
        delete_slide(prs, 0)
```

There is also no API for duplicating a slide — build the new slide from the same
layout and copy the text across instead.

## Slide size

```python
prs.slide_width = Inches(13.333)     # 16:9
prs.slide_height = Inches(7.5)
```

Set this BEFORE adding slides. Changing it afterwards leaves shape positions
where they were, so content ends up off-canvas.

## Core properties

```python
prs.core_properties.title = "FY26 Operations Review"
prs.core_properties.author = "Operations"
```
