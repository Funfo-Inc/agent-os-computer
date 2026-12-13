---
name: agent-profile
description: "Author the HTML profile card an agent shows on its chat page — the visual 'what this agent can do' presentation. Use whenever you create or update an agent (pass the result as `profileHtml` on `agent_create` / `agent_update`), or when the user asks to add, redesign, or fix an agent's profile/mission card. Covers the hard constraints (self-contained, no network, 64 KB), the agent's own accent colour the page hands the card, why the card never draws the agent's avatar, how to art-direct the rest from the agent's JOB (centerpiece, motion — no two agents should look interchangeable), the shared soft foundations, and the required content (what it does, how it works, what it needs, example asks)."
compatibility: Needs an agent-admin tool that accepts `profileHtml` (`agent_create` / `agent_update`). Requires no other tools — the profile is authored inline.
metadata:
  version: "2.1.4"
  tags: "agent profile presentation html design mission card"
---

# Authoring an agent profile

Every agent's chat page shows a profile card — a small landing page explaining
what the agent does. You generate it as a self-contained HTML document and pass
it as `profileHtml` when you create or update the agent. Write it in the
operator's language, in Agent OS's voice, for the *user* (never mention internal
implementation details — say "Agent OS" or "this agent computer").

## Hard constraints (the page renders in a locked frame)

- **No network at all.** The document renders sandboxed with a
  no-network policy: external scripts, stylesheets, fonts, and image URLs all
  silently fail. Everything must be inline; images only as inline SVG or
  `data:` URIs.
- **≤ 64 KB** or the save is rejected.
- **Height budget: design for roughly 600–800px of content.** The frame
  auto-sizes to the document, but past ~900px the card scrolls. Prefer cutting
  content over scrolling — this is a poster, not a manual.
- **Dark mode:** the frame stamps `class="dark"` on `<html>` when the app is
  dark. Style both themes with CSS variables switched under `html.dark`.
- **The page around the frame already shows the agent.** Directly above your
  card the app renders the agent's real avatar, its name, its `@handle`, its
  model and its privacy badge. Everything in that list is furniture you must
  not redraw — see "Never draw the agent" below.

## Required content, not a required layout

Every profile must answer four things, in the operator's language:

1. **What this agent does** — a headline, a short tagline, one plain paragraph.
2. **How it works** — a visual centerpiece (see below), not a wall of text.
3. **What it needs from you** — connections, authorizations, API keys, inputs;
   or "nothing to set up" when true.
4. **Try asking** — 2–3 example asks as chips, phrased exactly as a user
   would type them. Chips MUST be click-to-copy (see "Try-asking chips" below)
   — a chip that does nothing when clicked reads as broken. If the agent sets
   up its own authorization in chat (see "Lead with a setup chip" below), the
   FIRST chip is that setup request.

How you PRESENT those is a design decision you make per agent. Do NOT reuse
one layout, one centerpiece, or one animation for every agent — two agents in
the same agent computer must never look interchangeable. (The accent colour is the
one thing you do not choose; see below. It already differs per agent.)

## Never draw the agent

The card renders in a frame directly under the agent's avatar — the mark the
app generates for it, which is the same one its teammates see in the sidebar,
in the fleet, and on the specialist card the member installed it from. So:

- **Do not draw an agent mark, portrait, mascot, logo or hero blob** — no
  inline-SVG "identity" glyph at the top of the card, filled or stroked. Any
  mark you invent is a *second, different* face for one agent, sitting a few
  pixels under the real one. Open the card with the headline and tagline.
- Icons **inside the work** are still fine and still wanted: the glyphs in a
  diorama, a status pip, the copy glyph on a chip, an arrow between two panels.
  The rule is about a mark that stands for the AGENT, not about illustration.
- The agent's name, `@handle`, model and privacy badge are drawn by the page
  too. The headline may say what the agent *does* ("Screenshots, filed for
  good"); it should not just restate the name and repeat the handle under it.

## The agent's colour is handed to you

The app paints every agent one colour — the hue of its generated mark, or, for
an agent installed from a specialist template, that template's pinned brand
colour. The card is given the same colour as CSS custom properties, already
switched for light and dark, so the card and the avatar above it agree:

| Variable | Use it for |
| --- | --- |
| `--agent-accent` | accent ink: headings, links, the arrow, an emphasised number |
| `--agent-accent-soft` | tinted fills: chips, a highlighted panel, a tag |
| `--agent-accent-line` | hairline borders on anything accented |
| `--agent-hue` | the bare hue number, to mix your own shade (`hsl(var(--agent-hue) 40% 90%)`) |

Build the card's accent on these instead of picking a colour — a card whose
palette disagrees with the mark above it reads as belonging to another agent.
They are defined on `:root` and redefined under `html.dark`, so one reference
covers both themes. You may override them for a specific element when the job
demands a literal colour (a REC dot must be red, a ledger's negative must be
red), and the neutrals — ink, muted text, page and panel backgrounds — are
yours to choose as before.

## Art-direct from the agent's job

With the accent settled, the card is still art-directed per agent — the
centerpiece and the motion are what keep two agents from looking alike:

- **Supporting colour.** Everything that is not the accent: the paper of a
  receipt, the grey of an unread screenshot, the black of a terminal, the
  green of a passing check. Choose these from the job's own world and let them
  sit with the accent rather than fight it. The Agent OS brand yellow belongs to
  the agent computer 管理者's own card — never make it another agent's palette.
- **Centerpiece.** Build a small *diorama of the job* as the visual anchor —
  a believable mock of the artifact the agent works on, with realistic sample
  content. Proven shapes: a paper receipt getting a stamp (filing/accounting),
  a mini spreadsheet with a formula bar and a selected SUM cell, a chat thread
  with a typing bubble, a customer review card with a drafted reply awaiting
  approval, a fixed-width bank record with field captions, a comparison table
  with checkmarks ticking in, a browser window whose chrome can even frame the
  whole card. A generic "step 1 → step 2 → step 3" row is the fallback when no
  artifact fits — not the default.
- **Motion.** At most ONE signature animation, tied to the job: a stamp
  landing, stars filling one by one, a scan light sweeping across fields, a
  caret blinking, typing dots. CSS keyframes only, subtle and loopable, with
  smooth easing (`ease-in-out`, `linear`); `steps(1)` is fine for a state
  flip (a stamp landing, a check turning green), not for movement. Honor `prefers-reduced-motion`
  by disabling it.

## Shared soft foundations (the family resemblance)

Cards look *related* through construction, not through one layout. The
family language is the product's own: **rounded surfaces, hairline borders,
tinted fills — no chunky borders, no hard offset shadows, no pixel art.**
(The same language, written out for every other HTML you produce — chat
blocks, workspace files, Project reports — is the `html-design` skill; the
profile card is the one surface where the accent is handed to you.)

- **Surfaces:** `border-radius:14px` on cards and panels, `12px` on nested
  tiles, `999px` on chips and badges. Borders are 1px hairlines in a `--line`
  variable derived from the palette (a tinted neutral, light + dark). Depth
  comes from background tints, not shadows — at most
  `box-shadow:0 1px 2px rgba(0,0,0,.05)`.
- **Structure:** status pips are small circles (`border-radius:50%`), not
  squares; labels/badges are pills; a panel with a colored header band keeps
  the band inside the rounded card (`overflow:hidden` on the panel).
- **Drawn shapes:** smooth and rounded — `rx` on rects,
  `stroke-linecap:round` / `stroke-linejoin:round` on strokes. NEVER
  `shape-rendering="crispEdges"` or 1×1 pixel `<rect>` grids; that is the
  retired look. (A hero mark for the agent itself is not one of these shapes —
  see "Never draw the agent".)

A minimal skeleton to adapt (restyle the variables and layout per agent —
do not ship it as-is):

```html
<style>
  /* Neutrals are yours; the accent trio is the agent's own, already switched
     for both themes — so no accent appears in the html.dark line below. */
  :root{--ink:#1c1c1e;--muted:#6b7280;--bg:#fff;--card:#f6f6f8;--line:#e4e4e7}
  html.dark{--ink:#fafafa;--muted:#a1a1aa;--bg:#1c1c1f;--card:#26262b;--line:#3f3f46}
  body{margin:0;padding:18px;background:var(--bg);color:var(--ink);font-family:ui-sans-serif,system-ui,sans-serif;font-size:14px;line-height:1.6}
  .box{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:11px 13px}
  h1{font-size:19px;font-weight:700;margin:0}
  h2{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);margin:18px 0 8px}
  .ask{background:var(--agent-accent-soft);color:var(--agent-accent);border:1px solid var(--agent-accent-line);border-radius:999px;padding:5px 12px;font-size:12px;font-weight:600}
</style>
```

## Try-asking chips: click-to-copy is required

The profile renders in a sandboxed frame that cannot reach the app's composer,
so the chip affordance is **copy**: clicking (or pressing Enter/Space on) a
chip copies its text so the user can paste it into the chat box. Ship every
"Try asking" section with this exact behavior — style the `.ask` chip in the
card's own palette, but keep the markup shape and the script:

```html
<span class="ask" role="button" tabindex="0"><span class="ask-text">今月の経費精算を見せて</span><svg class="ask-copy" viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M5 1h9v9h-3V4H5V1Z"/><path fill="currentColor" d="M2 4h9v10H2V4Zm2 2v6h5V6H4Z"/></svg></span>
```

```html
<style>
.ask{cursor:pointer;user-select:none}
.ask .ask-copy{width:.8em;height:.8em;margin-left:.45em;vertical-align:-.05em;opacity:.45}
.ask:hover .ask-copy{opacity:.9}
.ask.copied .ask-copy{display:none}
.ask:active{transform:translate(1px,1px)}
.ask.copied::after{content:" ✓";font-weight:800}
</style>
<script>(function(){function fallback(text){var ta=document.createElement("textarea");ta.value=text;ta.style.position="fixed";ta.style.opacity="0";document.body.appendChild(ta);ta.select();try{document.execCommand("copy")}catch(e){}ta.remove()}function copyChip(el){var tEl=el.querySelector(".ask-text");var text=((tEl?tEl.textContent:el.textContent)||"").trim();if(!text)return;var done=function(){el.classList.add("copied");setTimeout(function(){el.classList.remove("copied")},1200)};if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(text).then(done,function(){fallback(text);done()})}else{fallback(text);done()}}document.addEventListener("click",function(e){var el=e.target&&e.target.closest?e.target.closest(".ask"):null;if(el)copyChip(el)});document.addEventListener("keydown",function(e){if(e.key!=="Enter"&&e.key!==" ")return;var el=e.target&&e.target.closest?e.target.closest(".ask"):null;if(el){e.preventDefault();copyChip(el)}})})()</script>
```

Why this shape: the ask text lives in `.ask-text` so the copy never picks up
glyph artifacts; the trailing copy glyph advertises the affordance and
inherits `currentColor` so it matches any palette; the frame's opaque origin
often rejects `navigator.clipboard`, hence the hidden-textarea
`execCommand("copy")` fallback; feedback is a language-neutral "✓" so no
per-locale strings are needed. Do not disable text selection anywhere else on
the card — prose must stay copiable.

## Lead with a setup chip when authorization runs in chat

Some agents complete their own authorization in conversation — the telltale
is auth-flow tools like `lark_auth_setup` / `lark_auth_confirm` on the agent.
For those, a fresh user's very first click should START that flow, so the
"Try asking" chips must LEAD with a setup request.

Lark is bot-first: the agent works as its own bot, and a working bot is the
whole setup. Match the chip to where setup actually stands
(`lark_auth_setup` with no arguments reports it):

- No Lark app yet: one chip that connects the bot.

  ```
  Lark をセットアップして
  ```

- The bot is ready: no setup chip — lead with a real task.

A personal-sign-in chip belongs only on an agent whose job is acting as one
person in their own Lark (reading their mail or calendar), and it must say
so — everyone who can chat with the agent would act as whoever signs in.
Name the areas from the agent's `lark-*` skills (`lark-mail` ⇒ `mail`,
`lark-calendar` ⇒ `calendar`) so one scan covers them:

  ```
  私の Lark アカウントでサインインして、mail と calendar の権限を 1 回の QR でまとめて申請して
  ```

When you regenerate the profile after the connection is already live, drop
the setup chip and lead with a real task ask instead — a setup chip on a
connected agent reads as stale. Authorizations that happen on the agent's
page cards (Google, freee, POS connections) need no chip: mention them under
"What it needs from you" and let the connection checklist do the work.

## Discipline

- Regenerate the profile whenever you change what the agent does — a stale
  profile is worse than none. Localize: the profile follows the operator's
  language like the rest of the agent's copy.
- Keep prose short; let the centerpiece carry the story. Sample content in the
  diorama must be plausible (real-looking amounts, dates, names) but never
  real user data.
- Before saving, compare against the other agents' cards you know about: if
  your new card would look like a re-skin of an existing one, change the
  centerpiece or the supporting colour, not just the words — the accent is the
  agent's own and is not yours to vary for contrast.
- Never include user data, secrets, or agent computer internals in a profile — it
  renders for every member who can open the agent.
