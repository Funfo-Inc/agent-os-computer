# Three art directions for HTML decks

Use the person's brand or named direction first. Otherwise choose by content
and audience without requiring a preference question. Editorial is a useful
general business default. Each direction changes type, composition, image use
and pacing, not just the accent color.

| Direction | Use for | Design |
| --- | --- | --- |
| **Editorial** | Strategy, proposals, research, thoughtful reviews | Instrument Serif headings/numbers, Manrope body; warm paper `F2EEE6`, rust `A4422B`, deep green `283C33`. Pair a cropped photograph with expressive type. Alternate paper evidence and saturated result/decision slides. |
| **Signal** | Pitches, launches, campaigns, energetic updates | Barlow Condensed Bold display, Manrope body; lime `E8FF79`, cobalt `244CE5`, near-black `151714`. Large poster headlines, strong numerical statements, quieter evidence slides. |
| **Documentary** | Case studies, field reports, operations, customer stories | Manrope and relevant photography; ink `101E26`, mist `E7EEEB`, pale teal `A9D9D3`. Full-bleed cover photo, one dominant result, light evidence, image beside decisions. |

Keep one direction through the story. A requested blend can borrow a
composition, but avoid changing font systems and palettes on every slide.

## Generate a complete offline starter

```bash
python3 skills/html-design/scripts/create_deck.py editorial review.html --image photo.jpg
python3 skills/html-design/scripts/create_deck.py signal pitch.html
python3 skills/html-design/scripts/create_deck.py documentary story.html --image photo.jpg \
  --image-credit "Photographer / source URL / license"
```

This produces one self-contained HTML file with four **sample** slides:
cover, results, a chart, and decisions. Fonts and supplied photos are embedded
as `data:` URIs; no network, font installation or sibling files are needed.
This font-installation guarantee covers the bundled Latin fonts. CJK fonts
come from the platform; see the language and portability guidance below.
Keep the font-license comments. `--lang ja`, `--lang zh-CN`, or `--lang zh-TW`
sets the glyph variant and typography; it does not translate the English sample.

Replace every sample claim, number and image with the person's material,
change `<title>` and the speaker notes, and remove the sample label before
delivery. These four slides demonstrate a direction; they do not prescribe a
deck's length or outline. The generator never invents evidence for the brief.

- **Editorial:** the image is optional; without it, the opening is type-led.
- **Signal:** photography is optional. The oversized year in the sample is
  editable text; change or remove it according to the subject.
- **Documentary:** `--image` is required. Choose the subject first, then the
  crop and text placement. It accepts local JPEG, PNG and WebP. Add a different
  relevant image for the closing when the same photograph would feel repetitive.
- **Typography:** keep the embedded fonts. Instrument Serif supports regular
  and italic; Barlow Condensed is bold; Manrope supports regular and bold.
  Use the following CJK pairing for Japanese and Chinese.

### Japanese and Chinese typography

| Direction | CJK headings | CJK body |
| --- | --- | --- |
| Editorial | Noto Serif CJK, regular (Mincho / Song style) | Noto Sans CJK, regular |
| Signal | Noto Sans CJK, bold | Noto Sans CJK, regular |
| Documentary | Noto Sans CJK, regular | Noto Sans CJK, regular |

`lang="ja"` uses **JP**, `zh-CN` / `zh-Hans` uses **SC**, and `zh-TW` /
`zh-Hant` uses **TC** variants. The agent computer has these families installed.
Keep the Latin display faces for English text and numbers. CJK headings use
normal tracking and no artificial italics. Signal's CJK cover uses a smaller
scale and omits the oversized year so full-width glyphs have enough room.
Rewrite line breaks for the language; don't compress glyphs to fit. Check
punctuation at line boundaries and render the actual translated content.

**CJK portability:** the generator embeds the Latin fonts only. A different
computer needs the matching Noto CJK fonts installed; otherwise it can substitute
fonts. Deliver the checked PDF for consistent appearance. If the HTML must
preserve CJK typography without any font installation, embed licensed CJK
webfonts covering its final text and recheck after every text edit. The starter
does not automate this CJK font embedding; don't promise it is font-independent.

## Extending the deck

Read `references/slides.md` for the fixed-stage, navigation, notes, PDF and
audit contract. The generated slides use the direction name plus a composition
on each `<article class="slide editorial cover">`:

| Composition | Editable content |
| --- | --- |
| `cover` | `.top` context, `h1`, `.bottom` subtitle; Editorial `.cover-photo`, Documentary `.photo`, optional Signal `.year` |
| `results` | `h2` and a dominant metric plus supporting metrics (Editorial/Documentary), or an equal metric row (Signal) |
| `data` | `h2`, a computed SVG chart, `.annotation` or `.growth` for the finding |
| `decisions` | `h2`, `.decision-list` containing number + heading + detail; Documentary can include `.photo` |

Duplicate or compose slides using the chosen direction's type and spacing.
For a section break, use a short display title on a saturated surface; for a
quote, give the quote the display role and keep its attribution small; for
dense evidence, use a semantic table on a light surface. The older
`assets/deck.html` has additional process, comparison and table markup to adapt,
but its neutral visual styling is not one of these art directions.

The 1920×1080 stage is fixed. The direction styles use container-relative type
on that stage (1cqw = 19.2px), and the **entire stage** scales to the window.
Never change the stage to a responsive article. Use roughly 64–108px for titles,
32–40px body, 24px captions; a short display headline or isolated number can
be larger. Make the content fit by rewriting or splitting, then inspect.

For new chart data, compute SVG coordinates from the real values. Keep a zero
baseline for bars, explicit units, direct labels or a legend, and an accessible
summary. The starter's numbers are illustrative and must not become the
person's results. Escape external text before inserting it into HTML or SVG.

## Check and deliver

Use the Chromium audit and PDF workflow in `references/slides.md`. The generated
player exposes `window.deckAudit()` for a recheck after edits. In `--dump-dom`,
require `data-audit="complete"`, `data-overflow=""`, and `data-media-errors="0"`.
The audit checks text and element bounds; it does not prove that objects don't
collide or that a photograph has enough contrast. Look at every rendered page.

Deliver HTML and its PDF as standalone files, adding them to a Project only
when asked. The `pptx` skill carries these same directions independently for
editable PowerPoint. The HTML skill never requires that other skill's files.
