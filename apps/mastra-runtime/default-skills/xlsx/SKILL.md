---
name: xlsx
description: "Spreadsheet work where the file is the point: an Excel workbook (.xlsx, .xlsm) or a CSV/TSV file that the person gave you or wants back. Covers building a workbook from data or a brief (tables, formulas, charts, a budget, a forecast), changing an existing workbook without breaking what is in it, turning messy rows into a clean table, converting between CSV and Excel, and answering a question that depends on a workbook's formulas or layout. Load it as soon as a spreadsheet file is named or asked for. Not for a written report or letter (docx), a slide deck (pptx), or only reading what a file says (doc-to-markdown is quicker)."
compatibility: Python 3 with openpyxl and pandas, and LibreOffice for working out formulas. All three are on the agent computer.
metadata:
  version: "2.0.0"
  tags: "xlsx excel spreadsheet csv budget forecast"
---

# Spreadsheets

You are working inside an Agent OS agent computer. `execute_command` runs
Python and shell commands there, the file tools read and write the workspace,
and `skill_read` loads this skill's reference files.

## What is installed

| For | Use |
| --- | --- |
| Reading and reshaping data | `pandas` |
| Formulas, formatting, charts, several sheets | `openpyxl` |
| A quick look at any file as text | `anydoc book.xlsx` |
| Working out formulas, old `.xls` / `.ods` files | LibreOffice, through this skill's scripts |

Run Python as `python3`. There is no `python`, and no system `pip` or `apt`.
A library that is truly missing goes into a virtualenv
(`python3 -m venv .venv && .venv/bin/pip install <pkg>`).

## Look first

Open the workbook and learn its shape before changing a cell.

```python
from openpyxl import load_workbook

wb = load_workbook("book.xlsx")              # formulas as written
for ws in wb:
    print(ws.title, ws.dimensions, ws.sheet_state, [str(r) for r in ws.merged_cells.ranges][:5])
```

`load_workbook("book.xlsx", data_only=True)` gives the last calculated results
in place of the formulas. You usually need both views: one to see what a cell
says, one to see what it came to. Never save a workbook you opened with
`data_only=True`: every formula in it would be replaced by a number.

**What openpyxl cannot carry.** Saving a workbook that openpyxl opened drops
what it does not understand: charts and pictures already in the file, pivot
tables, slicers, and macros (macros survive only with `keep_vba=True` and an
`.xlsm` name). Check before you edit someone's workbook in place:

```python
import zipfile

parts = zipfile.ZipFile("book.xlsx").namelist()
print([kind for kind in ("xl/charts/", "xl/media/", "xl/pivotTables/", "xl/vbaProject.bin")
       if any(p.startswith(kind) for p in parts)])
```

If the list is not empty, do not overwrite that file. Write your result to a
new workbook, or add it as a new file next to the original, and tell the
person which parts of the original you left alone and why.

## A workbook people keep using

The person will open your file, change a number and expect the rest to
follow. Build for that.

1. **Anything derived is a formula.** Totals, differences, ratios, growth
   and lookups are written as formulas, so they follow their inputs. Working
   a number out in Python and typing the answer into a cell gives a sheet
   that is wrong the first time someone edits it.
2. **An assumption has one home.** A rate, a price or a headcount sits in
   its own labelled cell and formulas point at it. A number typed inside a
   formula (`=B5*1.1`) is an assumption nobody can find.
3. **A table is a table.** One header row, one record per row, one kind of
   value per column, no merged cells and no blank rows inside the data.
   Notes and totals go outside it.
4. **Values keep their type.** Amounts are numbers, dates are dates
   (`datetime.date`, not text), percentages are fractions shown with a `%`
   format, and codes that begin with zero (postcodes, product codes) are
   text.
5. **Formats do the presenting.** Use number formats for thousands
   separators, currency, decimals and dates. Do not turn a number into text
   to make it look right.

```python
from datetime import date
from openpyxl import Workbook
from openpyxl.styles import Alignment, Font
from openpyxl.utils import get_column_letter

wb = Workbook()
ws = wb.active
ws.title = "Sales"
ws.append(["Date", "Item", "Units", "Unit price", "Amount"])
rows = [(date(2026, 4, 1), "A-001", 12, 1800), (date(2026, 4, 2), "B-014", 5, 4200)]
for r, (day, item, units, price) in enumerate(rows, start=2):
    ws.append([day, item, units, price, f"=C{r}*D{r}"])
last = ws.max_row
ws.append(["Total", None, f"=SUM(C2:C{last})", None, f"=SUM(E2:E{last})"])

for cell in ws[1]:
    cell.font = Font(bold=True)
    cell.alignment = Alignment(horizontal="center")
for row in ws.iter_rows(min_row=2, min_col=1, max_col=1):
    row[0].number_format = "yyyy-mm-dd"
for row in ws.iter_rows(min_row=2, min_col=4, max_col=5):
    for cell in row:
        cell.number_format = "#,##0"
ws.freeze_panes = "A2"
ws.auto_filter.ref = f"A1:E{last}"
for index, width in enumerate([12, 14, 8, 12, 14], start=1):
    ws.column_dimensions[get_column_letter(index)].width = width
wb.save("sales.xlsx")
```

Name the file in the user's language — see the workspace filename rule. For
Japanese or Chinese text, name a font the reader's computer has (for example
`Yu Gothic` or `Meiryo` for Japanese); the agent computer shows it in Noto.

## Changing a workbook someone gave you

- Their conventions win. Keep their fonts, colours, number formats, column
  order and sheet names, and write new cells the way the neighbouring cells
  are written. Do not tidy what you were not asked to tidy.
- Copy the style of an existing row onto a row you add (`copy()` each of
  `font`, `border`, `fill`, `number_format`, `alignment`).
- **openpyxl does not move references.** `insert_rows`, `insert_cols` and
  their delete twins shift the cells and leave every formula, chart range
  and named range pointing where it pointed before. Add rows at the end of
  a table and widen the totals that cover it, or rewrite the formulas the
  shift affects. Then check them.
- Say what you changed, sheet by sheet, when you hand the file back.

## Calculate, then check

openpyxl writes what a formula says and not what it comes to. Until the
workbook is calculated, a reader that does not calculate (a phone's preview,
a chat app's viewer, Excel's Protected View, `pandas`) shows those cells
empty, and a broken formula stays hidden.

So every workbook with formulas goes through this before you hand it over:

```bash
python3 skills/xlsx/scripts/recalc.py sales.xlsx
```

LibreOffice starts slowly the first time: give `execute_command` a timeout of
at least 120 seconds. The script calculates every formula, saves the results
into the file, and prints one JSON object:

| `status` | Meaning | What to do |
| --- | --- | --- |
| `clean` | Every formula has a result | Deliver |
| `formula_errors` | Some cells came out as `#DIV/0!`, `#REF!`, `#VALUE!`, `#NAME?`, `#N/A`, `#NUM!` or `#NULL!`. `errors` lists up to 50 with their formulas; `by_kind` counts all of them | Fix the formulas, run it again |
| `failed` | The workbook could not be opened or calculated; `error` says why | Fix the file, run it again |

Do not deliver until the status is `clean`. An error that is correct for the
data (a division by a zero the person entered) is still yours to handle: wrap
the formula (`=IF(B2=0,"",A2/B2)`) so the sheet reads cleanly.

`--check-only` calculates and reports without touching the file. Use it on a
workbook that is not yours to re-save, such as one with pivot tables or
macros.

After a `clean` run, read results with `data_only=True` when you need to
quote a figure. Quote what the workbook calculated, not what you expected.

## CSV and TSV

```python
import pandas as pd

df = pd.read_csv("export.csv", dtype=str, encoding="utf-8-sig")   # text first: keeps leading zeros
df["amount"] = pd.to_numeric(df["amount"].str.replace(",", ""), errors="raise")
df["date"] = pd.to_datetime(df["date"], errors="raise").dt.date
```

- A file from a Japanese system is often `cp932`. If `utf-8-sig` fails, try
  it before anything else.
- Write CSV for Excel with `encoding="utf-8-sig"`, or Excel shows Japanese
  and Chinese as garbage.
- Read as text, then convert the columns you mean to. Letting pandas guess
  turns `00123` into `123` and some product codes into dates.
- `errors="raise"` on purpose: a value that will not convert is something
  to tell the person about, not to turn into an empty cell.

## Plenty of rows

Write the data with pandas, then format with openpyxl:

```python
with pd.ExcelWriter("report.xlsx", engine="openpyxl") as writer:
    df.to_excel(writer, sheet_name="Data", index=False)
    ws = writer.sheets["Data"]
    ws.freeze_panes = "A2"
    ws.auto_filter.ref = ws.dimensions
```

A sheet holds 1,048,576 rows. Past a few hundred thousand, ask whether the
person wants a summary in the workbook and the full data as CSV.

## Charts

```python
from openpyxl.chart import LineChart, Reference

chart = LineChart()
chart.title = "Monthly sales"
chart.y_axis.title = "Amount"
chart.add_data(Reference(ws, min_col=5, min_row=1, max_row=last), titles_from_data=True)
chart.set_categories(Reference(ws, min_col=1, min_row=2, max_row=last))
ws.add_chart(chart, "G2")
```

A chart reads cells, so it follows the data like a formula does. Keep it on
the sheet it describes, or on a sheet named for it.

## Budgets, forecasts and other models

Before building anything with assumptions, periods and totals that someone
will make decisions from, load `references/financial-models.md` with
`skill_read`. It covers layout, how to mark inputs, the checks a model must
carry, and what to write down about its assumptions.

## Working style

- One script that builds the whole workbook beats many small commands: it is
  quicker, and a half-built file is never left behind.
- Keep the script free of prints and comments nobody asked for.
- Report in plain words: what the file contains, where it is, and any figure
  the person will look for first.
