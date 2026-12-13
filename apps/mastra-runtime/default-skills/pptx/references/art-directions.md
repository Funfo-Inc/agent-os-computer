# Three art directions for PowerPoint

Choose one direction for a new deck. A person's brand, template, named style,
or previous deck takes priority. When they have no preference, choose from the
audience, subject and available imagery; there is no need to ask them to choose.
Editorial is a useful starting point for a general business deck.

| Direction | Best fit | Visual language | Slide rhythm |
| --- | --- | --- | --- |
| **Editorial** | Strategy, proposals, research, thoughtful reviews | Instrument Serif headings and numbers, Manrope body; warm paper `F2EEE6`, rust `A4422B`, deep green `283C33` | A photographic or type-led opening, a rust result slide, paper evidence, green decisions. Short italic phrases add a second voice. |
| **Signal** | Pitches, product launches, campaigns, energetic updates | Barlow Condensed Bold display, Manrope body; lime `E8FF79`, cobalt `244CE5`, near-black `151714` | Poster-scale titles, a cobalt numbers slide, a quiet evidence slide, a dark decision slide. Use color in large areas and short headlines. |
| **Documentary** | Case studies, field reports, operations, customer stories | Manrope, relevant photography; ink `101E26`, mist `E7EEEB`, pale teal `A9D9D3` | A photograph fills the opening, large numbers follow, evidence gets a light surface, decisions sit beside an image. |

These are complete composition choices, not interchangeable accent colors.
Keep one direction through the deck. Adapt its rhythm to the actual story;
do not force every brief into four slides or make every slide a gray card row.

## Start

The fonts ship inside this skill; no download or administrator access is needed.
Register them for rendering on this agent computer:

```bash
python3 skills/pptx/scripts/font_setup.py
```

```python
import sys
sys.path.insert(0, "skills/pptx/scripts")
from design_deck import DesignDeck

deck = DesignDeck(style="editorial", lang="en")
deck.cover("Operations\nat scale", "Leadership offsite · October 2026",
           kicker="FY26 / Operations review", image="photo.jpg",
           image_credit="Photographer / source URL / license")
deck.stats("Costs fell.\nVolume grew.", [
    ("18%", "Lower unit cost", "After the Q2 vendor switch"),
    ("2.4×", "Orders per hour", "Osaka peak week"),
    ("0", "Missed SLAs", "Since July"),
])
deck.chart("Growth in\nevery quarter", ["Q1", "Q2", "Q3", "Q4"],
           {"FY25": [12, 12.8, 13.2, 14], "FY26": [13.4, 15, 16.6, 17.8]},
           metric="+27%", takeaway="FY26 Q4 vs FY25 Q4",
           unit="Illustrative revenue, ¥ million")
deck.closing("Three\ndecisions", [
    ("Hub returns pilot", "Approve the next test."),
    ("Weekend coverage", "Fund two additional shifts."),
    ("Scheduler", "Choose build or buy by November 15."),
])
deck.save("review.pptx")
```

The numbers and copy above are examples, not facts about the person. Replace
them with sourced content. Pick `style="signal"` or `style="documentary"` for
the other directions. Documentary's `cover` requires `image=`; an Editorial
cover can omit it. Signal's optional `mark="26"` is a large typographic detail
for a year or short label; ensure it does not collide with the title.

## Compositions and extensibility

`DesignDeck` retains the `Deck` API from `references/design.md`:

- `cover`, `section`, `statement`, `stats`, `chart`, `quote` and `closing`
  use the direction's typography and composition. `stats` accepts 2–4 items.
- `chart` creates a **native editable chart** with its underlying workbook.
  `metric=` is an optional short callout, `takeaway=` its explanation, `unit=`
  the unit/source line. `kind` accepts `bar`, `hbar`, `line`. Bars with only
  nonnegative values start at zero; keep legitimate negative values visible.
- `closing` accepts strings or `(heading, detail)` pairs, up to four.
  Documentary can take `image=` here too; otherwise it uses a text composition.
- `steps`, `compare`, `table`, `split`, and `bullets` use the same palette and
  title type on the shared grid. Flat comparison surfaces replace rounded cards.
  `split` contains the whole picture, which suits screenshots and evidence.
- All methods return the slide and take `notes=`. Titles remain real title
  placeholders. Use `deck.prs` and the recipes for custom editable layouts.

For a custom slide, treat the built-in methods as a starting point. A title
or number that needs more space should get a different composition, not a
smaller font. Very long titles and four long metrics will not fit automatically.

## Images and fonts

Use the person's images or appropriately licensed photography related to the
subject. Do not reuse the demonstration's port photo for unrelated subjects.
Keep source/credit/license in speaker notes (`image_credit=`). Cover photos are
center-cropped without stretching; inspect the crop. Use `split` for images
whose edges contain evidence. Documentary adds an editable dark overlay for
text contrast, which you must still check on the actual photo.

The bundled fonts are Instrument Serif Regular/Italic, Barlow Condensed Bold,
and static Manrope Regular/Bold. Their SIL Open Font Licenses are included.
Do not substitute Arial while claiming the same design.

### Japanese and Chinese typography

The agent computer includes Noto CJK. `lang="ja"` selects **JP** glyphs,
`lang="zh-CN"` / `zh-Hans` selects **SC**, and `lang="zh-TW"` / `zh-Hant`
selects **TC**. These are different glyph forms, not interchangeable fallbacks.
An explicit `Hans` or `Hant` script takes precedence over a region.

| Direction | CJK display | CJK body |
| --- | --- | --- |
| Editorial | Noto Serif CJK, regular (Mincho / Song style) | Noto Sans CJK, regular |
| Signal | Noto Sans CJK, bold | Noto Sans CJK, regular |
| Documentary | Noto Sans CJK, regular | Noto Sans CJK, regular |

The selected JP/SC/TC suffix applies to both families. Latin text and numbers
keep the direction's Latin fonts; native chart labels use the locale's Noto
Sans CJK. Editorial uses color rather than artificial CJK italics. Signal
uses a smaller display scale for full-width glyphs; never squeeze CJK text
to imitate Barlow Condensed. Rewrite line breaks for the language, inspect
punctuation and spacing, and render every slide. The skill does not translate
content automatically. Traditional Chinese here uses the TC design; follow a
specified regional brand font when the brief requires one.

**PowerPoint font portability:** the kit references fonts; it does not embed
them in the `.pptx`. A recipient without them may see substituted fonts and
changed line breaks. Deliver the checked PDF alongside the editable deck.
For people editing the original typography, include the font bundle:

```bash
python3 skills/pptx/scripts/font_setup.py --bundle deck-fonts.zip
# For Japanese or Chinese decks, also include the installed Noto CJK fonts:
python3 skills/pptx/scripts/font_setup.py --bundle deck-fonts.zip --include-cjk
```

The ordinary bundle contains Latin fonts only. `--include-cjk` adds the full
Noto collections and their license; this is a larger file containing JP/SC/TC
faces. Neither command embeds fonts in the PPTX itself.

The recipient installs the fonts before opening the PPTX. For a font-restricted
organization, use its approved fonts and re-render the entire deck instead.

## Verify

Use the geometry check, PDF export and visual inspection in `SKILL.md`. Check
every slide, particularly large type, photos, CJK fallback and dense evidence.
A contact sheet should show changing visual emphasis while still reading as
one deck. Keep charts and text editable; do not flatten a slide into an image.

The related `html-design` skill carries the same three names, palettes and
fonts independently. Neither skill requires the other to be installed.
