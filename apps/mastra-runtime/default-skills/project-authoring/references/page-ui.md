# Agent OS Page UI

Use `project_upsert` with `pages/<slug>.html`. The body is a fragment. Each
top-level `section` gets `class="pui"`, a stable `data-sheet`, `aria-label` and
`lang`. Add `data-orientation="landscape"` to wide sheets. Keep titles,
decisions, key numbers, units and dates in static text for search and print.

## Start with a pattern

Read the closest fragment with `skill_read` from this skill. Adapt the content
to the Project. Replace the sample facts, dates, IDs, field names, links,
states, currencies and all labels. Translate the copy into the reader’s language.
Never pass example activity off as real work.

| Need | File | What to adapt |
| --- | --- | --- |
| Live dashboard | `assets/dashboard.html` | Landscape, row-fed trend and channel breakdown. Declare both source IDs in `frontmatter.tables`. |
| Report | `assets/report.html` | Portrait metrics, daily chart, sortable and searchable table. |
| Knowledge base | `assets/brief.html` | Portrait guide, decisions, schedule and checklist. |
| Planning | `assets/launch.html` | Landscape calendar, review trace and copyable snippet. |
| Interactive review | `assets/workshop.html` | Forecast calculator, locally editable ad preview, timer and tabs. |

The writer embeds CSS and JavaScript once. Use only the fragment. Omit imports,
frameworks, document wrappers, the gallery controls and external resources.
On the first Page choose `page_accent` from `emerald`, `orange`, `gold` or
`azure`. Match existing branding if present. Subsequent Pages inherit it.
Use `--brand` and `--on-brand` together for a filled control, `--tone` for
small colored text and `--tint` for emphasis. Use the same accent across sheets.

## Compose a sheet

- Use `header`, `h1`, a short takeaway, the useful content and an optional
  `footer` for sources. A compact dashboard can start directly with data.
- Layout classes include `stack`, `row`, `between`, `wrap`, `pair` (two columns)
  and `metrics` (each child contains a `small` label and a `strong` value).
- Use `card stack` for a related group, `note` for a callout, `badge accent` for
  emphasis, `sub` for supporting text and `avatars` with `avatar` initials.
  Use real buttons with `primary`, `outline` or `secondary`, `field` inputs and
  `switch` checkboxes. Prefer native `details` and `summary` for disclosure.
- Use `data-checklist` on a container of checkbox labels. Add an `output` for
  the count, `<div class="track"><i></i></div>` for progress, a `data-reset`
  button to clear. A `data-timer="900"` element gets a 15-minute timer.
- Mark a group `data-tabs`. Use buttons with `data-tab="name"` and separate
  `data-panel="name"` children. The first tab starts active unless another
  button has `aria-pressed="true"`. Keep essential text visible on paper.
- `data-calendar="range"` or `"single"` adds a keyboard-accessible calendar.
  Optional `data-start` and `data-end` are ISO civil dates. `data-time` uses
  local HH:mm. A selection is local to this view.
- For a trace, group `details` inside `class="trace"`. Put a clear sentence
  in each `summary` and evidence in a `div`. The default is completed.
  Use `data-state="running"`, `"error"` or `"pending"` on the matching details.
  Report observable actions and results. Never simulate progress or include
  private reasoning. Label dated snapshots.
- Use `<div data-code="HTML"><pre><code>&lt;h1&gt;Title&lt;/h1&gt;</code></pre></div>`.
  Escape ampersands and angle brackets. Copy uses the original plain text.
- `data-table-tools="3"` groups a static table, search input, `output`,
  `data-prev` and `data-next` buttons. The number is rows per view.
  Use buttons in sortable headings and numeric `data-value` on formatted cells.
  Keep totals in the static takeaway.

## Data and behavior

For `data-chart="line"`, `"bars"` or `"donut"`, use nonnegative additive
values, one per distinct short label in display order. Use `data-unit` for a
suffix. For static values put `<ul><li data-value="42">Mon</li>…</ul>` inside.
For live values set `data-table` to the exact declared Table ID and `data-label`
and `data-value` to its text and number field names. It reads the latest push
and handles missing, empty and partial results. It does no grouping or sorting.
Limit lines and bars to 12 points and donuts to six slices. For larger sets or
aggregates, read `references/live-dashboards.md` and use its read-only queries.

All controls reset on reload. Make that clear for checklists and inputs.
Use Tables and the authorized tools for durable changes. Keep each sheet useful
alone when pinned. Check the longest labels, six-week calendars and expanded
rows at full size. Split content across sheets if needed.
