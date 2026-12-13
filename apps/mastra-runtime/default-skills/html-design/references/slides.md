# Slide decks in HTML

A deck is one self-contained `.html` file: every slide drawn on a fixed
1920×1080 stage that scales to the window, arrow keys to move, and print CSS
that turns each slide into one 1920×1080 PDF page with real, selectable text.

## HTML deck or .pptx?

- **HTML deck** — to look at in the chat, present from a browser, share as a
  file, or print to PDF; or when they ask for HTML. It looks
  the best and needs nothing installed. To change it they ask you.
- **`.pptx`** (the `pptx` skill) — when they will edit it themselves in
  PowerPoint, Keynote or Google Slides, gave you a template, or named PowerPoint.
  A request for "slides" that names no format is a `.pptx` — when you carry the
  `pptx` skill; without it, make the HTML deck and say a `.pptx` needs an agent
  that has it.

## Start with an art direction

Read `references/art-directions.md` and generate an **Editorial**, **Signal**,
or **Documentary** starter with `scripts/create_deck.py`. It embeds the fonts,
photo and player in one file. Replace all sample content, then extend the story.
The older `assets/deck.html` remains a markup reference for extra compositions;
its neutral styling is not the default for new decks.

## The contract — don't break it

- **One fixed stage.** Slides are authored at 1920×1080 and scaled as a whole
  (`transform: scale`), letterboxed on any screen. Never make a slide responsive
  or let it reflow — a slide that reflows on a phone is a different slide.
- **Switch slides with `.active`** (visibility and opacity). Never with
  `display:none`: hidden slides must keep their layout for printing and for the
  overflow audit.
- **Print is the PDF.** `@page{size:1920px 1080px;margin:0}` plus the print block
  shows every slide, one per page, with animations off and backgrounds kept.
- **Self-contained.** Inline CSS, inline JS, inline SVG; images as `data:`
  URIs. No CDN, no web fonts, no chart library.
- **Keys:** → / Space / Page Down next, ← / Page Up back, Home / End, **N**
  toggles the speaker notes (`<aside class="notes">` in a slide), **F** full
  screen. A click on the right two-thirds advances, the left third goes back.
  `#5` in the address opens slide 5.

## Additional composition markup

The direction starters provide cover, results, data and decisions. The classes
below describe the older `assets/deck.html`; adapt these structures to the
chosen direction, rather than importing its neutral card styling.

| Class on `<section class="slide …">` | Shows | Content |
| --- | --- | --- |
| `dark cover` | the opening | `.eyebrow`, `h1` ≤ 2 lines, `.sub` audience · date |
| `dark section` | a chapter break | `.num` "01", `h2` |
| `statement` | the one sentence the slide exists for | `p.big` ≤ 20 words, `.note` source or caveat |
| `stats` | 2–4 headline numbers | `.grid` (`--cols`) of `.card.stat`: `.value` with the unit in `<small>`, `.label`, `.detail` |
| `steps` | a process or timeline, 3–5 stages | `ol` (`--cols`) of `li` → `strong` + `span` |
| `chart` | a trend or comparison | inline `svg` with `.bar` / `.bar.now` / `.grid-line`, plus a `.card.takeaway` whose `.lead` is the finding |
| `compare` | two options | two `.card`s in `.grid`; `.card.pick` is the recommendation |
| `table` | records read across | `table`; numeric cells `class="num"` (right-aligned, tabular) |
| `split` | text beside a picture | `.text` with `ul.points` + `figure` with an `img` or `svg` |
| `quote` | a voice | `blockquote` + `cite` |
| `dark closing` | decisions, next steps | `h2` + `ul` |

Content slides put the headline in `<header><h2>` and the rest in `.body`,
which centres it in the space below. `.folio` adds the deck name and the slide
number (a CSS counter, so it survives reordering).

## Designing the deck

- **Outline first**: one line per slide — the sentence it proves and the
  composition that shows it. The headlines alone should tell the story.
- **Headlines state the finding** ("Kyushu grew fastest"), not the topic
  ("Regional results").
- **One idea per slide; something to look at on each** — a number, a chart, a
  table, a picture, a diagram. Bulleted text is the exception and stays to three
  to five short lines.
- **Vary the compositions.** Use the chosen direction’s rhythm of title,
  evidence, photographic and saturated-color slides.
- **Type** (px on the 1920 stage): titles roughly 64–108, body 32–40, captions
  24. A short display headline or isolated number can be larger. Follow the
  chosen direction; if the content doesn't fit, rewrite or split it.
- **Palette.** Keep the chosen direction's colors consistent across its CSS
  rules and charts. When adapting a brand, check text contrast on every surface.
  The older neutral template uses `:root` tokens such as `--accent` and `--dark`;
  the direction starters use their named classes. A deck keeps a fixed palette
  regardless of the reader's light or dark mode.
- **Charts are drawn from the real numbers**: compute the SVG geometry in the
  script that writes the deck, label the axes, put the current period in the
  accent and give comparison series distinct quieter colors. Never eyeball bar heights.
- **Japanese and Chinese.** Preserve the locale-specific Noto CJK fallbacks:
  an unnamed Japanese fallback can resolve to a Chinese font on this computer.
  `lang="ja"` / `lang="zh-CN"` on `<html>` picks the right stack.
- **Avoid**: a coloured underline under every headline, decorative bars along
  slide or card edges, decorative gradients, emoji as icons, arbitrary
  background colors, centred paragraphs, walls of bullets, text
  touching the stage edge.

## Check, look, export

On the agent computer, with the deck at `deck.html` in the current directory:

```bash
chrome=$(ls -d /ms-playwright/chromium-*/chrome-linux*/chrome | head -n 1)
flags="--headless --no-sandbox --disable-gpu --virtual-time-budget=3000"
"$chrome" $flags --dump-dom "file://$PWD/deck.html" 2>/dev/null | grep -o '<html[^>]*>'
"$chrome" $flags --no-pdf-header-footer --print-to-pdf="$PWD/deck.pdf" "file://$PWD/deck.html" 2>/dev/null
pdftoppm -png -r 40 deck.pdf deck-page
```

1. **The audit** — the first command prints the `<html>` tag. `data-overflow=""`
   means every slide fits; the direction starter also requires
   `data-audit="complete"` and `data-media-errors="0"`. Otherwise it lists slides whose content runs past
   the stage or is clipped. Shorten or split them, then run it again.
2. **Look at every page image** (`deck-page-01.png`, …), as the audience will:
   text cut off or colliding, uneven gaps, contrast, a slide with nothing to look
   at, a composition repeated too often, numbers that differ from the source.
   Fix, re-export, look again; stop when it is clean.
3. **The PDF** (`deck.pdf`, 1920×1080 pages, vector text) is the file to send or
   print. Hand it over with the HTML when they want either.

`--no-sandbox` is required here (Chromium's own sandbox cannot start as this
user), and the D-Bus errors Chromium prints are noise — hence `2>/dev/null`.
Pass `execute_command` a timeout of at least 60 seconds.

## Where the deck goes

A deck is a file of its own, outside any Project:

- **Write it into the workspace** and name its path in the reply, with the PDF
  beside it. The viewer runs the deck; "open in a browser tab" gives a
  full-screen presentation.
- **Into a Project only when they ask.** Then save it as an asset and embed it
  in a Page with an `html:` link (mechanics in `project-authoring`); a `height`
  near 480 shows a 16:9 frame in the page column. A Page's own PDF export prints
  only the frame that shows, so add the deck's PDF to the Project as well.
