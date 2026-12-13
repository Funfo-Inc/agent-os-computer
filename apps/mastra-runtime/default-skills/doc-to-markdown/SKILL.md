---
name: doc-to-markdown
description: "Use this skill whenever you need to READ what is inside a document file — Word, PowerPoint, Excel, OpenDocument, RTF, EPUB, CSV, or PDF — rather than produce one. Trigger when the user attaches or points at such a file and asks you to summarize it, answer questions about it, extract figures or clauses from it, compare it against another file, translate it, or use it as source material for something else; and trigger as the FIRST step of any editing task, because you must read a document before you change it. Also use it to convert a document to Markdown as the deliverable itself. It handles legacy binary formats (.doc, .ppt, .xls) that the authoring libraries cannot open. Do NOT use it to create or modify files — that is the xlsx, docx, and pptx skills — and do not use it on scanned or image-only PDFs, which need OCR instead."
compatibility: Requires the anydoc CLI on PATH (baked into the agent computer image). No network or API key.
metadata:
  version: "1.0.1"
  tags: "anydoc markdown parsing docx pptx xlsx pdf extraction"
---

# Reading any document as Markdown

`anydoc` turns a document into clean GitHub-Flavored Markdown locally — no
network call, no API key, typically in milliseconds. It is the fastest and most
faithful way to get a document's contents into your context.

## Basic use

```bash
anydoc report.docx                    # Markdown to stdout
anydoc deck.pptx -o deck.md           # or to a file
anydoc - --format csv < data.csv      # from stdin (stdin needs --format)
```

Options: `-o/--output <path>`, `-f/--format <format>`, `-h/--help`,
`-V/--version`. One document per invocation.

## Formats it reads

| Format | Extensions |
| --- | --- |
| Word | `.doc`, `.docx`, `.docm` |
| PowerPoint | `.ppt`, `.pps`, `.pot`, `.pptx`, `.pptm`, `.ppsx`, `.ppsm` |
| Excel | `.xls`, `.xlsx`, `.xlsm`, `.xlsb` |
| OpenDocument | `.odt`, `.ods`, `.odp` |
| Rich Text | `.rtf` |
| EPUB | `.epub` |
| CSV | `.csv` |
| PDF | `.pdf` (text-based only — see below) |

The format is detected from the file's CONTENT, not its extension, so a
mislabelled file still converts. CSV has no signature: name it with `--format csv`
when reading from stdin or when the extension is missing.

What survives the conversion: headings, bold/italic/strikethrough, inline code
and code blocks, links and cross-references, bulleted/numbered/nested lists with
the source's own numbering, tables including merged cells and header rows, block
quotes, footnotes and endnotes, and PowerPoint speaker notes. Images are rendered
as their alt text.

## When to use this instead of the authoring libraries

**Reading — use `anydoc`.** It is faster than openpyxl/python-docx/python-pptx,
it handles every format with one command, and it gives you the whole document in
one readable pass. Reach for it first for any "what does this file say" task, and
as step one of any edit.

**Use the authoring library instead when you need structure Markdown drops:**

- exact cell addresses, formulas, number formats, or styling → `xlsx` skill
  (openpyxl)
- Word style names, section/page setup, or run-level formatting → `docx` skill
- slide layouts, placeholder indices, or shape geometry → `pptx` skill

**Writing — never `anydoc`.** It is a one-way parser: document → Markdown. It
cannot create or modify `.docx`, `.xlsx`, or `.pptx`. Use the `docx`, `xlsx`, and
`pptx` skills for that.

## Large documents

The output of a long document can be very large. When you only need part of it,
write to a file and search it rather than pulling everything into context:

```bash
anydoc contract.docx -o /tmp/contract.md
grep -n -i "termination\|indemnit" /tmp/contract.md
```

Then `read_file` the surrounding lines. For a first look at an unfamiliar file,
`head -100` the Markdown before deciding what you need.

## Scanned and image-only PDFs

`anydoc` reads text-based PDFs. A scanned page has no text layer, so it exits
with an "unsupported" error and there is nothing to recover — that is expected,
not a bug. Detect it and switch lanes:

```bash
pdftotext -l 2 scan.pdf - | head -20      # (near-)empty output ⇒ no text layer
```

For those, split the PDF into page images and transcribe them with the OCR tool
if it is attached to you:

```bash
pdftoppm -png -r 200 scan.pdf page
```

If you have no OCR tool available, say so plainly and tell the user the document
is a scan — do not report an empty conversion as if the document were blank.

## Reporting

When you summarize or quote from a converted document, be clear about what you
read. If a conversion produced no content, or only fragments, say that instead of
answering as though the file were empty — a failed parse and an empty document
look identical downstream, and only you can tell the user which it was.
