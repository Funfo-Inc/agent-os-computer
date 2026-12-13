# Editorial pages for channel answers

Use this direction for the standalone HTML answer a person opens from a Lark,
Slack, LINE or other channel reply. It should read like a well-edited feature
or briefing: a clear point of view supported by the user's material, with room
to read. This is the default; honor a reader's requested style or brand.

## Reading layout

- Lead with a small context label, a specific headline and a short lead that
  gives the answer. A source, period or author line belongs here only when
  known and useful. Do not invent a publication, byline, date or reading time.
- Use a system serif for the headline, paired with a quiet sans-serif for
  body and labels. Aim for 40–64px headlines on desktop and 32–40px on phones;
  17–19px body text with 1.65–1.8 line height. Keep metadata at least 12px.
  Japanese and Chinese need matching system fonts, normal letter spacing and
  a shorter measure (roughly 32–40em); do not uppercase or widely track them.
- Keep prose around 60–70ch wide. A page can reach about 1040px for figures
  or a desktop margin note, but the reading column stays narrow. Use generous
  space between sections (40–64px), fine rules and informative headings.
  Stack any margin notes into the reading flow on phones, with 20px gutters.
- Use warm paper, dark ink and one muted accent (the starter uses terracotta).
  Supply a dark counterpart through tokens and system theme detection, with
  explicit `html.light` / `html.dark` overrides. Color should support hierarchy;
  the page should still make sense in grayscale.
- Keep sections open. Reserve a tinted inset for a real caveat or decision;
  avoid wrapping every paragraph in a card, dashboard tile grids, gradient
  heroes, decorative badges and stock imagery added just to fill space.

## Compose for the answer

A briefing can lead with the decision, explain the evidence, then state the
next step. A guide can use numbered sections; a comparison may need a wide
table; an analysis can put a figure between passages. Choose only the sections
that help this answer, rather than filling a fixed template.

A pull quote must repeat an actual sentence or a sourced quotation, never
invent testimony. Figures need a caption, units and a source; follow
`references/reports.md` for chart choices and data integrity. Keep citations
near the claims they support and include the relevant source links. Do not add
fake statistics or sources for visual balance. Short answers stay in chat.

## Start from the reusable file

Read `assets/editorial-page.html` with `skill_read` and adapt it into one file
in the current sender/chat file area. It demonstrates the type hierarchy,
article column, margin note, section rhythm and light/dark/print CSS. Its text
is a labeled design sample: replace it with the real answer, translating the
prose and setting `lang` and `<title>` for the reader. Remove unused sections;
the sample's subject and structure are not a required format.

Keep CSS, scripts and images inline. Channel pages cannot load Google Fonts,
CDNs, sibling files or remote charts; use system fonts and inline SVG/data
images. Semantic `<article>`, headings, `<figure>` and real links make the
page readable without JavaScript. Escape source content before inserting it.

For places, read `references/channel-maps.md` and adapt
`assets/editorial-places.html`. A bounded JSON block lets the viewer render
Google Maps alongside the page without adding network access to the HTML.
Keep the recommendations and ordinary place links in the article for downloads
and print; current Google business details belong in the viewer.

## Check and send

Inspect the saved file at desktop and phone widths in both themes, following
§7 of `SKILL.md`. Check a long title and long links; nothing should push the
whole page wider than the screen. Let wide tables scroll in their own labeled
region. Avoid fixed-height text boxes. Print should use dark text on white,
remove decorative fills and keep headings with their following paragraphs.

Then call `html_link` with the saved path, a descriptive title and a localized
button label. Reply with the outcome and a pointer to the button. Keep the
default members-only audience; design guidance does not authorize publishing
publicly. The viewer owns Share and Download, so do not draw pretend controls
inside the document. A changed document needs a new snapshot/link. This skill
improves future pages; it does not restyle HTML that has already been sent.
