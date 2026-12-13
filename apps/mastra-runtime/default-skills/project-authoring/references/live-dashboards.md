# Live dashboards on HTML Pages

A dashboard is a sheet in a Project Page. Use the A4 sections and metadata
in `project-authoring`. Keep the main chart and controls legible as a pinned
sheet. Start with `assets/dashboard.html` and `references/page-ui.md` for simple grouped charts. The built-in chart receives Table rows automatically. Use the bridge below for custom views and queries.
Use a quiet loading state, labels in the reader's language, and a useful empty state.

## Live data

Set `frontmatter.tables` to an array of up to four Table IDs, such as
`["n2-sessions"]`. Look up the exact IDs with `table_list`. A script inside
the Page receives those Tables in the sandbox. The host only reads data.
Keep filters and UI state local, and never imply that local actions are saved.

- The dashboard receives the data as messages. Listen, then render:

```html
<script>
  addEventListener("message", (event) => {
    if (event.source !== window.parent) return;
    const msg = event.data;
    if (!msg || msg.type !== "funfo:embed-data") return;
    // msg.tables: [{ id, title, fields: [{ name, type }], rows: [{ id, cells: { col: value } }] }]
    render(msg.tables);
  });
  // Optional but recommended: announce readiness so data arrives immediately.
  parent.postMessage({ type: "funfo:embed-ready" }, "*");
</script>
```

- Messages keep coming while the Page is open: a row added or a cell edited
  anywhere else shows up within about half a minute.
- **The pushed rows are the only truth the dashboard has.** Re-render from the
  latest message every time; never cache the first one, and never keep a
  second copy of a cell's value as if it were stored. The one thing worth
  remembering between pushes is what you last *drew* — so the next frame can
  animate from it (below) — never what you believe the data is.
- Show a loading state until the first message arrives, and handle a Table
  that no longer exists (`title` is `null`, `rows` is empty).
- Each Table carries its first 500 rows. For more rows — or when you only need
  an aggregate — use the query channel instead of raw rows. There is no
  truncation flag: 500 received rows may be only a partial Table. Label a
  raw-row total as potentially partial at that limit; query for a complete total.
## Querying instead of receiving raw rows

When the dashboard needs an aggregate (`SUM`, `GROUP BY`), a join, or a Table bigger
than one rows push, ask the Page to run read-only SQL for you. Post a query
with your own correlation `id`; the answer comes back carrying the same `id`:

```html
<script>
  const pending = new Map();
  let seq = 0;
  function query(sql) {
    return new Promise((resolve, reject) => {
      const id = "q" + ++seq;
      pending.set(id, { resolve, reject });
      parent.postMessage({ type: "funfo:embed-query", id, sql }, "*");
    });
  }
  addEventListener("message", (event) => {
    if (event.source !== window.parent) return;
    const msg = event.data;
    if (!msg) return;
    if (msg.type === "funfo:embed-result") {
      const p = pending.get(msg.id);
      if (!p) return;
      pending.delete(msg.id);
      // Success: { id, columns: ["week", "avg_score"], rows: [["W1", 62], …] }
      // Failure: { id, error: "…" } — bad SQL, or too many queries at once.
      if (msg.error) p.reject(new Error(msg.error));
      else p.resolve(msg);
      return;
    }
    if (msg.type === "funfo:embed-data") refresh(); // data changed — re-query
  });

  async function refresh() {
    const result = await query(
      "SELECT json_extract(cells, '$.week') AS week, " +
        "AVG(CAST(json_extract(cells, '$.score') AS REAL)) AS avg_score " +
        "FROM rows WHERE table_id = 'n2-sessions' GROUP BY week ORDER BY week",
    );
    renderChart(result.columns, result.rows);
  }
  refresh();
</script>
```

- `SELECT` only, over the same schema `table_query` exposes: `tables(id, title,
  fields, …)` and `rows(id, table_id, cells, …)` with `cells` as JSON — reach
  into it with `json_extract(cells, '$.<column>')`. Results are capped at 200
  rows, so aggregate in SQL rather than pulling everything.
- Query results do **not** refresh themselves. Subscribe to the Table(s) you
  query with `?table=` anyway and re-run your queries on each
  `funfo:embed-data` message — that push is your change signal.
- At most 4 queries may be in flight at once; further ones are answered with an
  `error`. Batch with `GROUP BY` instead of asking per-category.

## Motion: animate the change, not the page

A dashboard earns its place by showing **what changed** at a glance — the ring
that fills when a session is marked done, the number that counts up to the new
score. Animation is how that change is read; decoration that moves for its own
sake competes with it.

- **Animate from what you last drew to what the latest push says.** Keep the
  previous drawn values (a ring's percentage, a bar's height, a counter's
  number) and tween to the new ones on every `funfo:embed-data`. The first push
  animates in from zero once; later pushes animate only what moved.
- **Prefer CSS transitions** on `transform`, `opacity`, `stroke-dashoffset`
  and `width`/`height` — the browser does the work and nothing drifts. Use
  `requestAnimationFrame` only for what CSS cannot transition, like a counting
  number.
- **Short and eased**: 300–800 ms, ease-out (`cubic-bezier(.2,.8,.2,1)`), a
  small stagger (30–60 ms) across a list or a calendar grid. Nothing loops
  forever except, at most, one subtle pulse marking "today" or "live".
- **Respect reduced motion.** Under `@media (prefers-reduced-motion: reduce)`
  — and `matchMedia` for scripted tweens — jump straight to the final state.
- **The first frame is the thumbnail.** Render the layout immediately with a
  quiet loading state, never a blank frame, so the pinned sheet and
  a slow first push both look intentional.
- **Inline everything.** No chart library from a CDN — it cannot load. SVG is
  enough for rings, bars, sparklines and calendars; `<canvas>` for thousands of
  points.

```html
<svg viewBox="0 0 120 120" width="160" height="160" role="img" aria-label="Progress">
  <circle cx="60" cy="60" r="52" fill="none" stroke="var(--track)" stroke-width="10" />
  <circle id="ring" cx="60" cy="60" r="52" fill="none" stroke="var(--accent)" stroke-width="10"
    stroke-linecap="round" transform="rotate(-90 60 60)"
    stroke-dasharray="326.7" stroke-dashoffset="326.7"
    style="transition: stroke-dashoffset .8s cubic-bezier(.2,.8,.2,1)" />
  <text id="pct" x="60" y="66" text-anchor="middle" font-size="22">0%</text>
</svg>
<script>
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let shown = 0; // what was last drawn — animation memory, not data
  function drawProgress(done, total) {
    const target = total ? Math.round((done / total) * 100) : 0;
    document.getElementById("ring").style.strokeDashoffset = String(326.7 * (1 - target / 100));
    const from = shown, start = performance.now(), ms = reduce ? 0 : 800;
    const step = (now) => {
      const t = ms ? Math.min(1, (now - start) / ms) : 1;
      const eased = 1 - Math.pow(1 - t, 3);
      document.getElementById("pct").textContent = Math.round(from + (target - from) * eased) + "%";
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
    shown = target;
  }
</script>
```

## What to draw

For a goal dashboard, read the `html-design` skill's dashboard reference and
adapt its starter. It covers hierarchy, a compact phase rail, meaningful metric
labels, and visual checks in both themes. Don't turn every field into a card.

Pick the one or two pictures that answer the question a reader opens the Page
with; a dashboard does not have to show everything the Table holds.

| The reader asks | Draw |
| --- | --- |
| How far along am I? | a progress ring or bar, done / total, with the count |
| How long is left? | a countdown to the deadline, in days |
| Am I keeping it up? | a calendar grid of sessions, today marked, streak counted |
| Am I getting better? | a sparkline or small line chart of scores over time |
| What is next? | the next one or two planned rows, by date |

Sort completed evidence by its date, excluding future and skipped rows; choose
upcoming work separately. A planned milestone with text in `Result` is not a
completed result. Keep missing scores as `—` (never convert blanks to zero), and
label a mean of scores as an average, not as “readiness”.

Light and dark: the host applies the Page's scheme using `html.light` /
`html.dark` and adjusts `prefers-color-scheme` rules and `matchMedia` results.
There is no theme-message contract to implement. Define both themes with the
`html-design` hooks and use system media queries as the standalone fallback.
Keep text short — a dashboard sits inside a Page column, and
the prose that explains the numbers belongs in the Page around it, where search
can find it.
