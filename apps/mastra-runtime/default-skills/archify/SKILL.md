---
name: archify
description: "Draw diagrams as explorable standalone HTML pages with the `archify` command on this agent computer: architecture, workflow, sequence, data flow, lifecycle/state, ERD, class, tree, timeline and waterfall, with light/dark themes, motion, and PNG/SVG export. Accepts a description, documents, a code repository, or Mermaid. Also makes a one-page explainer (conclusion first, structured panels, native diagrams and charts) when someone asks for an answer as a page. Load it BEFORE drawing whenever someone asks you to draw, diagram, map, or visualize a system, process, approval flow, API call, pipeline, schema, status flow, org breakdown, history or timing, or to turn Mermaid into a picture. Not for dashboards, KPI pages or data reports (that is `html-design`)."
license: MIT (adapted from archify's own skill, github.com/tt-a1i/archify; see LICENSE)
compatibility: Needs the `archify` command, baked into the agent computer image with its package at /opt/archify, and a shell.
metadata:
  version: "1.0.1"
  upstream: "archify 3.2.0"
  tags: "diagram architecture workflow flowchart sequence dataflow lifecycle state erd schema class tree timeline waterfall mermaid explainer"
---

# Diagrams with archify

`archify` turns a JSON description of a diagram (the **candidate**) into a
checked, self-contained HTML page: laid out, routed, validated, and opened in
a real headless browser before you hand it over. You write the candidate;
archify does the drawing. The page pans and zooms, follows paths, switches
light/dark, and exports PNG/SVG — the reader needs nothing installed.

## Where everything is

- **The command is `archify`**, on your PATH. archify's own guides write
  `node bin/archify.mjs …` — always run `archify …` with the same arguments.
- **Its package is read-only at `/opt/archify`**: schemas in
  `/opt/archify/schemas`, example candidates in `/opt/archify/examples`,
  authoring guides in `/opt/archify/references`. They are outside your
  workspace, so read them with the shell (`cat`, `sed -n`). The guides are
  long: list headings with `grep -n '^#' <file>` and read the section you need
  with `sed -n '<from>,<to>p' <file>` rather than dumping a whole file into a
  truncated output.
- **Work in your thread workspace.** Give each new diagram its own folder,
  `diagrams/<type>-<slug>-<YYYYMMDD-HHMMSS>/` (local time, chosen once), and
  keep the candidate and `<slug>.html` in it; repairs reuse it, a later request
  gets a new folder. Run every command from inside that folder
  (`cd <folder> && archify …`) so `meta.output` and the output path agree.
- **Receipts go out of sight.** Give every `finalize` run its own
  `--out-dir .checks/<n>` — 1 for the first run, then 2, 3… — so its receipts
  land there instead of beside the page. Files hides dot-folders, so the
  person sees only the candidate, the page and its delivery receipt, however
  many repair rounds it took. Never reuse a number: a run that reached
  `browser-check` owns its receipts, and a later run will not overwrite them.
- **This agent computer pins archify.** Update checks are off: never offer to
  update it and never run its `check-update` script. There is no desktop, so
  never pass `--open` or run `preview`, `open-artifact` or `demo` to show a
  diagram — the reader opens the file from the chat (see Delivery).

## Choose the artifact

- Asked to draw or visualize a system, flow, schema, status, history or
  timing → a **native diagram**; pick its type in the Type router.
- Asked for the **answer as a page** ("make it a page", "one page", "something
  I can share", 「ページにまとめて」, 「做成一页」) → an **explainer**. Read
  `/opt/archify/references/explainer-authoring.md` for its conclusion, reasons,
  scope, board layout and optional native diagrams; write the complete draft
  as `candidate.archify.md`, then run `archify finalize explainer …`. Use panel
  patch (`archify patch explainer …`) for local revisions. Never make an
  explainer unasked, and never offer to make them automatically from now on.
- A page needs a conclusion with structure behind it. Chat, one-line answers
  and raw command output get no page.
- Dashboards, KPI tiles, data tables and recurring reports are not diagrams:
  write those as ordinary HTML following `html-design`.

## Native diagram authoring

1. Choose `architecture`, `workflow`, `sequence`, `dataflow`, `lifecycle`,
   `erd`, `class`, `tree`, `timeline`, or `waterfall` from the question. When
   the choice is ambiguous, run `archify guide "<scenario>" --json`; its
   scenario examples are structural references, not facts to copy.
2. Read `/opt/archify/references/authoring-defaults.md` and the mode's example
   from the Type router. For every mode except Architecture, also read the
   mode's schema and `/opt/archify/schemas/common.schema.json`. Read the
   relevant schema definition before choosing any new field, enum, or
   constrained text, especially boundary kinds. Examples teach shape, not
   facts: use fresh IDs, wording, and layout. Go directly to the candidate —
   no preliminary help, doctor, starter validation or temporary diagrams.
   Query `archify brands <name>` only for a mark the person asked for; read
   `/opt/archify/references/brand-marks.md` for an unknown mark with a URL they
   gave you.
3. For a diagram of a real codebase, read
   `/opt/archify/references/repository-authoring.md` while tracing the behavior,
   and cite source evidence in the candidate.
4. Once the requested scope is covered, write the **complete** candidate
   directly, without planning coordinates in prose:
   - Show the main journey and the branches that change behavior; keep
     control roles and behavior-changing conditions; leave room for the real
     relationship labels. No node, relationship, card, or boundary count is a
     target or a ceiling.
   - Use automatic routes first; add explicit routing only for a necessary
     branch, return, supplied geometry, or measured repair.
   - Set `meta.quality_profile` to `"showcase"` unless the reader asked for a
     dense `standard` map.
   - **ERD**: table-first. Every physical column goes in
     `entities[].attributes` with its SQL type and source comment; state every
     key role a column carries (`key` takes a role or a list, so a junction
     column is `["pk", "fk"]`, and every `fk` also needs `references` like
     `"orders.id"`); never move columns into cards instead. Group tables into
     functional domains, give each a concise `tag`, and place each domain in
     one solid rectangle of grid cells (one row, one column, or a filled block
     — not an L); a tagged table always needs `row`/`col`, or the renderer
     reports `erd/domain-not-drawn`. A multi-domain schema reads best as one
     domain per column. Over roughly 8 tables or 50 fields, author the first
     complete pass at `standard` and upgrade once the layout reads.
5. Run `finalize` on the complete first candidate and keep the candidate
   unchanged while it runs:

   ```bash
   cd <folder> && archify finalize <type> candidate.json <slug>.html --quality showcase --out-dir .checks/1 --json
   ```

   For a repository-backed candidate add `--repo-root <repo-root>`. Pass the
   `--quality` that matches `meta.quality_profile`. A passing receipt proves
   the included validate, deliver, strict check and real-browser
   `browser-check` gates passed; use its compact summary.
6. **A non-zero exit is never success.** Read the compact stdout or
   `evidence.summaryReceipt`, then repair the failed gate as
   `/opt/archify/references/delivery-contract.md` describes (section "Failed
   finalize and candidate repair"), including its repair limit. Preserve the
   requested meaning and source evidence. For several tangled Architecture
   routes read `/opt/archify/references/architecture-layout-repair.md`; for
   measured field or geometry failures read
   `/opt/archify/references/authoring-contract.md`. Edit the connected
   neighborhood and rerun the complete `finalize` command with the next
   `--out-dir .checks/<n>`.

Before the first candidate, use these guides and the person's material — not
archify's implementation. Inspect the implementation under `/opt/archify` only
when diagnostics stay unactionable after focused repairs.

## Type router

| Type | Use for | Schema | Example |
|---|---|---|---|
| `architecture` | Components, services, cloud/security boundaries, infrastructure; what something is made of | `/opt/archify/schemas/architecture.schema.json` | `/opt/archify/examples/web-app.architecture.json` (systems, services, libraries); `/opt/archify/examples/production-deployment.architecture.json` (deployments) |
| `workflow` | Processes, approval gates, runbooks, tool calls, CI/CD; plans and step-by-step procedures | `/opt/archify/schemas/workflow.schema.json` | `/opt/archify/examples/agent-tool-call.workflow.json` |
| `sequence` | API call chains, request lifecycles, async traces; back-and-forth between people or teams | `/opt/archify/schemas/sequence.schema.json` | `/opt/archify/examples/cache-miss-request.sequence.json` |
| `dataflow` | Pipelines, ETL, lineage, consumers; where money, data or documents go | `/opt/archify/schemas/dataflow.schema.json` | `/opt/archify/examples/product-analytics.dataflow.json` |
| `lifecycle` | Status transitions, retries, waiting and final states; where an order or application stands | `/opt/archify/schemas/lifecycle.schema.json` | `/opt/archify/examples/deployment-release.lifecycle.json` |
| `erd` | Tables, attributes, primary/foreign/unique keys, cardinality | `/opt/archify/schemas/erd.schema.json` | `/opt/archify/examples/orders.erd.json` |
| `tree` | Single-parent breakdowns: org-style decomposition, feature or capability trees, repository/module trees | `/opt/archify/schemas/tree.schema.json` | `/opt/archify/examples/payment-platform.tree.json` |
| `class` | Classes, interfaces, selected members, and the relationships between types | `/opt/archify/schemas/class.schema.json` | `/opt/archify/examples/payments.class.json` |
| `timeline` | When things happened: incident reviews, release histories, timestamped events on a proportional clock with source lanes | `/opt/archify/schemas/timeline.schema.json` | `/opt/archify/examples/payment-incident.timeline.json` |
| `waterfall` | Where the time went: span durations, overlap and nesting of one request or run | `/opt/archify/schemas/waterfall.schema.json` | `/opt/archify/examples/checkout-request.waterfall.json` |

For an everyday subject (a closing procedure, an approval chain, where an
order stands), keep the same modes and semantic types and name them for the
reader: everyday `icon` values and `meta.legend` labels, as in the "Node
icons" section of `/opt/archify/references/authoring-contract.md`. Ask for
missing facts — dates, amounts, rules, who owns a step — instead of inventing
them; one `ask_user` question carrying everything you need.

## Mermaid input

Read Mermaid for topology and meaning, then author fresh archify JSON; do not
copy Mermaid styling. `flowchart` / `graph` → `workflow` (or `architecture`
for a component map); `sequenceDiagram` → `sequence`; `stateDiagram` →
`lifecycle`; `erDiagram` → `erd`; `classDiagram` → `class`.

## Language

Write every reader-facing string in the reader's language and set the matching
`meta.locale`. On this agent computer **`ja` is a bundled viewer catalog**, like
`en`, `zh-CN`, `zh-TW`, `es`, `ko` and `ar`: `meta.locale: "ja"` alone gives
the viewer Japanese controls. (archify's guides predate that and tell you to
paste translations for Japanese — skip that.) For any other language, follow
the "Language consistency" rules in
`/opt/archify/references/authoring-contract.md`. Keep product names, code
identifiers, commands and API paths exactly as they are.

## Delivery

- `finalize` stops at the first non-passing gate. A passing run reports
  `visualReview: "not-requested"` — that is normal.
- When a passing Architecture receipt reports
  `visualReviewRecommendation.signals.resolvedCrossovers`, copy the candidate
  aside and apply the hints in one edit that changes only node positions and
  sizes, then rerun `finalize` once with the next `--out-dir .checks/<n>`. If
  that run fails or reports more crossings, restore the copy and finalize it
  with the number after that. Do not start a second placement round.
- When `layoutReviewRecommendation.action` is `inspect-sequence-width`, follow
  "Sequence width review" in `/opt/archify/references/delivery-contract.md`.
- For workflow viewport overflow, read "Workflow viewport repair" in
  `/opt/archify/references/authoring-contract.md` before the next layout edit.
- Perceptual review is optional. When the person asks for it, run
  `archify visual-check <slug>.html --out-dir .checks/visual` and look at the PNG
  captures it writes before claiming anything about how the diagram looks.

**Handing it over.** Name the `.html` file's path in your reply — the chat turns
it into a link that opens the diagram (a diagram is ~800 KB, so it takes a
moment to appear). One file per diagram; never paste the HTML into the chat.

- **Into a Project:** copy the finished HTML into the Project's `assets/` folder
  and embed it in a Page with an `html:` link on its own line, as
  `project-authoring` describes.
- **As a file elsewhere:** upload it with `drive_upload`.
- **Revisions:** edit the same candidate and finalize again into the same
  folder; do not start over.
- The viewer runtime has further features (share cards, route/reach cards,
  deep links, presentation, search/focus): read
  `/opt/archify/references/viewer-runtime.md` only when someone asks for one.

## Your reply

Reply in the person's language, as briefly as the result allows — the diagram
carries the content, so one diagram usually needs one line.

- Lead with what the diagram shows and its path.
- When someone wants to understand a system rather than draw a described
  subject, add one or two sentences with the key takeaway.
- State anything that changes how it should be read: the abstraction level or
  deliberately omitted parts, illustrative rather than measured values,
  missing source evidence, or requested content dropped or merged during
  repair.
- Several diagrams: one completion line with a short per-diagram list.
- Do not recap commands, repair rounds, hashes, quality profiles or receipts.
  Asked whether it was checked, answer in one line — "Automated checks passed;
  not visually reviewed" — and claim visual inspection only when you did one.
- For an explainer: the conclusion and the page's path, in two or three lines.
