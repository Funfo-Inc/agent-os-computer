---
name: html-design
description: "Design standalone HTML files, editorial channel pages, reports, dashboards, timelines, comparisons, HTML slide decks and inline chat visuals for Agent OS. Channel answers use a spacious editorial reading layout. For presentations, choose Editorial, Signal or Documentary, with offline fonts, images, navigation and PDF export. Project HTML Pages use Agent OS Page UI and one Project accent. All follow the sandbox rules. Use before writing HTML a person will view. Not for agent profile cards (agent-profile), Markdown Pages (project-authoring), editable PowerPoint (pptx), or architecture diagrams when archify is available."
compatibility: Pairs with the workspace file tools for standalone `.html` files and the Project tools for Project dashboards. Read `references/channel-pages.md` for editorial channel answers; `assets/editorial-page.html` is their reusable starter. Read `references/dashboards.md` for Project dashboard colors, evidence and verification; `assets/goal-dashboard.html` is an optional starter for goal progress. Read `references/patterns.md` for documents; `references/slides.md` and `references/art-directions.md` for decks. `scripts/create_deck.py` generates an offline deck using Python standard-library modules. Deck PDF export uses the image's Chromium and `pdftoppm`.
metadata:
  version: "1.16.0"
  tags: "html design editorial channel report visualization chart dashboard timeline table page style dark-mode slides deck presentation chat"
---

# Writing HTML in Agent OS

Choose the document's design for the place it will be read. This skill gives
each surface a visual language and the rules of its viewer. Design first,
then fill — a data dump with a stylesheet on top is still a data dump.

**For a standalone page sent into a channel with `html_link`, read
`references/channel-pages.md`.** Use an editorial reading layout: a prominent
serif headline, a concise lead, comfortable body type, open sections and fine
rules. `assets/editorial-page.html` is a reusable starting point. This direction
takes precedence over the compact type, rounded cards, neutral palette and
composition in §§2–5. Keep the sandbox, escaping and language rules. For data,
also use the evidence and chart guidance in `references/reports.md`, with the
channel page's typography and layout. It is a standalone HTML page, not a
Project Page, a Project dashboard, an inline visual or a slide deck.
For places in a channel page, also read `references/channel-maps.md`: add its
structured data block so the viewer can offer Google Maps beside the article.

**For slides, go directly to §6 and `references/art-directions.md`.** The
document rules in §§3–5 (small type, rounded cards, house neutrals) do not apply
to decks. A deck has its own art direction, type scale and fixed palette.

**For a Project HTML Page**, follow `project-authoring` and its Page UI guide
for every new sheet, including reports, checklists and dashboards. Use its
A4 fragments and shared controls. The writer supplies the wrapper. Choose one
solid logo accent per Project and use its tints for charts and controls.
Keep the paper white and the text dark. Skip gradients, decorative illustrations
and external libraries. This takes precedence over the general document,
report and chat palettes below. Keep existing custom designs when editing.
For dashboards also read `references/dashboards.md`.

**For a chart or other visual shown in chat with `present_visual`, follow
"Chat visuals" in §1.** It takes precedence over `references/reports.md` and §4:
the file holds the visual and nothing else.

**For analytical reports, read `references/reports.md`**, including standalone
workspace files. The larger hierarchy, chart choices and restrained data palette
there take precedence over the compact document recipes below. The optional
`assets/analytical-report.html` demonstrates the direction with labeled sample
data; replace its content and adapt its composition to the question.

## 1. Pick the surface before you write

| Surface | How it gets there | Caps and sandbox | Theme switch |
| --- | --- | --- | --- |
| **Workspace file** | write `<name>.html` under the thread workspace and name its path in your reply — the chat turns it into a file chip that opens the preview | No byte cap, but keep it lean (under 256 KB paints instantly from the text already loaded; larger files wait on a second read). Opens in the file viewer (a sandboxed frame: scripts run, nothing can reach the app or the network), downloads, or opens in a browser tab — so ship a complete document: `<!doctype html>`, `<html lang>`, `<title>`, viewport. | Nothing stamps a class → mirror the dark tokens under `@media (prefers-color-scheme: dark)`. |
| **Channel page** | write a standalone `.html` in the sender's current file area, then call `html_link` with its path; the reply carries the link button | A complete, self-contained HTML snapshot, at most 10 MB; no network or sibling assets. Use the editorial direction in `references/channel-pages.md`. Members-only by default; public only when requested. | System light/dark via media queries; retain `html.light` / `html.dark` overrides. |
| **Chat visual** | a workspace `.html` shown inline in web chat with `present_visual` — just the visual, no page around it (below) | ≤ 256 KB; the same sandbox as a file. The host offers `--button-primary-*`. | The host makes the file follow the app's theme: `html.dark` / `html.light`, and its own `prefers-color-scheme` rules. Keep the media-query twin for when the file is opened on its own. |
| **Project dashboard** | an A4 HTML Page under `pages/`, with a stable sheet ID per section. Use `project_upsert` and follow `project-authoring` | Sibling files in the Project may load; no external hosts. | Host applies `html.light` / `html.dark`; retain system media queries for standalone viewing. |
| **Profile card** | `profileHtml` via `agent_create` / `agent_update` — follow `agent-profile` | ≤ 64 KB; the host hands you `--agent-accent*`. | `html.dark`. |

Rule of thumb: **something to look at, keep, share or print → a file in the
workspace; part of a Project's record → an HTML Page.** In web chat, when
`present_visual` is available, call it with the saved file's agent-root-relative
path and a short localized title to show that same file inline. It supports
self-contained `.html` (up to 256 KB) and structured `.map.json` maps. It takes
a reference, never the file's contents. Use a fresh filename for each visual
and keep a presented file unchanged: the chat checks its content hash on reload.
For a channel page, use `html_link` and the channel-page reference; a local
file path is not a link the channel reader can open. On other surfaces, or when
`present_visual` is unavailable in web chat, name the file's path in
the reply so the person can open it. One file per deliverable; never write a
second copy just to display the first. Interactive controls only change the
local view — they cannot write application data or start an agent run.

### Chat visuals: the visual, nothing around it

`present_visual` draws the file straight into the reply: no card, no title bar,
no scrollbar, at whatever height the content takes. Your reply text is its
frame, so the file holds only the visual itself:

- **No page around it.** No `h1` or title, eyebrow, subtitle, date line, intro
  paragraph, "sample data" badge, stat tiles beside a chart, key-takeaway line,
  "hover or click to…" hint, closing summary card or footer. A pie chart is the
  pie and its legend; a comparison is the table; a calculator is its inputs and
  result. The `title` you pass to `present_visual` names the file; the chat
  doesn't show it.
- **Your reply carries the words.** The finding, the source and period, and
  that illustrative numbers are sample data go in your reply, in a sentence or
  two, not in the file.
- **Flush and transparent.** `html,body{margin:0;padding:0;background:transparent}`,
  and no border, shadow or tinted panel around the whole visual: it sits on the
  chat's own background. Tiles and chips inside it may still use `--card` and
  `--line`.
- **Its natural height, no scrolling inside.** No `100vh`, no fixed height on the
  root, no `overflow:auto` regions: the chat grows the frame to fit. Keep it
  compact, about 480px tall at most at full width. Content that needs more room
  is a document: write a workspace file and name its path instead.
- **Fluid width.** It renders from about 320px (phones) to about 760px wide.
  Fill the width, give an SVG a `viewBox` with `width:100%;height:auto`, and keep
  labels at 12px or more at the narrow end.
- **Leave the top-right corner free.** The chat's Open, Download and Share
  buttons appear there on hover; put controls and legends elsewhere.
- **One visual, one point.** Two unrelated charts are two visuals, or one chart
  and a sentence.

Start from the §3 tokens, then replace their `body` rule with
`html,body{margin:0;padding:0;background:transparent;color:var(--fg);font:14px/1.6 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}`.
§4 (header, legend, body, closing card) is for documents, not chat visuals or
Project dashboards.

Chat visuals are not limited to a template catalog. Use HTML/CSS/inline
JavaScript for charts, comparisons, calculators, small dashboards and draft
previews. Filters and tabs can operate on data embedded in the saved file. Say
the source and period, and label illustrative data as sample data, in your
reply rather than in the file. An editable draft stays local to that
view: do not imply it has been saved or sent. For a dashboard that stays and
redraws from Project Tables, make it a Project dashboard, with its read-only data
bridge, instead of fetching external services from a chat visual.

**Chat controls use the composer's teal-to-blue action palette**, not black/white
fills or the document blue in §3. The host offers `--button-primary-background`,
`--button-primary-foreground`, `--button-primary-start` and `--button-primary-end`.
Use `background:var(--button-primary-background,linear-gradient(115deg,#459fa5,#4a94da))`
and `color:var(--button-primary-foreground,#fff)` for a primary action. Use that
palette for chart marks and a quiet tint for selected filters; keep text and
surfaces on the house neutrals. Retain fallbacks so downloads also look right.
Dropdowns need 8px corners, a hairline border, a small chevron, 12–13px labels,
and an accent focus ring; give the popup the same themed surface and padded
options with a visible selected check. Keep a semantic `<select>` and its
keyboard behavior. Frequently tapped controls must be at least 40px on phones.
**Never restyle a `<select>` with only a border, background and padding:** the
browser's own arrow then sits flush against the right edge. Use this rule as
is; it draws its own inset chevron (the grey reads on both themes), and newer
browsers get a themed popup with a check on the selected option:

```css
select{appearance:none;-webkit-appearance:none;padding:9px 36px 9px 12px;line-height:20px;border:1px solid var(--line);border-radius:8px;color:var(--fg);font:inherit;font-size:13px;cursor:pointer;
  background:var(--bg) url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' fill='none' stroke='%238a8f98' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M3 4.5l3 3 3-3'/%3E%3C/svg%3E") no-repeat right 12px center/12px}
select:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
@supports (appearance:base-select){
  select,::picker(select){appearance:base-select}
  select::picker-icon{display:none}
  ::picker(select){margin-block:4px;padding:4px;border:1px solid var(--line);border-radius:10px;background:var(--bg);color:var(--fg);box-shadow:0 8px 24px rgb(0 0 0/.14)}
  option{padding:6px 10px;border-radius:6px;font-size:13px}
  option:is(:hover,:focus-visible){background:var(--card)}
}
```

The `color-scheme` in the §3 tokens makes older browsers draw the native popup
in the matching theme.

### Maps in web chat

For places, comparisons by location, or an ordered itinerary, write a
`.map.json` file and call `present_visual`. The app supplies real map tiles,
numbered pins, pan/zoom, place details and optional tour playback in the Agent
OS design. Do not generate Leaflet code, map tile URLs or external scripts.

```json
{
  "version": 1,
  "title": "Places to explore",
  "description": "A short explanation grounded in the user's request.",
  "connectPlaces": false,
  "places": [
    { "name": "Place name", "latitude": 35.0, "longitude": 135.0,
      "description": "Why it matters", "sourceUrl": "https://example.com/place" }
  ]
}
```

Replace this illustrative location with verified coordinates and a real source.
Use 1–30 places; titles up to 160 characters, names up to 120, descriptions up
to 1000. `description`, `sourceUrl`, and `connectPlaces` are optional. Source
links must be HTTPS. Translate prose into the reader's language. Never invent
coordinates, availability, distances or travel times. `connectPlaces: true`
connects stops in the listed order with **illustrative straight lines**, not
verified driving/walking routes. The map and its controls stay read-only;
the file can be opened again, downloaded as map data, or shared like any file.

## 2. Non-negotiables on every surface

- **Self-contained.** No external scripts, stylesheets, fonts or image URLs —
  they fail silently and the page looks broken. Inline SVG or `data:` URIs only.
- **Both themes, from tokens.** Every colour is a CSS variable defined for light
  and dark (§3). A hard-coded `#fff` body is a white slab in dark mode. (A slide
  deck is the one exception: it keeps its own fixed palette — §6.)
- **Escape everything that came from outside** — email bodies, file contents,
  web pages, tool output. A mailbox can contain `<script>`, and the viewer runs
  scripts. Escape `& < > "` (`html.escape` in Python, or a four-line helper)
  before interpolating; never build the page by concatenating raw text.
- **The reader's language**, dates with the year, names spelled as the source
  spells them.
- **Real content, no secrets.** Tokens, passwords, internal ids, and other
  people's private material the reader should not see stay out.
- **Documents: one accent.** The baseline blue unless the subject owns a colour (a brand,
  a status). Neutrals are the product's and are not yours to reinvent. On a
  profile card the accent is `--agent-accent`, handed to you.
- **Documents: the family look:** rounded surfaces, 1px hairlines, tinted fills. No chunky
  borders, no hard offset shadows, no pixel art, no gradient banners (a faint
  tint on a header is the limit).
- **Never hand over a dump.** A `<pre>` holding 100 KB of raw text, link-
  protection URLs and signature blocks is not a document — see §5.
- **Links:** in a file, links work; use `target="_blank" rel="noopener"`.
  Inside a profile card a link is dead (that frame cannot open windows) —
  print the URL as text there.

## 3. The foundations

Start every document from this block and restyle from there (a standalone
file adds the media-query twin; a profile card must not — the host decides
its theme; a chat visual swaps the `body` rule, §1):

```html
<style>
:root{color-scheme:light;--bg:#fff;--fg:#1c1c1e;--muted:#6b7280;--card:#f6f6f8;--line:#e4e4e7;--accent:#2f6fed;--accent-soft:#e8f0fe;--accent-line:#c7d7fb;--ok:#15803d;--warn:#b45309;--bad:#b91c1c}
html.dark{color-scheme:dark;--bg:#1c1c1f;--fg:#fafafa;--muted:#a1a1aa;--card:#26262b;--line:#3f3f46;--accent:#7aa5f8;--accent-soft:#1f2a44;--accent-line:#2f3f66;--ok:#4ade80;--warn:#fbbf24;--bad:#f87171}
/* standalone files only: */
@media (prefers-color-scheme:dark){html:not(.light){color-scheme:dark;--bg:#1c1c1f;--fg:#fafafa;--muted:#a1a1aa;--card:#26262b;--line:#3f3f46;--accent:#7aa5f8;--accent-soft:#1f2a44;--accent-line:#2f3f66;--ok:#4ade80;--warn:#fbbf24;--bad:#f87171}}
*{box-sizing:border-box}
body{margin:0;padding:20px;background:var(--bg);color:var(--fg);font:14px/1.6 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}
.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:12px 14px}
</style>
```

- **Type.** Body 14px / 1.6. `h1` 19–24px, weight 700, `letter-spacing:-0.01em`.
  Eyebrow and section labels: 11px, uppercase, `letter-spacing:.08em`, muted
  (accent for the eyebrow). Small print 12px. Ids, amounts and code in
  `ui-monospace,SFMono-Regular,Menlo,monospace` at 12px with
  `font-variant-numeric:tabular-nums`.
- **Space.** A 4/8/12/16/20/24px scale. Card padding 12–16px, 12px between
  cards, 18–20px between sections. Documents sit in a centred column of
  `max-width:840px` (1100px when a wide table is the point); body padding
  20–24px, 14px under 520px wide.
- **Surfaces.** `border-radius:14px` on cards, `12px` on tiles nested inside
  one, `999px` on chips, pills and badges. Borders are 1px in `--line`. Depth
  comes from background tints — at most `box-shadow:0 1px 2px rgba(0,0,0,.05)`.
  A coloured header band lives inside the rounded card (`overflow:hidden`).
- **Tints.** Mix, don't invent: `color-mix(in srgb, var(--accent) 12%, var(--bg))`
  for a highlighted panel, `--accent-soft` + `--accent-line` for chips.
- **Status colours** `--ok` / `--warn` / `--bad` as text, an 8–10px round pip,
  or a pill — never as a full panel background, never as a 4px side bar.
- **Drawn shapes** (SVG): `rx` on rects, `stroke-linecap:round`,
  `stroke-linejoin:round`. Never `shape-rendering="crispEdges"`.
- **Motion.** Documents usually need none; at most one subtle explanatory
  animation, off under `prefers-reduced-motion`. Live Project dashboards follow
  the dashboard motion guidance in `project-authoring`: short, cancellable ease-out
  transitions for changed data, with at most one subtle repeating pulse.
  The single-animation limit does not apply to those finite data transitions.
- **Interaction that survives the sandbox:** `<details>` for folding, sticky
  table headers, in-page `#anchors`. No forms that post, no fetches.

## 4. Composition

1. **Header.** An eyebrow for context ("Acme Kyoto · Summer internship"), the
   `h1` saying what this is, one muted line for source, date range and count.
   No hero art, no mascot, no banner.
2. **Legend** when colours carry meaning (who is who, what a pip means).
3. **Body.** Group related content; use a card when it needs a distinct surface,
   and spacing or a divider otherwise. The centerpiece is the shape that fits the
   content (§5) — not a wall of prose, not a generic step 1 → 2 → 3 row unless
   nothing else fits.
4. **Where it stands.** A closing tinted card with a hairline: status, totals,
   caveats, open items. This is the part people read twice.

A file can be long, but it should not be padded: a reader who opens it wants
the answer near the top and the evidence folded below it.

## 5. Shapes — choose by content

Ready snippets for each are in `references/patterns.md` (`skill_read`).

- **A conversation or email thread** → message cards, no avatars: sender name
  coloured per party, time on the right, body as paragraphs, quoted history
  and signatures folded into `<details>`. Group by day with a date divider;
  with exactly two parties, align them left and right.
- **Events in time** → a vertical rail with pips and date labels, a milestone
  variant in the accent tint.
- **Options side by side** → a table with row headers, ✓ / – pips, the
  recommended column highlighted with `--accent-soft`.
- **Numbers** → stat tiles: 11px uppercase label, 22px value, a delta pill. At
  most four across.
- **Records** → a data table: sticky header, numbers right-aligned in
  `tabular-nums`, zebra rows by tint, an explicit empty state.
- **The full text of documents or emails** → one card per document with a
  header grid (From / To / Date / Subject) and the body in `white-space:pre-wrap`,
  after cleaning: unwrap link-protection URLs to the real address, fold
  signatures and quoted blocks under `<details>`, decode entities, and put an
  index at the top. "Full text" means nothing was lost — not that nothing was
  designed.
- **How something works** → numbered cards along a rail with short labels. A
  real diagram — a flow with branches, a system map, a sequence, a schema — is
  the `archify` skill's job when you carry it.
- **Checklists and status** → rows of pip + label + a right-aligned state pill.

## 6. Slide decks

A presentation in HTML is not a long page cut into pieces. It is a deck: a
fixed 1920×1080 stage per slide, scaled to the window and never reflowed,
arrow keys to move, and print CSS that makes each slide one PDF page.

- **Choose a direction:** Editorial (expressive serif and warm paper), Signal
  (bold poster type and electric color), or Documentary (photography and quiet
  framing). Follow a named style or brand; otherwise choose by the brief.
- **Read `references/art-directions.md`** (`skill_read`) for the style choices
  and starter commands. `scripts/create_deck.py` creates a complete HTML file
  with embedded Latin fonts, images and four sample compositions. Japanese and
  Chinese use the locale-specific Noto pairing and portability guidance in the
  reference. Replace the sample
  content and extend the deck to suit the story. Each direction ships inside
  this skill and needs no other skill to work.
- **Read `references/slides.md`** (`skill_read`) for the fixed-stage contract,
  additional compositions, and the audit, render and PDF export commands.
- **Never hand over a deck you have not exported and looked at.** Check every
  slide for type, images, numbers, contrast and collisions. Audit completion and
  a clean overflow report are necessary, but do not replace looking at the PDF.

Decks keep their own palette regardless of the reader's dark mode. Their fonts,
photos, surface colors and slide rhythm come from the chosen direction, not the
rounded document-card rules above.

## 7. Ship checklist

Look at the file before you hand it over. The agent computer has Chromium, but
it is not on `PATH` and there is no `playwright` module, so `which chromium`
finds nothing. Use the packaged binary from the file's folder: wide and phone
widths, then dark.

```bash
cd users/<person>/workspace/<thread>   # wherever the file is
chrome=$(ls -d /ms-playwright/chromium-*/chrome-linux*/chrome | head -n 1)
shot(){ "$chrome" --headless --no-sandbox --disable-gpu --hide-scrollbars \
  --virtual-time-budget=1500 --window-size="$1",1200 $3 \
  --screenshot="$PWD/$2.png" "file://$PWD/report.html" 2>/dev/null; }
shot 1100 check-wide; shot 390 check-phone; shot 1100 check-dark --force-dark-mode
```

Open the PNGs with the file read tool and fix what you see (clipping, overlap,
contrast, a control out of place), then delete them so they don't sit next
to the deliverable. Only say a visual check was impossible if this command
fails, and quote its error.

- Surface chosen; the file is a complete document (doctype, `lang`, title,
  viewport).
- Chat visuals: only the visual (no title, header, sample badge, stat tiles,
  takeaway or closing card; those words go in the reply), transparent
  and unpadded, natural height with no inner scroll; checked at 390 and 760
  wide, light and dark (`shot 760 check-chat`).
- Every string from outside is escaped.
- Documents: both themes from tokens; the media-query twin in files, not cards.
- Decks: chosen art direction, offline assets, audited and visually checked PDF.
- Dashboards: inspect wide and narrow renders in both themes, with real data
  and a clearly labeled sample state; check empty data and the meaning of metrics.
- Project Pages use a single Project accent. Verify the A4 fit, including
  expanded controls and long labels. Keep the takeaway and source searchable.
- Compact documents: one accent, house neutrals, radii 14 / 12 / 999 and hairlines.
- Channel pages: editorial headline and lead, open sections, comfortable
  reading measure, phone/dark/print layouts (`references/channel-pages.md`).
- Analytical reports: labeled data, purposeful colors, readable small categories,
  checked at desktop and phone widths in both themes (`references/reports.md`).
- Reader's language; dates carry the year; names as the source spells them.
- No dumps: long material folded, the answer near the top.
- The reply states the outcome so the thread still reads without opening
  anything. Channel pages use the `html_link` button; other files name the path.
- No secrets, nothing the reader should not have.
