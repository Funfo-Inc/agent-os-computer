---
name: pptx
description: "Create, edit and export PowerPoint decks (.pptx), including pitches, proposals, reviews, training and presentations made from notes. Follow supplied templates or choose Editorial, Signal or Documentary for a new deck. Use for slides or presentation requests without another named format when this skill is available. Use html-design for browser/HTML decks and doc-to-markdown for reading a deck only as text."
compatibility: Requires Python 3 with python-pptx, plus LibreOffice (soffice on PATH) for PDF export and legacy .ppt conversion.
metadata:
  version: "1.2.2"
  tags: "pptx powerpoint slides deck presentation"
---

# Slide deck creation, editing, and export

You are working inside an Agent OS agent computer. You have access to:

- **Filesystem tools** (`read_file`, `write_file`, `edit_file`, `ls`, `glob`, `grep`) for reading and writing files in the workspace
- **`execute_command`** (sandbox) for running Python scripts and shell commands
- **`skill_read`** for loading reference material from this skill on demand

## Prerequisites

Your sandbox has:

- **Python 3** with `python-pptx` (`import pptx`)
- **LibreOffice** (`soffice` on PATH) — for PDF export and legacy `.ppt` → `.pptx`
- **`anydoc`** — for reading any deck as Markdown (see "Reading" below)

Run Python as `python3`. There is no `python` on PATH and no system `pip`/`apt`;
everything this skill needs is preinstalled. If a different library is genuinely
missing, install it into a virtualenv (`python3 -m venv .venv &&
.venv/bin/pip install <pkg>`) rather than guessing a workaround.

# Reading before you write

For a fast, complete text view of an existing deck — including speaker notes —
use `anydoc`:

```bash
anydoc deck.pptx
```

Use `python-pptx` for reading only when you need geometry the Markdown drops:
which layout each slide uses, placeholder indices, or shape positions.

```python
from pptx import Presentation

prs = Presentation("deck.pptx")
for i, slide in enumerate(prs.slides, 1):
    print(f"--- slide {i} (layout: {slide.slide_layout.name})")
    for shape in slide.shapes:
        if shape.has_text_frame:
            print(shape.shape_type, shape.name, "|", shape.text_frame.text[:80])
```

Legacy binary `.ppt` cannot be opened by `python-pptx`. Convert first:

```bash
soffice --headless --convert-to pptx --outdir . old.ppt
```

# Two ways to start a deck

## From the person's template — their layouts, their placeholders

When you are handed a company template (`.pptx` or `.potx`) or a deck to extend,
map it first:

```bash
python3 skills/pptx/scripts/inventory.py template.potx
```

It prints every layout with its placeholders (`idx`, type, name, position in
inches), each layout's `body_top`, and the sample slides the template ships with.
Then:

- **Open a `.potx` with `open_template`** (`references/python-pptx-recipes.md`) —
  python-pptx refuses a template file as it is.
- **Delete the sample slides first**, with `delete_slide` from the recipes, then
  add yours from the template's layouts.
- **Fill placeholders by `idx`**, and remove any you leave empty.
- **Free shapes, tables and charts start at `body_top`**, not under the title
  box: templates often reserve a gap there (a rule line, a logo band).
- **Colours follow the theme** (`MSO_THEME_COLOR.ACCENT_1`), fonts come from the
  layouts, and nothing below about palettes applies — their brand wins.

Every `.pptx` carries a slide master with layouts; a slide added from a layout
gets placeholders that already have the deck's fonts, sizes, positions and theme
colours. That is what keeps a deck editable by the next person.

```python
from pptx import Presentation
from pptx.util import Inches, Pt

prs = Presentation()
prs.slide_width, prs.slide_height = Inches(13.333), Inches(7.5)   # 16:9

title_slide = prs.slides.add_slide(prs.slide_layouts[0])
title_slide.shapes.title.text = "FY26 Operations Review"
title_slide.placeholders[1].text = "Prepared for the leadership team"

body = prs.slides.add_slide(prs.slide_layouts[1])       # Title and Content
body.shapes.title.text = "Where we are"
tf = body.placeholders[1].text_frame
tf.text = "Throughput up 18% QoQ"
for line in ["Backlog cleared in three regions", "Two hires still open"]:
    p = tf.add_paragraph()
    p.text = line
    p.level = 1

prs.save("fy26-review.pptx")
```

The default template's layout indices are `0` Title, `1` Title and Content,
`3` Two Content, `5` Title Only, `6` Blank. **Do not assume these hold for a
user's template** — print `slide_layouts` names first and pick by name.

When editing an existing deck, reuse ITS layouts and match its conventions
exactly: fonts, colours, title casing, bullet depth. The deck's own template
always wins over anything here.

Only fall back to `add_textbox` when no layout fits — a slide built from bare
text boxes ignores the theme and breaks the moment someone changes the master.

## From scratch — choose an art direction

Read `references/art-directions.md` (`skill_read`) and use `DesignDeck` from
`scripts/design_deck.py`. It offers **Editorial**, **Signal**, and
**Documentary**, each with distinct typography, composition and pacing.
Choose by the brief or follow the person's named style. Their template always
wins. Editorial is a useful general default; Signal suits energetic pitches;
Documentary suits stories supported by relevant photography.

Register the bundled fonts once with `python3 skills/pptx/scripts/font_setup.py`,
then build the deck. The reference contains a complete example, image guidance,
and the editable-PowerPoint font handoff. Every direction is self-contained in
this skill; `html-design` is not required.

`references/design.md` lists the shared composition API and low-level building
blocks. The older `Deck(PALETTES[...])` helper remains available for neutral
layouts, but is not the default visual direction. Without either kit, use
`new_deck_16x9` from the recipes: a bare widened `Presentation()` leaves its
4:3 placeholders in the left three quarters of a 16:9 slide.

# Design

Decide the deck before you code it. Write the outline first — one line per
slide: the sentence it proves, and the composition that shows it. A deck whose
outline reads as a story is most of the way there.

- **Headlines say the finding.** "Costs fell 18% after the switch", not "Costs".
  Someone who reads only the titles should get the argument.
- **One idea per slide.** Prefer more slides over a crowded one. Detail goes in
  the speaker notes (`slide.notes_slide.notes_text_frame.text = "…"`).
- **Every content slide has something to look at** — a number, a chart, a
  table, an image, a diagram of shapes. Title-plus-bullets is the fallback, not
  the default; at most a few short bullets when it is used.
- **Vary the compositions.** Never the same layout three slides running; a
  numbers slide, a process, a comparison and a chart read as a story, ten bullet
  slides read as a document.
- **One palette, used unevenly.** Follow the direction's balance of paper,
  saturated color and dark surfaces. Reserve emphasis for the finding, the
  recommended option or the current period. A cover can be light, photographic
  or saturated; the story determines its rhythm. With the person's brand or
  template, use theirs.
- **Type scale** (16:9): cover 60–100 pt (Signal may be larger), slide titles 32–48 pt,
  body 16–22 pt, captions 11–12 pt. Isolated numbers can be 100–180 pt. Follow
  the direction’s display/body pairing; shorten or split before shrinking.
- **Space and alignment.** At least 0.5 in from every edge, the same gutter
  between every pair of cards or columns, titles and body sharing one left edge.
  Body text is left-aligned; centre only a short statement or a cover.
- **Contrast** of at least 4.5:1 for text, including text on the accent colour.
- **Avoid what makes a deck look generated:** a short coloured rule under every
  title; decorative bars along slide or card edges; unmotivated background colors; emoji or clip art as icons;
  walls of bullets; centred paragraphs; drop shadows on everything; text running
  to the edge.
- **Fonts this computer can render.** Use the bundled fonts and setup in
  `references/art-directions.md`. A PPTX references them; it does not embed
  them. Deliver the checked PDF and, when needed, the font bundle. Existing
  company templates keep their approved fonts. For Japanese/Chinese, set
  `lang="ja"`, `lang="zh-CN"` or `lang="zh-TW"` for the direction's Noto
  CJK pairing, and include CJK fonts in the font bundle when needed.
- **16:9** (`13.333 × 7.5 in`) unless the user asks otherwise.
- Name the file in the user's language — see the workspace filename rule.

Tables, charts, images, autofit, theme colours, speaker notes, and slide
reordering/deletion recipes are in `references/python-pptx-recipes.md`. Load it
with `skill_read` when you need one.

# Verify before you deliver

**Render the deck and look at every slide. Every time.** python-pptx will
happily write a file whose text overflows the slide, whose placeholder is empty,
or that PowerPoint cannot open — and none of that is visible from the Python side.

1. **Check the geometry and text:**
   ```bash
   python3 skills/pptx/scripts/check_layout.py fy26-review.pptx
   ```
   It reports shapes past the slide edge, text crowding an edge, text boxes that
   overlap, empty placeholders, leftover template or draft text (`lorem`, `TODO`,
   `〇〇`, "Click to add"), and tiny fonts. Fix each one, or be sure it is
   deliberate.
2. **Render to PDF** — LibreOffice refuses to render a malformed deck, and the
   PDF is what shows overflow and clipping:
   ```bash
   python3 skills/pptx/scripts/to_pdf.py fy26-review.pptx
   ```
   LibreOffice cold-starts on the first call, so pass `execute_command` an
   explicit timeout of at least 120 seconds. The script prints JSON; `status`
   must be `success`.
3. **Look at it** — the whole deck, then each slide:
   ```bash
   pdftoppm -png -r 80 fy26-review.pdf slide
   python3 skills/pptx/scripts/contact_sheet.py slide-*.png -o sheet.png
   ```
   The sheet shows the deck's rhythm in one image: a layout repeated too often,
   a slide off-palette, an empty one. Then read every `slide-*.png` at full size.
   Look as the audience will, not as the author who knows what the code meant to
   draw:
   - text cut off, spilling out of its box, or colliding with another element —
     check this first;
   - uneven gaps, misaligned edges, content crowding the margins;
   - text hard to read against its background;
   - a slide with nothing to look at, or more than one idea;
   - numbers and names that differ from the source.
4. **Fix and re-render.** A first render usually has a few real problems; fix
   them, render again, look again, and stop when it is clean.
5. If the user asked for a PDF, the export from step 2 IS the deliverable.

Never hand back a deck you have not rendered and looked at.

# Working style

- One script that builds the whole deck beats many small commands: it is
  quicker, and a half-built file is never left behind.
- Keep the script free of prints and comments nobody asked for.
