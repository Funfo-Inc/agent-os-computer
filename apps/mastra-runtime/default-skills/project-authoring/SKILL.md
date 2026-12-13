---
name: project-authoring
description: "Write Pages, Tables, and dashboards inside a Project so they stay findable, sortable, and connected — not just readable once. Use whenever you create or update a Page with `project_upsert`, add rows with the `table_*` tools, or are asked to \"write this up\", \"save a summary\", \"record the results\", \"start a doc\", \"show me a chart\", \"build a dashboard\", or \"visualize the progress\" in a Project. Covers the frontmatter every Page owes (title, tags, dates, source), why a Page with no links is a dead end, when a Table beats a Page, writing searchable A4 HTML with Page UI components, templates and one Project accent, and naming a recurring series. Building a dashboard that keeps up with the Project — live Table data, the read-only SQL query channel, and animating what changed — is in the bundled `references/live-dashboards.md`, read on demand. Attached automatically to Project members — no need to add it manually."
compatibility: Uses `project_read` / `project_edit` / `project_note` / `project_upsert` / `project_delete` for Pages and `table_list` / `table_create` / `table_rows_add` / `table_row_add` / `table_row_update` / `table_query` for Tables, plus `project_search` to find what already exists. All of these attach automatically once you are a member of a Project. `references/live-dashboards.md` is read with `skill_read`.
metadata:
  version: "4.1.0"
  tags: "project page table frontmatter metadata tags linking authoring document chart visualization html embed live dashboard sql query widget animation progress image video"
---

# Project Pages

Create every new report, guide, dashboard and checklist as an **HTML Page**.
Use Tables for the underlying records. Search with `project_search` and check
`table_list` first. Update the right document when one exists. Record shared
knowledge in the Project so a person can open it and another agent can find it.

## Write a new Page

Use `project_upsert` with `path` under `pages/` ending in `.html`, a full
`frontmatter` object and the HTML **body fragment**. Agent OS adds the document
wrapper, metadata, A4 sizes and print styles. Never write the mounted file directly.

Use **Agent OS Page UI** for new Pages. Add `class="pui"` and `lang` to each
sheet. The writer embeds shared styles and controls. Read `references/page-ui.md`
with `skill_read` for the component patterns and choose a starter in `assets/`.
Replace every example fact, name, date and Table ID with verified Project content.

Choose one solid logo color for the first Page in `frontmatter.page_accent`
(`emerald`, `orange`, `gold` or `azure`). Respect an existing Project color.
Later Pages inherit it. Keep all sheets and charts consistent, with no gradients
or decorative illustrations. Use an accent for the main action or finding.

For a launch checklist, pass `pages/launch.html` and
`{"type":"Guide","title":"Launch review","tags":["launch","campaign"],"page_accent":"emerald"}`.

```html
<section class="pui" data-sheet="launch" lang="en" aria-label="Launch review">
  <h1>Launch review</h1>
  <article class="card stack" data-checklist>
    <div class="between"><h2>Before publishing</h2><output class="badge accent"></output></div>
    <div class="track"><i></i></div>
    <label><input type="checkbox"><span>Verify the tracking links</span></label>
    <small>Local checks reset on reload.</small>
  </article>
</section>
```

- Every top-level `section` is one sheet. Give it a unique and stable
  `data-sheet` ID of 1–80 letters, digits, underscores and hyphens, starting
  with a letter or digit. Preserve these IDs when editing or reordering.
  Readers pin individual sheets in chat. Give each an `aria-label` in their language.
- Use `portrait` (210 × 297 mm) for prose or `landscape` (297 × 210 mm) for
  wide charts. Page UI’s 10 mm padding leaves 190 × 277 or 277 × 190 mm.
  Keep a block together. Split long content across more sheets. Check the
  content fits at 100% including labels, legends, long names and live data.
  Keep sheet dimensions, margins and overflow under the reader's control.
- Keep facts in static text, with real headings, lists and tables. Search
  reads the markup without running scripts. Give charts a written takeaway.
  Use optional top-level `style` and `script`. Avoid external resources.
- Use specific titles, 2–5 topic tags, `date` (YYYY-MM-DD) for dated work,
  and separate owner, source and period fields as useful. Connect Pages with
  relative links like `<a href="policy.html">Policy</a>` or frontmatter
  `relations: [{"target":"policy.html","rel":"explains"}]`.
- A dashboard is also a Page. For live data put up to four Table IDs from
  `table_list` in `frontmatter.tables`, e.g. `["orders","targets"]`. Read
  `references/live-dashboards.md` with `skill_read` for row feeds and read-only
  SQL. Use `html-design` for the design. The sandbox can filter or calculate
  locally. It cannot persist changes or start runs. For shared to-dos keep
  status in a Table and change it through the authorized Table tools.

## Read and update

1. Use `project_read` for static text and an outline keyed by sheet ID.
   Pass `section` to read just one sheet. Read again with `source: true`
   to see the HTML fragment for editing. Continue with `from_line` if needed.
2. Pass the current `hash` as `expected_hash` to `project_edit`. Replace
   `section` by ID with inner HTML in `new_text`, or replace one unique
   `old_text` passage from the source. Set individual metadata fields with
   `frontmatter`. Reserve `project_upsert` with the hash for full replacements.
   On conflict read again, preserve other edits and reapply your change.
3. Use `project_note` for a short dated, signed fact. Notes collect on one
   sheet with the ID `notes`, added at the end of the Page if it has none.
   Pin short shared conventions for all agents only when needed with
   `frontmatter.pinned`. This is separate from a reader's personal chat pin.
4. Keep existing Markdown Pages (including `pages/intro.md`) in their original
   format and path. When your own instructions or another skill name a `.md`
   path for a Page, follow them: Markdown Pages still work. See
   `references/legacy-pages.md` and `references/markdown-figures.md` for
   legacy content. Preserve existing asset links.
5. Give the reader a link with the Page title and the exact `url` from the tool.
   Never guess the URL. If it is absent, give the Project and Page title.

## Tables

If you are about to write the same shape of Page for the fifth time — one per
day, one per customer, one per invoice — use a Table.

- **Page** — prose that is read: a policy, a decision record, a write-up, notes.
- **Table** — repeating records that are counted, filtered, and summed. Rows go
  in through `table_rows_add` (or `table_row_add` for a single record) and come
  back out through `table_query`.

More than a few rows go in with **one** `table_rows_add` call, never one
`table_row_add` per row: a thousand single-row calls take over an hour, one
batch takes seconds. For rows you computed with a command (a spreadsheet you
read, a calculation in Python), write them to a `.json` file in your workspace
(an array of row objects keyed by the field names) and pass its `path`, so you
never type the rows out. The call is all or nothing: a cell keyed by a name the
Table has no field for fails the whole batch, and nothing is added.

Rows are typed, so `table_create` is where you declare the columns and their
types once, up front. Getting that right the first time is much cheaper than
reconciling forty rows that each invented their own field names.

A recurring **report** is usually both: the numbers as Table rows, and one Page
per period that interprets them and links to the rows.
