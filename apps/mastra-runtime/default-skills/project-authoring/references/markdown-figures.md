# Markdown figures in Agent OS

All 47 figure types work in Agent OS web chat and Project Pages. Choose the one
that explains the information, with a sentence of context. Usually two figures
per reply is plenty. Use the reader's language and actual sourced data; the
examples below are fictional. State the basis for subjective ratings.

A figure is a fenced block whose language is `mdxcn-<kind>`. The first optional
`# Title` labels it. Write ordinary Markdown underneath. Close the fence on its
own line. Use four backticks outside a figure containing a triple-backtick code
sample. Incomplete or unsupported figures stay visible as code.

An optional `@props {"key":"value"}` line before the body sets the options
listed for that component. It is one line of JSON with scalar values only;
never JSX, expressions, callbacks, CSS, arbitrary attributes, or nested objects.
Read the example for the chosen component. `palette` can be `mono`, `duo`, or
`multi`; `frame` can be `box`, `corners`, `rule`, or `none`.

These are displays: checklists and boards do not change Tasks, invoices do not
charge anyone, terminal blocks do not run commands, and clocks never schedule
work. For a timer or countdown, give a complete ISO timestamp with its timezone.
Calendar months run 1–12. The clock shows the reader's current time; copying a
figure preserves its written timestamp and data.

Use only public web/email links inside a figure. Put file and Project links in
surrounding prose. No HTML, images, or scripts inside figures. Limit each to
40,000 characters, 100 rows, 8 table columns, or 400 series values/cells; activity
charts cover at most a year. Larger or live data belongs in a Table or dashboard.

Use these fences only for Agent OS web replies and Pages. Scheduled/delegated
agents can use them when writing Pages; external messages and other documents
need their destination's own format. Plain code fences such as diff, env, and
terminal keep their ordinary code meaning. The original shorthand decision,
check, table, compare, and score fences remain supported.

## Catalog and examples
### callout

An aside between paragraphs: a caveat, a tip or a warning. The body is regular Markdown. For something another person said, use Quote.

Options: `type` ("note" | "tip" | "warning" | "danger"), `corner` (string), `frame` ("box" | "corners" | "rule" | "none").

````mdxcn-callout
# Before you start

@props {"type":"tip"}

Keep a copy of your current settings before trying the new configuration.
````

### quote

A sentence someone else said, with their name underneath. For your own caveat, use Callout.

Options: `by` (string), `source` (string), `corner` (string), `frame` ("box" | "corners" | "rule" | "none").

````mdxcn-quote
# Design review

@props {"by":"Sample reviewer","source":"Illustrative feedback"}

Make the next action easy to find.
````

### steps

A numbered procedure. Write an ordered list, bold the current step and italicize the next one. For dated events use Timeline, and for a to-do list use Check.

Options: `corner` (string), `frame` ("box" | "corners" | "rule" | "none").

````mdxcn-steps
# Release procedure

1. Prepare the report.
2. **Review the changes.**
3. *Share with the team.*
````

### terminal

A shell session. Lines starting with `$` are commands, `#` marks a comment and `✓` a passing check. Source code stays in a normal code block, and a file tree is Tree.

Options: `prompt` (string), `corner` (string), `frame` ("box" | "corners" | "rule" | "none").

````mdxcn-terminal
# Example session

```sh
$ pnpm test
✓ 24 checks passed
# Example output, not a command to execute.
```
````

### changelog

One release, written as a Markdown list of `added:`, `changed:`, `fixed:` and `removed:` items. For numeric before-and-after changes, use Diff.

Options: `version` (string), `date` (string), `palette` ("mono" | "duo" | "multi"), `corner` (string), `frame` ("box" | "corners" | "rule" | "none").

````mdxcn-changelog
# Release notes

@props {"version":"1.2.0","date":"2026-11-16"}

- added: Comparison figures
- fixed: Mobile spacing
- changed: Review wording
````

### annotate

Code with numbered notes. End a line in the code block with `// (1)`, then explain it in an ordered list underneath. Marked lines stay bright and the rest fade. For a shell session, use Terminal.

Options: `code` (string), `palette` ("mono" | "duo" | "multi"), `corner` (string), `frame` ("box" | "corners" | "rule" | "none").

````mdxcn-annotate
# Retry logic

```ts
const attempts = 3; // (1)
await retry(attempts); // (2)
```

1. Limit the retry count.
2. Retry the operation.
````

### decision

One decision with the options that were on the table. Bold the chosen option, italicize the rejected ones, and add `— why` after each. Paragraphs after the list describe what happens next. For a feature grid, use Compare.

Options: `status` (string), `date` (string), `palette` ("mono" | "duo" | "multi"), `corner` (string), `frame` ("box" | "corners" | "rule" | "none").

````mdxcn-decision
# Recommendation

- **Pilot first** — confirm the result with a small team.
- *Launch everywhere* — too early to assess.
- Revisit next week — keep as a fallback.
````

### chat

A conversation. Write `- you: …` and `- agent: …` lines. Your turns get a prompt glyph, italic turns are asides, and back-to-back lines from one speaker share a label. For a single remark, use Quote.

Options: `you` (string), `prompt` (string), `palette` ("mono" | "duo" | "multi"), `corner` (string), `frame` ("box" | "corners" | "rule" | "none").

````mdxcn-chat
# Example exchange

- you: Can we start with a pilot?
- agent: Yes. I suggest one team for a week.
- you: What will we measure?
````

### env

Environment variables. Paste a `.env` code block: a comment above a key describes it, and a comment that says required marks it as required. For label and value rows that aren't variables, use Spec.

Options: `palette` ("mono" | "duo" | "multi"), `corner` (string), `frame` ("box" | "corners" | "rule" | "none").

````mdxcn-env
# Configuration example

```env
# Required: example service address
API_URL=https://example.com/api
# Optional label
TEAM_NAME=Demo
```
````

### endpoint

One API route. Start with a line like `POST /v1/graphs`, then a sentence, a parameter table (a bold name means required), and request and response code blocks. To list many routes in one table, use Sheet.

Options: `method` (string), `path` (string), `palette` ("mono" | "duo" | "multi"), `corner` (string), `frame` ("box" | "corners" | "rule" | "none").

````mdxcn-endpoint
# Read a report

GET /api/reports/:id

Returns the selected report.

| Parameter | Type | Description |
| --- | --- | --- |
| **id** | string | Report identifier |

```json
{"id":"sample","status":"ready"}
```
````

### keys

Keyboard shortcuts drawn as keycaps. Write `- ⌘K: search`, `- Ctrl+Shift+P: palette` or `- g then d: docs`. Bold the one worth learning first.

Options: `palette` ("mono" | "duo" | "multi"), `corner` (string), `frame` ("box" | "corners" | "rule" | "none").

````mdxcn-keys
# Useful shortcuts

- **⌘K: Search**
- Ctrl+Shift+P: Open commands
- g then d: Open documents
````

### faq

Questions and answers. Each `### heading` is a question and the Markdown under it is the answer. Bold the question people should read first. For a procedure, use Steps.

Options: `palette` ("mono" | "duo" | "multi"), `corner` (string), `frame` ("box" | "corners" | "rule" | "none").

````mdxcn-faq
# Common questions

### **Can I edit a figure?**

Yes. Edit its Markdown in the Page.

### Does it update a task?

No. It displays the information written here.
````

### flow

A process drawn along dashed arrows. Write one line per path with the steps separated by →, and bold the step you're on. For a dated list use Timeline, and for a schedule use Gantt.

Options: `palette` ("mono" | "duo" | "multi"), `corner` (string), `frame` ("box" | "corners" | "rule" | "none").

````mdxcn-flow
# Review path

Draft → **Review** → Publish

Draft → Revise → Review
````

### timeline

A dated list. Write `- Mar 18: Docs`, bold the current row and italicize the next. A `— note` or an indented paragraph appears under its row. For a to-do list use Check, and for work with start and end dates use Gantt.

Options: `palette` ("mono" | "duo" | "multi"), `corner` (string), `frame` ("box" | "corners" | "rule" | "none").

````mdxcn-timeline
# Pilot milestones

- Nov 16: Prepare the team
- **Nov 18: Start the pilot**
- *Nov 25: Review results*
````

### tree

A nested list drawn with branch lines, good for file structures or an org chart. Bold a node to highlight it.

Options: `corner` (string), `frame` ("box" | "corners" | "rule" | "none").

````mdxcn-tree
# Report files

- reports
  - **weekly.md** — current report
  - archive
    - october.md
````

### gantt

Overlapping work on a shared calendar. Write `- build: 0.2 0.75 0.55` for start, end and progress. For a dated log, use Timeline.

Options: `columns` (number), `stage` (string), `progress` (number), `palette` ("mono" | "duo" | "multi"), `corner` (string), `frame` ("box" | "corners" | "rule" | "none").

````mdxcn-gantt
# Pilot schedule

- Planning: 0 0.3 1
- **Pilot: 0.25 0.8 0.5**
- Review: 0.8 1 0
````

### board

Columns of work, like a kanban board. Each `### heading` is a column with a list underneath. Bold marks what's in progress, italics what's next, and `— note` adds a line under an item. For a to-do list use Check, and for dates use Timeline.

Options: `palette` ("mono" | "duo" | "multi"), `corner` (string), `frame` ("box" | "corners" | "rule" | "none").

````mdxcn-board
# Work in progress

### Now
- **Review feedback**
- Confirm owner

### Next
- Write summary

### Later
- Expand pilot
````

### stat

Two to four big numbers. Write `- 12,400 docs` and bold the one that matters most. For a single number with a trend, use KPI.

Options: `corner` (string), `frame` ("box" | "corners" | "rule" | "none").

````mdxcn-stat
# Sample activity

- **240** visits
- 36 trials
- 12 completions
````

### spec

Aligned label and value rows. Write `- Family: Geist Mono`. Inline code and links work, and an indented paragraph appears under its value. For headline numbers use Stat, and for a table with headers use Table.

Options: `corner` (string), `frame` ("box" | "corners" | "rule" | "none").

````mdxcn-spec
# Pilot scope

- Team: Support
- Duration: One week
- Owner: Demo team
````

### check

A to-do list. Write `- [x] freeze tokens`. Text after an em dash becomes a note under the item, and a nested list becomes sub-tasks. For dated steps use Timeline, and for columns of work use Board.

Options: `palette` ("mono" | "duo" | "multi"), `corner` (string), `frame` ("box" | "corners" | "rule" | "none").

````mdxcn-check
# Readiness

- [x] Draft prepared
- [ ] Review completed
- [ ] Team informed
````

### diff

What was added, removed or kept. Write `- app: +31 kb` and bold the total. `- ~~old~~ new` draws one removed line and one added line. For numbers before and after, use Slope.

Options: `palette` ("mono" | "duo" | "multi"), `corner` (string), `frame` ("box" | "corners" | "rule" | "none").

````mdxcn-diff
# Example size change

- vendor: 84 kb
- app: +31 kb
- source maps: -12 kb
- **shipped: 103 kb**
````

### kpi

One big number with a sparkline underneath. Write `12,400 this week — +18%`, then a line of numbers.

Options: `value` (string), `label` (string), `hint` (string), `palette` ("mono" | "duo" | "multi"), `corner` (string), `frame` ("box" | "corners" | "rule" | "none").

````mdxcn-kpi
# Sample weekly visits

240 visits — +20% from last week

120 150 160 180 200 240
````

### table

A framed table. Write a regular Markdown table inside the tag. For grouped sections use Sheet, and for label and value rows use Spec.

Options: `corner` (string), `frame` ("box" | "corners" | "rule" | "none").

````mdxcn-table
# Example totals

| Team | Completed |
| --- | ---: |
| Support | 12 |
| Sales | 9 |
````

### sheet

A table split into titled sections, like an API reference or an RFC. Write `### Scope` followed by a Markdown table. For a flat table, use Table.

Options: `corner` (string), `frame` ("box" | "corners" | "rule" | "none").

````mdxcn-sheet
# Project overview

### Planning

| Item | Owner | Status |
| --- | --- | --- |
| Scope | Demo team | Complete |

### Delivery

| Item | Owner | Status |
| --- | --- | --- |
| Pilot | Demo team | In progress |
````

### compare

Options side by side. Write a Markdown table where `yes` and `no` become ✓ and –. For exact numbers on both axes, use Matrix.

Options: `accent` (string), `palette` ("mono" | "duo" | "multi"), `corner` (string), `frame` ("box" | "corners" | "rule" | "none").

````mdxcn-compare
# Options

| Feature | **Pilot** | Full launch |
| --- | --- | --- |
| Limited scope | yes | no |
| Feedback first | yes | no |
````

### matrix

A grid of exact numbers with labels on both axes. Write a Markdown table. For shaded intensities use Heatmap, and for yes/no features use Compare.

Options: `accent` (string), `palette` ("mono" | "duo" | "multi"), `corner` (string), `frame` ("box" | "corners" | "rule" | "none").

````mdxcn-matrix
# Sample classification

| Actual / Predicted | Positive | Negative |
| --- | ---: | ---: |
| Positive | 41 | 3 |
| Negative | 2 | 54 |
````

### invoice

An invoice with sender, recipient, line items and totals. Write the line items as a Markdown table and the sender and recipient as text. For a general table, use Table.

Options: `from` (InvoiceParty | string), `to` (InvoiceParty | string), `note` (string), `corner` (string), `frame` ("box" | "corners" | "rule" | "none").

````mdxcn-invoice
# Example invoice

@props {"from":"Sample Studio","to":"Demo Customer","note":"Illustrative amounts only."}

| Description | Qty | Rate | Amount |
| --- | ---: | ---: | ---: |
| Design | 2 | $100 | $200 |
| Review | 1 | $50 | $50 |

Subtotal: $250

**Total: $250**
````

### rank

Labels ranked by a number. Write `- 12,400 /docs`. To compare two histograms side by side, use Bars.

Options: `max` (number), `ticks` (number), `palette` ("mono" | "duo" | "multi"), `corner` (string), `frame` ("box" | "corners" | "rule" | "none").

````mdxcn-rank
# Sample visits by page

- 240 Overview
- 160 Reports
- 80 Settings
````

### funnel

Steps that narrow as people drop off. Write `- 12,400 docs`. For a plain ranking use Rank, and for a process use Flow.

Options: `ticks` (number), `stage` (string), `palette` ("mono" | "duo" | "multi"), `corner` (string), `frame` ("box" | "corners" | "rule" | "none").

````mdxcn-funnel
# Example conversion

- 240 Visits
- 60 Trials
- 12 Completions
````

### slope

Two values per row with an arrow between them. Increases use the accent and decreases fade.

Options: `fromLabel` (string), `toLabel` (string), `palette` ("mono" | "duo" | "multi"), `corner` (string), `frame` ("box" | "corners" | "rule" | "none").

````mdxcn-slope
# Example change

@props {"fromLabel":"Last week","toLabel":"This week"}

- Visits: 200 → 240
- Support requests: 40 → 32
- Trials: 50 → 60
````

### bullet

An actual value against a target on one bar. The marker shows the target.

Options: `ticks` (number), `palette` ("mono" | "duo" | "multi"), `corner` (string), `frame` ("box" | "corners" | "rule" | "none").

````mdxcn-bullet
# Example progress against targets

- Reviews: 8 / 10
- Interviews: 6 / 8
- Drafts: 4 / 4
````

### score

Ratings drawn as dots. Write `- Docs: 4/5`; halves draw a half dot. Bold the row that matters and the rest fade. For actual versus target, use Bullet.

Options: `max` (number), `palette` ("mono" | "duo" | "multi"), `corner` (string), `frame` ("box" | "corners" | "rule" | "none").

````mdxcn-score
# Illustrative review

- Clarity: 4/5
- **Completeness: 2.5/5**
- Readability: 4.5/5

Subjective sample ratings, based on the review checklist.
````

### waterfall

A running total drawn as floating bars. The first row is the starting value, the last is the result, and the signed values in between move it up or down.

Options: `ticks` (number), `palette` ("mono" | "duo" | "multi"), `corner` (string), `frame` ("box" | "corners" | "rule" | "none").

````mdxcn-waterfall
# Sample balance

- Opening: 100
- Income: +40
- Costs: -25
- Closing: 115
````

### stack

Parts of a whole on one bar. Write `- marketing: 48 js, 22 css, 30 images`. For a share shown as cells, use Waffle.

Options: `accent` (string), `ticks` (number), `palette` ("mono" | "duo" | "multi"), `corner` (string), `frame` ("box" | "corners" | "rule" | "none").

````mdxcn-stack
# Example time allocation

- Week 1: 40 Research, 35 Writing, 25 Review
- Week 2: 20 Research, 50 Writing, 30 Review
````

### spark

A sparkline made of block characters, scaled to the highest value. Write `2 3 5 8 — caption` inside the tag.

Options: `caption` (string), `palette` ("mono" | "duo" | "multi"), `corner` (string), `frame` ("box" | "corners" | "rule" | "none").

````mdxcn-spark
# Sample daily activity

2 3 5 4 7 6 8 — seven example days
````

### plot

A line or area chart built from columns of block characters. Write a list of numbers, or `- Mon: 4` rows to keep the labels.

Options: `height` (number), `variant` ("line" | "area"), `progress` (number), `palette` ("mono" | "duo" | "multi"), `corner` (string), `frame` ("box" | "corners" | "rule" | "none").

````mdxcn-plot
# Sample visits

- Mon: 12
- Tue: 18
- Wed: 16
- Thu: 24
- Fri: 28
````

### meter

A progress bar drawn with `=` characters, with dashes for the empty part. Write `67% — of the disk` inside the tag.

Options: `ticks` (number), `caption` (string), `palette` ("mono" | "duo" | "multi"), `corner` (string), `frame` ("box" | "corners" | "rule" | "none").

````mdxcn-meter
# Example completion

67% — of planned reviews completed
````

### waffle

A grid of 100 cells, filled to the value. Write `73% — tests green` inside the tag.

Options: `cells` (number), `columns` (number), `caption` (string), `palette` ("mono" | "duo" | "multi"), `corner` (string), `frame` ("box" | "corners" | "rule" | "none").

````mdxcn-waffle
# Example coverage

73% — of the sample checklist covered
````

### cells

A small grid of filled and empty cells. Write `- fragments: 1 0 1 0 0 / 0 1 0 1 0`. To show a share out of 100, use Waffle.

Options: `palette` ("mono" | "duo" | "multi"), `corner` (string), `frame` ("box" | "corners" | "rule" | "none").

````mdxcn-cells
# Example patterns

- Initial: 1 0 1 0 / 0 1 0 1
- Revised: 1 1 1 0 / 1 1 0 1
````

### bars

Two small histograms, before and after. Write `- before: 2 4 3 5 2`. For labels ranked by value, use Rank.

Options: `processor` (string), `palette` ("mono" | "duo" | "multi"), `corner` (string), `frame` ("box" | "corners" | "rule" | "none").

````mdxcn-bars
# Example distribution

- Before: 2 4 3 5 2
- **After: 3 5 6 7 4**
````

### heatmap

A labeled grid shaded by intensity. Write a Markdown table. For exact numbers use Matrix, and for a contribution calendar use Activity.

Options: `max` (number), `legend` (boolean), `caption` (string), `palette` ("mono" | "duo" | "multi"), `corner` (string), `frame` ("box" | "corners" | "rule" | "none").

````mdxcn-heatmap
# Example activity by team

| Team | Mon | Tue | Wed |
| --- | ---: | ---: | ---: |
| Support | 2 | 4 | 8 |
| Sales | 1 | 6 | 3 |
````

### activity

A GitHub-style contribution grid. Pass dated counts, or write `- 2026-03-02: 0 1 4 2 0*3` and the counts fill in day by day from that date.

Options: `weekStartsOn` (0 | 1), `max` (number), `legend` (boolean), `caption` (string | false), `palette` ("mono" | "duo" | "multi"), `corner` (string), `frame` ("box" | "corners" | "rule" | "none").

````mdxcn-activity
# Sample contributions

- 2026-11-02: 0 1 4 2 0 3 1
- 2026-11-09: 2 5 1 3 4 0 2
````

### uptime

One glyph per day for ok, degraded, down or no data, wrapping every 30 days. Shorthand keeps long runs short: `ok*40 down*2 ok*48`.

Options: `from` (string), `to` (string), `columns` (number), `palette` ("mono" | "duo" | "multi"), `corner` (string), `frame` ("box" | "corners" | "rule" | "none").

````mdxcn-uptime
# Example service history

@props {"from":"Nov 1","to":"Nov 14","columns":14}

ok*5 degraded ok*4 down ok*3
````

### calendar

One month as a seven-column grid. Write `- 12: launch` to mark a day; marked days use the accent and their labels are listed under the month. Today is shown in brackets, and a bold item sets it.

Options: `year` (number), `month` (number), `weekStartsOn` (0 | 1), `today` (number), `palette` ("mono" | "duo" | "multi"), `corner` (string), `frame` ("box" | "corners" | "rule" | "none").

````mdxcn-calendar
# November 2026

@props {"year":2026,"month":11}

- 18: Pilot begins
- **25: Review**
````

### timer

Time since a moment, how long ago it was, or the current time, updated every second. Write the start inside the tag: `2026-09-01T09:00Z — since deploy`.

Options: `kind` ("elapsed" | "ago" | "clock"), `at` (Date | number | string), `caption` (string), `palette` ("mono" | "duo" | "multi"), `corner` (string), `frame` ("box" | "corners" | "rule" | "none").

````mdxcn-timer
# Elapsed time

2026-11-16T09:00:00+09:00 — since the example pilot began
````

### countdown

Time remaining until a timestamp with an explicit timezone, such as 2026-12-01T09:00:00+09:00. Once it passes, shows the done label.

Options: `to` (Date | number | string), `done` (string), `caption` (string), `palette` ("mono" | "duo" | "multi"), `corner` (string), `frame` ("box" | "corners" | "rule" | "none").

````mdxcn-countdown
# Countdown

@props {"done":"Review is due"}

2026-12-01T09:00:00+09:00 — until the example review
````

### frame

A general frame for ordinary Markdown. Use the frame option for a box, corners, rules, or no border.

Options: `corner` (string), `frame` ("box" | "corners" | "rule" | "none").

````mdxcn-frame
# Team note

A general frame for **ordinary Markdown**.

- Keep the context next to the data.
- Link to the next step.
````
