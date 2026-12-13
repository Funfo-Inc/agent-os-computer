# Project dashboards and goal dashboards

The palette and live-verification guidance apply to every Project dashboard.
Choose its structure for the question: a calendar for practice dates, paired
bars for comparisons, or a stage view for a process. The goal composition and
starter below are optional; other dashboards do not need phases or next-step panels.

A dashboard should answer three things quickly: where the person is, what the
evidence says, and what to do next. The French learning-goal example exposed two
problems: uniform cards made every number equally prominent, and a future
milestone was presented as the latest result. Fix composition and meaning together.

## Project Pages

Use the Page UI patterns in `project-authoring` and start with a searchable
takeaway, the data and its controls. Each A4 sheet should make sense alone in
a chat pin. Identify the units, period, source, missing values and sample data.
Keep a single solid accent for the whole Project. The first Page chooses
emerald `#1f8055`, orange `#f0862f`, gold `#f2b63b` or azure `#3a8fe0`.
Use shades of that accent, dashes, shapes and labels to distinguish series.
Avoid gradients and decorative artwork. Use the kit's `--tone` for small text.

## A useful starting composition

For **standalone legacy embeds** only, `assets/goal-dashboard.html` is an offline starter. For new Project Pages use the dashboard fragment in `project-authoring`.
Its French plan is an example; it contains **no sample scores**. Adapt its `config`
to the actual Table id, field names, completed statuses, session types, skills,
target, phases, locale and timezone. Translate the static and rendered copy,
including `<title>` and `lang`, to the person's language. Change the layout when
the goal calls for another picture; this is a starting point, not a mandatory skin.

- Start directly with the relevant progress or result. Use 28–36px numbers
  where they help, with 12–14px supporting labels; omit a page-style headline.
- Three useful metrics in a row, separated by hairlines. Drop counts that don't
  help the person decide what to do, such as the number of database rows.
- A score comparison beside a tinted next-step panel. Use the accent for the
  data; reserve warning colors for an actual warning, not every score below a
  distant goal. Give the target marker a label and show units.
- A thin phase rail. A long phase name shouldn't force five tiny cards beside
  each other; on phones, turn the rail vertical. Calendar position is not proof
  a phase was completed, so don't add completion checkmarks based on dates alone.

One highlighted panel is usually enough. Let sections use the page's background;
avoid a rounded card around a second card around a metric. Align labels and
numbers, use tabular numerals, and remove stretched empty panels. Keep the actual
next action prominent rather than ending with a generic motivational slogan.

## Evidence before decoration

- **“Latest” means dated, completed evidence on or before today in the person's
  timezone.** Sort by the actual date field, not row order or update time. Select
  upcoming work separately, earliest first. Planned rows with prose in `Result`
  are still plans, and skipped sessions are not completed evidence.
- **Blank is unknown, not zero.** Reject null, empty or whitespace-only cells,
  booleans, invalid numbers and out-of-range scores before numeric conversion.
  A real zero remains zero; an unscored skill shows `—`.
- Name the metric you calculated. A mean of skill scores is an **average skill
  score**, not “readiness”, “mastery” or probability of passing. Define the scale
  and distinguish a practice target from an official exam rule.
- Show the denominator: “9 / 10 recorded sessions” does not mean 90% of a
  six-month goal is finished. When different skill dates contribute to a mean,
  say “latest scores”; for a trend, use comparable measurements over time.
- Keep observations and suggestions distinct. Use the latest completed session's
  next action when available; otherwise show the next scheduled row, or label a
  derived weakest-skill recommendation as a **suggested focus**. Never invent a
  session, improvement, streak, study time or pass verdict to fill a card.

The starter uses only completed sessions with all configured skills scored for
its average-score trend. Its per-skill bars can use each skill's latest completed
score. Adapt this rule if the actual Table measures one section per session.
It doesn't prescribe a schema for every goal.

## Live behavior and visual verification

Use the `project-authoring` skill's live-dashboards reference for Table subscriptions.
Register the message listener before posting `funfo:embed-ready`; accept messages
from the parent frame and replace derived data on each push. Keep chart elements
in place so CSS transitions animate from the previous value. An unavailable
Table must clear previous values. Respect reduced motion and show a useful shell
while the first push is pending.

Before delivery, render and **look at** the dashboard at roughly 980px, a Page column
around 700px, and 390px. Inspect both themes and a long label. Check that the
numbers, labels, target line and next step read clearly, with no clipping, and
that no page-style header or introduction has crept into the dashboard.

For comparisons, trace one populated row across its headings. In a CSS grid,
a wrapper around two amounts occupies one column unless its children
participate in the row's grid. Check both sides of the breakpoint where you
regroup the amounts or hide the headings. Each value still needs a label in
the compact layout. If you can open the Project viewer, try the first control
with the discussion panel open and closed. For a local preview, resize the
frame itself to simulate the narrower pane.

Also view the first-session state, a missing Table, and a later update. Put test
scores in a separate, explicitly labeled preview; never bake them into the
delivered file or write them to the person's Table.

Use the available browser screenshot tool. On an agent computer, the packaged
Chromium can also capture a local HTML fixture:

```bash
chrome=$(ls -d /ms-playwright/chromium-*/chrome-linux*/chrome | head -n 1)
"$chrome" --headless --no-sandbox --disable-gpu --hide-scrollbars \
  --virtual-time-budget=1500 --window-size=980,1100 \
  --screenshot=dashboard-wide.png "file://$PWD/dashboard-preview.html"
```

Inspect each A4 sheet at its actual size, including the longest labels and any
empty state. Keep every control and legend inside the sheet. For live data,
declare up to four Table IDs in frontmatter.tables, e.g. ["progress"].
