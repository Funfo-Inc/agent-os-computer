# Analytical reports

Use this direction for standalone HTML analysis as well as reports in Project
dashboards. Updating the dashboard recipe alone does not improve a workspace report.
Keep the shared sandbox, escaping, language and theme rules in `SKILL.md`.

## Lead with the finding

Use a short context line, a descriptive 28–36px headline, and a quiet source/date
line. State a supported finding near the top. A title such as “Lead sources” is
fine when the data does not justify a stronger claim. Use 14–16px body type with
comfortable line spacing, a centered column around 1040–1160px, and 24–40px section
spacing. Set Japanese and Chinese text with an appropriate system sans-serif
stack; translate the narrative to the reader's language while retaining source
category names exactly.

Give the main chart most of the space. Place only relevant totals and denominators
above it; two or three separated metrics often work better than a row of boxes.
Use open sections and hairlines. A single modest tinted finding/caveat can be
useful; avoid a large banner that pushes the chart below the first viewport.

## Choose a chart people can read

- **Many categories or long names:** ranked horizontal bars, labels beside the
  data, counts and percentages aligned on the right. Start count bars at zero.
- **Part of a whole:** a donut/pie works when there are roughly five or fewer
  meaningful slices. A dozen rainbow slivers plus a numbered legend is a lookup
  task. Prefer bars for a long tail. If the user explicitly asks for a pie,
  preserve that choice: pair it with a readable ranked table, label major slices,
  and leave tiny slices unlabeled rather than overlapping their text.
- **Time:** a line or aligned columns with dates, units, and the comparison period.
  No invented baseline or deltas when there is only one period.
- **Missing/unset values:** show them in neutral gray, visibly distinguished from
  recorded categories, with their count/share. They remain in the denominator
  unless the report explicitly says it is analyzing only recorded values.

Keep every category in the detailed table. If grouping a long tail helps, label
“Other” and describe its membership; do not silently merge source categories,
especially when the user asks for them separately. The total must reconcile with
the table. Explain rounding where displayed shares do not add to exactly 100%.

## Color carries a job

The default family is emerald `#1f8055`, azure `#3a8fe0`, orange `#f0862f`, and
gold `#f2b63b`, with the house neutrals. Use a **subset**, not all four everywhere.
For a ranked comparison, one color can represent every bar; highlight the focal
source with a second. Use color per series when a legend is necessary. Do not
assign unrelated saturated colors to every record or cycle a rainbow palette.
Use direct labels and position too, so meaning survives grayscale.

Keep brand colors for marks, not small text on white. Use darker text derivatives
(such as emerald `#17613f`, blue `#226ab0`, orange `#934615`) and lighter equivalents
in dark mode. Define chart colors as tokens too. Unknown categories use a quiet
neutral, not the strongest accent. Reserve red/green status semantics for genuine
bad/good judgments; a category being smaller is not itself a failure.

## A starting example, not a mandatory layout

`assets/analytical-report.html` is complete and offline: a finding, three metrics,
ranked bars with direct labels, a focused note, and a full data table. All of its
numbers are labeled sample data. Replace the source data and recompute every
metric before delivery; remove the sample label only when the whole report is
based on real evidence. Use another composition when the question needs it.

## Verify the actual file

Open and inspect the final HTML at about 1100px and 390px wide, in light and dark
modes. Look at the chart, not only the overflow result: labels, smallest marks,
contrast, hierarchy and missing data need a visual check. Check one long category
label. On narrow screens stack the narrative and chart, wrap labels, and keep
numbers legible. Respect reduced motion, include a table/text equivalent for
charts, and make print output readable. No external fonts, scripts or resources.

A skill update affects the next generated report; it does not restyle files
already written. To revise an existing report, read its source and preserve its
data and requested chart form. The preview dialog displays the document's own
styles; do not rely on the host to recolor a chart.
