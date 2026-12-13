# Budgets, forecasts and other models

A model is a workbook someone will change and then trust: a budget, a cash
forecast, a pricing sheet, a plan with scenarios. The rules in `SKILL.md`
still hold. These are the ones a model adds.

## Lay it out so it can be read

Three kinds of sheet, in this order, and nothing mixed between them:

| Sheet | Holds | Example names |
| --- | --- | --- |
| Inputs | Every number a person may change, with its unit and where it came from | `Assumptions`, `前提` |
| Workings | Formulas only. One row per line item, one column per period | `Revenue`, `Costs`, `Cash` |
| Results | What the reader came for: totals, a summary table, charts | `Summary`, `サマリー` |

- Time runs left to right, one column per period, the same columns on every
  sheet. If March is column F on one sheet it is column F on all of them.
- One formula per row. The formula in the first period, copied across,
  must be right for every period. A row whose formula changes half-way is
  where mistakes hide; if the logic really changes, split the row in two.
- A row does one thing. Long formulas become several short rows with
  labels, so a reader can follow the arithmetic without opening a cell.
- Totals sit in the same place on every sheet (the last row, or a column
  after the last period).

## Make inputs visible

A reader must be able to tell, without clicking, which cells they may change.

- Typed-in numbers: **blue text**.
- Formulas: **black text**.
- A formula that pulls from another sheet: **green text**.
- A cell that needs a decision or is a placeholder: **yellow fill**, and say
  so in your message.

Put a short key for these on the inputs sheet. If the person's own model
uses other colours, use theirs.

```python
from openpyxl.styles import Font, PatternFill

INPUT = Font(color="0000FF")
FORMULA = Font(color="000000")
LINKED = Font(color="008000")
OPEN_QUESTION = PatternFill("solid", start_color="FFFF00")
```

Every input row carries three things next to the number: its unit (`JPY`,
`%`, `people`, `days`), the period it is for, and its source (`FY2025
actuals, finance export 2026-04-03`, or `assumption, agreed with Tanaka-san`).
An input with no source is a guess: mark it yellow.

## Signs, units and formats

- Pick one sign rule and write it on the inputs sheet. The usual one: costs
  are entered as positive numbers and subtracted by the formulas.
- Put the unit in the header (`Revenue (JPY thousand)`), not in the cells.
- Do not mix scales in one table. If one line is in thousands, all are.
- Suggested formats:

| Kind | Format | Shows as |
| --- | --- | --- |
| Money | `#,##0;(#,##0);"-"` | `1,250`, `(300)`, `-` |
| Percent | `0.0%` | `12.5%` |
| Multiple | `0.0"x"` | `3.2x` |
| Year in a header | text, or `0` | `2026`, never `2,026` |

## Checks the model carries

A model checks itself, on the sheet, where the reader can see it.

- **Sums agree.** Where a total can be reached two ways (by row and by
  column, or detail and summary), compute both and show the difference. It
  must be zero.
- **Balances balance.** Opening + movements = closing, for every period.
  Assets = liabilities + equity, if there is a balance sheet.
- **Nothing impossible.** Flags for values that cannot be right: negative
  stock, cash below zero when no borrowing is modelled, a share above 100%.
- **One light.** A single cell on the results sheet that reads `OK` only
  when every check passes, for example
  `=IF(AND(ABS(Checks!B2)<0.5,ABS(Checks!B3)<0.5),"OK","CHECK")`.

Compare with a tolerance (`ABS(x)<0.5`), not with `=0`: rounding leaves
tiny differences.

## Formulas that last

- Point at the input cell. Do not type its value into the formula.
- No reference that loops back on itself. If interest depends on debt and
  debt on interest, use the opening balance, or say plainly that you
  simplified.
- Guard divisions that can meet a zero: `=IF(B4=0,0,B5/B4)`.
- Prefer `SUMIFS`, `INDEX` with `MATCH`, and `XLOOKUP` to chains of nested
  `IF`.
- Avoid `OFFSET` and `INDIRECT`: they hide what a cell depends on, and they
  recalculate on every change.
- Scenarios are a switch, not copies. One input cell picks the case
  (`Base`, `Low`, `High`) and the inputs sheet holds each case's numbers
  side by side. Three copies of a model are three models to keep right.

## Before you hand it over

1. `python3 skills/xlsx/scripts/recalc.py model.xlsx` reports `clean`.
2. The single check cell reads `OK`. Read it with `data_only=True`.
3. Change one input in a scratch copy, calculate again, and confirm the
   results move the way they should. A model that does not react to its
   inputs has a typed-in number somewhere.
4. Tell the person: what the model answers, which inputs matter most, which
   are your assumptions (the yellow cells), and what it leaves out.
