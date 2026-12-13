# python-docx recipes

Everything here assumes `from docx import Document` and a saved file at the end.
Run with `python3`.

## Units

```python
from docx.shared import Pt, Cm, Inches, RGBColor
```

`Pt` for font sizes and spacing, `Inches`/`Cm` for margins, widths, and images.
Passing a bare number where a length is expected is the most common mistake —
it is interpreted as EMU (1/914400 inch) and silently produces a hairline.

## Styles

Prefer built-in style names — they exist in every default template and keep the
document editable in Word:

`Normal`, `Title`, `Subtitle`, `Heading 1`–`Heading 9`, `List Bullet`,
`List Number`, `Quote`, `Intense Quote`, `Caption`, `Table Grid`,
`Light Shading Accent 1`.

```python
doc.add_paragraph("Background", style="Heading 2")
doc.add_paragraph("First point", style="List Bullet")
doc.add_paragraph("Step one", style="List Number")
```

Set the document-wide font once on `Normal` rather than per run. East Asian text
needs the `eastAsia` attribute set too, or Word substitutes a fallback:

```python
from docx.oxml.ns import qn

normal = doc.styles["Normal"]
normal.font.name = "Arial"
normal.element.rPr.rFonts.set(qn("w:eastAsia"), "Noto Sans CJK JP")
```

To create a style that does not exist:

```python
from docx.enum.style import WD_STYLE_TYPE

s = doc.styles.add_style("Note", WD_STYLE_TYPE.PARAGRAPH)
s.base_style = doc.styles["Normal"]
s.font.italic = True
s.font.color.rgb = RGBColor(0x55, 0x55, 0x55)
```

## Runs — mixed formatting in one paragraph

A paragraph's text is a sequence of runs; formatting lives on the run.

```python
p = doc.add_paragraph()
p.add_run("Total due: ")
bold = p.add_run("¥184,000")
bold.bold = True
p.add_run(" (net 30)").italic = True
```

## Paragraph layout

```python
from docx.enum.text import WD_ALIGN_PARAGRAPH

p = doc.add_paragraph("Centred, with air around it.")
p.alignment = WD_ALIGN_PARAGRAPH.CENTER
p.paragraph_format.space_before = Pt(6)
p.paragraph_format.space_after = Pt(12)
p.paragraph_format.line_spacing = 1.15
p.paragraph_format.left_indent = Cm(1)
p.paragraph_format.keep_with_next = True     # keep a heading with its body
```

## Tables

```python
table = doc.add_table(rows=1, cols=3)
table.style = "Table Grid"

hdr = table.rows[0].cells
for cell, text in zip(hdr, ["Item", "Qty", "Amount"]):
    cell.text = text
    cell.paragraphs[0].runs[0].bold = True

for item, qty, amount in rows:
    c = table.add_row().cells
    c[0].text = item
    c[1].text = str(qty)
    c[2].text = f"{amount:,}"
    c[2].paragraphs[0].alignment = WD_ALIGN_PARAGRAPH.RIGHT

table.columns[0].width = Cm(8)
```

Column widths are unreliable unless set on every cell as well — Word reads the
cell width, not the column:

```python
for row in table.rows:
    row.cells[0].width = Cm(8)
```

Merging:

```python
a = table.cell(0, 0)
b = table.cell(0, 2)
a.merge(b)
```

Repeat a header row across page breaks:

```python
from docx.oxml.ns import qn
from docx.oxml import OxmlElement

tr = table.rows[0]._tr
trPr = tr.get_or_add_trPr()
tblHeader = OxmlElement("w:tblHeader")
tblHeader.set(qn("w:val"), "true")
trPr.append(tblHeader)
```

## Sections, margins, orientation

```python
from docx.enum.section import WD_ORIENT, WD_SECTION

section = doc.sections[0]
section.left_margin = section.right_margin = Inches(1)
section.top_margin = section.bottom_margin = Inches(0.8)

landscape = doc.add_section(WD_SECTION.NEW_PAGE)
landscape.orientation = WD_ORIENT.LANDSCAPE
landscape.page_width, landscape.page_height = section.page_height, section.page_width
```

Setting `orientation` alone does nothing — you must swap width and height too.

## Headers and footers

```python
header = doc.sections[0].header
header.paragraphs[0].text = "Acme Corp — Confidential"
header.paragraphs[0].alignment = WD_ALIGN_PARAGRAPH.RIGHT

footer = doc.sections[0].footer
footer.paragraphs[0].text = "Draft — not for distribution"
```

## Page numbers

There is no high-level API; a field code has to be injected:

```python
from docx.oxml import OxmlElement
from docx.oxml.ns import qn

def add_page_number(paragraph):
    run = paragraph.add_run()
    for kind, text in (("begin", None), (None, "PAGE"), ("end", None)):
        if kind:
            fld = OxmlElement("w:fldChar")
            fld.set(qn("w:fldCharType"), kind)
            run._r.append(fld)
        else:
            instr = OxmlElement("w:instrText")
            instr.set(qn("xml:space"), "preserve")
            instr.text = text
            run._r.append(instr)

add_page_number(doc.sections[0].footer.paragraphs[0])
```

The number renders when Word or LibreOffice opens the file, not while you build it.

## Page and section breaks

```python
from docx.enum.text import WD_BREAK

doc.add_paragraph().add_run().add_break(WD_BREAK.PAGE)
```

## Images

```python
doc.add_picture("chart.png", width=Inches(6))
doc.paragraphs[-1].alignment = WD_ALIGN_PARAGRAPH.CENTER
```

Always constrain `width` — an unconstrained image is inserted at its pixel size
and usually overflows the page.

## Filling a template

The reliable pattern is placeholder replacement at the RUN level, so formatting
survives. Replacing `paragraph.text` wholesale destroys every run in it.

```python
def replace_in_paragraph(paragraph, mapping):
    for run in paragraph.runs:
        for key, value in mapping.items():
            if key in run.text:
                run.text = run.text.replace(key, value)

mapping = {"{{CLIENT}}": "Acme Corp", "{{DATE}}": "2026-08-05"}
for p in doc.paragraphs:
    replace_in_paragraph(p, mapping)
for t in doc.tables:
    for row in t.rows:
        for cell in row.cells:
            for p in cell.paragraphs:
                replace_in_paragraph(p, mapping)
```

Caveat: Word often splits a placeholder across several runs (`{{CLI` + `ENT}}`),
which makes the per-run match fail. When that happens, join the runs first:

```python
def flatten_runs(paragraph):
    if len(paragraph.runs) < 2:
        return
    first = paragraph.runs[0]
    first.text = "".join(r.text for r in paragraph.runs)
    for r in paragraph.runs[1:]:
        r._element.getparent().remove(r._element)
```

Flattening keeps the FIRST run's formatting for the whole paragraph, so only do
it on paragraphs that are uniformly formatted.

## Deleting content

```python
def delete_paragraph(paragraph):
    el = paragraph._element
    el.getparent().remove(el)
```

## Table of contents

Insert the field; Word/LibreOffice populates it on open (a reader who never
refreshes fields sees an empty TOC, so say so when you hand the file over):

```python
p = doc.add_paragraph()
run = p.add_run()
fld = OxmlElement("w:fldSimple")
fld.set(qn("w:instr"), 'TOC \\o "1-3" \\h \\z \\u')
run._r.addnext(fld)
```

## Core properties

```python
doc.core_properties.title = "Quarterly Review"
doc.core_properties.author = "Operations"
doc.core_properties.comments = "Generated in the Agent OS agent computer"
```
