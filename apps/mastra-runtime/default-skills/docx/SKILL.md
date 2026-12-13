---
name: docx
description: "Word documents: write, change or export a .docx when the document itself is what the person gave you or wants back. Covers a new report, proposal, contract, memo, letter, minutes or manual; changes to an existing document (sections, tables, styles, a filled-in template) that keep its look; and a PDF made from a Word file. Load it as soon as a Word file is named, or a document to open in Word is asked for. Not for spreadsheets (xlsx), slide decks (pptx), or only reading what a document says (doc-to-markdown is quicker)."
compatibility: Requires Python 3 with python-docx, plus LibreOffice (soffice on PATH) for PDF export and legacy .doc conversion.
metadata:
  version: "1.1.0"
  tags: "docx word document report proposal"
---

# Word document creation, editing, and export

You are working inside an Agent OS agent computer. You have access to:

- **Filesystem tools** (`read_file`, `write_file`, `edit_file`, `ls`, `glob`, `grep`) for reading and writing files in the workspace
- **`execute_command`** (sandbox) for running Python scripts and shell commands
- **`skill_read`** for loading reference material from this skill on demand

## Prerequisites

Your sandbox has:

- **Python 3** with `python-docx` (`import docx`)
- **LibreOffice** (`soffice` on PATH) — for PDF export and legacy `.doc` → `.docx`
- **`anydoc`** — for reading any document as Markdown (see "Reading" below)

Run Python as `python3`. There is no `python` on PATH and no system `pip`/`apt`;
everything this skill needs is preinstalled. If a different library is genuinely
missing, install it into a virtualenv (`python3 -m venv .venv &&
.venv/bin/pip install <pkg>`) rather than guessing a workaround.

# Reading before you write

**Never edit a document you haven't read.** For a fast, complete text view of any
existing `.docx` (or `.doc`, `.odt`, `.rtf`, PDF), use `anydoc` — it is far
faster and cleaner than walking the XML:

```bash
anydoc contract.docx
```

Use `python-docx` for reading only when you need structure the Markdown drops:
style names, section/page setup, table cell merges, or the exact runs inside a
paragraph.

```python
from docx import Document

doc = Document("contract.docx")
for p in doc.paragraphs:
    print(f"[{p.style.name}] {p.text}")
for t in doc.tables:
    for row in t.rows:
        print(" | ".join(c.text for c in row.cells))
```

Legacy binary `.doc` cannot be opened by `python-docx`. Convert first:

```bash
soffice --headless --convert-to docx --outdir . old.doc
```

# Output requirements

## Keep the look of a document you were given

A document that already exists sets the rules: its fonts, its heading and
list styles, its numbering, its spacing. Write what you add in those, so
nobody can tell which paragraphs are new. Your own taste applies only to a
document you start.

Reuse the document's own styles by name rather than hand-formatting runs:

```python
doc.add_paragraph("Scope of work", style="Heading 1")
```

If you hand-format instead, the document stops responding to its own style
sheet and every later edit has to repeat the formatting.

## Professional defaults for a new document

When there is no existing file to match:

- One consistent, professional font throughout (e.g. Arial, Times New Roman)
  unless the user says otherwise. Set it on the `Normal` style, not per run.
- Real heading styles (`Heading 1`/`Heading 2`), so the document has a
  navigable structure and a table of contents can be generated.
- Tables get a built-in table style (e.g. `Table Grid`) and a header row.
- Name the file in the user's language — see the workspace filename rule.

```python
from docx import Document
from docx.shared import Pt, Inches

doc = Document()
normal = doc.styles["Normal"]
normal.font.name = "Arial"
normal.font.size = Pt(11)

doc.add_heading("Quarterly Review", level=1)
doc.add_paragraph("Prepared for the operations team.")

table = doc.add_table(rows=1, cols=3)
table.style = "Table Grid"
for cell, text in zip(table.rows[0].cells, ["Metric", "Q2", "Q3"]):
    cell.text = text
row = table.add_row().cells
row[0].text, row[1].text, row[2].text = "Revenue", "1,200", "1,480"

section = doc.sections[0]
section.left_margin = section.right_margin = Inches(1)

doc.save("quarterly-review.docx")
```

Deeper recipes — headers/footers, page breaks and landscape sections, images,
lists, page numbers, find-and-replace that preserves formatting — are in
`references/python-docx-recipes.md`. Load it with `skill_read` when you need one.

# Verify before you deliver

A `.docx` that python-docx wrote is not proof that Word can open it. Before you
declare the task done:

1. **Re-open it** with `python-docx` and confirm the content is there:
   ```python
   from docx import Document
   d = Document("quarterly-review.docx")
   print(len(d.paragraphs), len(d.tables))
   ```
2. **Render it** — the cheapest real check, because LibreOffice refuses to
   render a malformed file:
   ```bash
   python3 skills/docx/scripts/to_pdf.py quarterly-review.docx
   ```
   LibreOffice cold-starts on the first call, so pass `execute_command` an
   explicit timeout of at least 120 seconds. The script prints JSON; `status`
   must be `success`.
3. If the user asked for a PDF, that same command IS the deliverable — hand back
   the `output` path.

Never hand back a document you have not re-opened.

# Working style

- One script that builds the whole document beats many small commands: it is
  quicker, and a half-built file is never left behind.
- Keep the script free of prints and comments nobody asked for.
