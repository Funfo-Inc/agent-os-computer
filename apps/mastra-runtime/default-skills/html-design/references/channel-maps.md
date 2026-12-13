# Google Maps on channel pages

For restaurant, café, shop or other place recommendations sent with `html_link`,
keep the editorial answer in the HTML and add one inert places data block. The
Agent OS viewer supplies an **Explore places** control: a Google map beside the
article on desktop, or a separate view with **Back to page** on phones. Pins and
the place list share the order in your data. This is for channel page links;
web-chat `.map.json` visuals and Project dashboards have their own viewers.

Read `assets/editorial-places.html` for a Japanese example with three real Kyoto
places and source links. Adapt it to the reader's language and current research.
The example demonstrates composition, not a standing restaurant recommendation.

## Data contract

Include exactly one script with this type anywhere in the saved HTML:

```html
<script type="application/vnd.agent-os.places+json">
{
  "version": 1,
  "title": "Places in this guide",
  "language": "en",
  "places": [
    {
      "name": "Verified place name",
      "address": "Verified full address",
      "description": "Why this place fits the reader's request.",
      "sourceUrl": "https://example.com/official-place-page",
      "location": { "lat": 35.0, "lng": 135.0 }
    }
  ]
}
</script>
```

The coordinates and example URL above are placeholders: replace them with
verified values. Prefer a verified Google `placeId` instead of `location` when
one is available. Never guess or manufacture an ID. Google locations are fetched
live from the ID; a stored location is ignored when both fields are present.
Coordinate-only entries work without Places lookups and still open in Google
Maps, but do not offer Google's current business details.

- One map per page; 1–20 places; the whole JSON block at most 32 KB.
- `title`: 1–160 characters; `language`: optional `en`, `ja` or `zh-CN`.
- Each place needs `name` (1–120 characters) and either `placeId` or `location`.
- Optional `description` (up to 1000 characters), `address` (up to 300), and
  `sourceUrl` (HTTPS, up to 2048). Coordinates are numbers, latitude −90…90 and
  longitude −180…180. No extra fields, arbitrary requests, URLs for map tiles,
  script snippets, credentials, or iframe markup.
- Serialize with a JSON encoder and replace literal `<` with `\u003c` before
  inserting it in the script element. HTML entity escaping is wrong for JSON.
- Keep the place names, reasons, sources and ordinary Google Maps links in the
  article too. Downloads, printouts and readers without map access still need
  a useful answer. The interactive map lives in the viewer, not in the download.

## Evidence and current information

Research the places and confirm identities, addresses and coordinates. Google
place IDs may be saved; do not bake Google-provided ratings, reviews, photos,
opening hours or coordinates into the snapshot. Use independently sourced facts
and your own recommendation text, with their sources. The host can retrieve
current Google business details for an ID when the reader asks, with attribution.
Do not label ordinary opening hours as current availability or promise a table.

Keep source content escaped in the article. The map host displays your strings
as plain text. An invalid manifest is ignored; the article still opens.

The platform owns the key and map configuration. Agents never ask the reader for
an API key or put one in an HTML file. Do not load the Maps SDK, Google iframes,
or any remote resource from the document: its no-network sandbox is unchanged.
If Maps is not configured or cannot load, the viewer keeps the place list and
working Google Maps links. Do not pretend an offline drawing is a live map.
