# The deck kit — compositions for a deck built from scratch

`scripts/deck_kit.py` builds a designed 16:9 deck on the default template,
widened to 16:9. For a new deck, first read `references/art-directions.md` and use its
`DesignDeck` subclass. With a person’s template, fill its layouts instead.
The API below is shared; the palette-only `Deck` is a neutral legacy option.

```python
import sys; sys.path.insert(0, "skills/pptx/scripts")
from design_deck import DesignDeck

deck = DesignDeck(style="editorial", lang="en")   # lang "ja" / "zh" sets the East Asian font
```

Every method adds one slide and returns it; each takes `notes=` for speaker
notes. Titles go into the layout's title placeholder, so the outline view and
screen readers see them.

## Compositions — pick by what the slide has to show

| Method | Shows | Content it takes |
| --- | --- | --- |
| `cover(title, subtitle, kicker)` | the opening in the chosen direction | title ≤ 2 lines; subtitle = audience · date |
| `section(title, number)` | a chapter break | `number` as `1` → "01" |
| `statement(text, note)` | one sentence that the slide exists to say | ≤ 20 words; `note` = source or caveat |
| `stats(title, items)` | 2–4 headline numbers | `(value, label)` or `(value, label, detail)`; value ≤ 6 characters |
| `steps(title, items)` | a process or a timeline, 3–5 stages on a rail | `(label, detail)`, detail ≤ 6 words |
| `chart(title, categories, series, kind, takeaway)` | a trend or comparison as a native, editable chart | `kind` = `bar` / `hbar` / `line`; the last series carries the accent, so put the current period last; `takeaway` = the sentence the chart proves |
| `compare(title, left, right, highlight)` | two options side by side | `(heading, [points])` each; the highlighted side is the recommendation |
| `table(title, header, rows)` | records people will read across | ≤ 7 rows, ≤ 5 columns; numeric columns right-align automatically |
| `split(title, points, image)` | text beside a picture | `image` = a path: a screenshot, a photo, a chart exported as PNG |
| `quote(text, source)` | a voice — a customer, a manager | ≤ 25 words |
| `bullets(title, points)` | plain points, when nothing above fits | 3–5 short lines |
| `closing(title, points)` | decisions, next steps, the ask | ≤ 4 points |

A ten-slide deck usually reads well as: cover → a statement or stats slide with
the answer → two or three evidence slides (chart, table, compare, steps) → a
section break if the deck has parts → closing with the decisions.

## Legacy neutral palettes

The three named art directions have their own palettes and type systems; see
`references/art-directions.md`. These older options belong to the base `Deck`.

Each palette is one dark colour for the frame slides, a white content
background, a pale surface for cards, ink and muted text, one accent, and a
second series colour used only in charts.

| Name | Character | Accent |
| --- | --- | --- |
| `graphite` | neutral, works for any topic | coral `E4572E` |
| `harbor` | calm, operations and finance | teal `1F9E89` |
| `midnight` | product and technology | violet `6C5CE7` |
| `forest` | sustainability, agriculture, hospitality | gold `C9A227` |
| `plum` | people, culture, consumer | terracotta `E07A5F` |

A brand colour replaces the accent: `dataclasses.replace(PALETTES["graphite"],
accent="0A7CFF")`. Check the accent against white text (the step numbers sit
on it) and against the dark colour (the cover kicker).

## A slide the kit does not have

Compose it from the same pieces, so it stays on the grid and in the palette:

```python
from pptx.util import Inches
from deck_kit import M, W, H, TOP

slide = deck.slide("Three regions, three different problems")
for (x, w), (region, issue) in zip(deck.columns(3), [("Kanto", "Staffing"), ("Kansai", "Returns"), ("Kyushu", "Freight")]):
    deck.card(slide, x, TOP, w, Inches(2.2))
    deck.text(slide, x + Inches(0.4), TOP + Inches(0.4), w - Inches(0.8), Inches(1.4),
              [(region, 22, deck.p.ink, True), (issue, 18, deck.p.muted, False)], 18)
```

- `deck.slide(title, dark=False)` — a blank slide with its title placed.
- `deck.columns(n)` — `(x, width)` for n equal columns between the margins.
- `deck.card(slide, x, y, w, h, fill=None)` — a flat panel (square in `DesignDeck`).
- `deck.text(slide, x, y, w, h, content, size, color, bold, align, anchor)` —
  a padding-free text box; `content` is a string or a list of paragraphs, each a
  string or `(text, size, colour, bold)`.
- `deck.flat(shape)` — strip the outline and theme shadow from any autoshape.
- `deck.prs` — the underlying `Presentation` for anything in the recipes.
- Constants: `W`, `H` (slide size), `M` (edge margin), `GAP` (gutter), `TOP`
  (where a content slide's body starts).

## What the kit does not check

It places text in fixed boxes; it does not measure it. A long title, a seven-
character number in a four-card row, or a paragraph in a step will overflow.
`check_layout.py` catches boxes off the slide, not text spilling out of its own
box — only the rendered slide images show that. Shorten the text, or split the
slide.
