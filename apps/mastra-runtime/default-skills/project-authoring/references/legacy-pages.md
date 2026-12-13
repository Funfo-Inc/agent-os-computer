# Maintaining existing Markdown Pages

Keep the existing path and embeds when editing a legacy Page. Read this only for .md files.

## Figures inside a Page

Pages support 47 figure types, from decisions, checks and scores to charts,
timelines, boards and calendars. Read `references/markdown-figures.md` with
`skill_read` for the exact Markdown fences and all examples. These are small
snapshots in the Page body; use a Table or dashboard for larger or live data.
This works when writing a Page from a chat, a scheduled task or delegated work.

## The title lives in the frontmatter, not the body

The Page view renders the frontmatter `title` as the heading already. Opening
the body with `# Same Title` shows it twice — and when the two drift apart
(`title:` says "Digest", the body says "Brief") the reader cannot tell which one
is the real name.

Start the body at the first real heading — `## エグゼクティブサマリー` — and let
`title` be the title.

**A Page is not a slide deck.** When someone asks for slides or a presentation,
make the deck as a file of its own — a `.pptx` with the `pptx` skill if you carry
it, otherwise an HTML deck with the `html-design` skill — and hand it over in
your reply. It goes into the Project only when they ask for that. Don't
restructure a Page into slides: an old `page_layout.format: slides` setting is
retired and renders as an ordinary flowing Page — leave it as stored.

## A Page with no links is a dead end

Ordinary Markdown links between Pages are what connects a Project. They drive
the "Links to" / "Mentioned in" panels and the graph view; a Page with none of
them shows up empty in both and can only ever be reached by searching for it.

Link with a relative path from the current file, and use real link text:

```markdown
先月分は[2026年6月 入金照合レポート](nyukin-2026-06.md)を参照。
未入金は[さくら食品](../customers/sakura-foods.md)の請求書
[INV-2026-0113](../invoices/inv-2026-0113.md)に対応する。
```

Every Page should reach at least one other: the overview or hub Page it belongs
under, the previous entry in its series, and any customer, invoice, or Table row
it names. When you mention something that exists in this Project, link it. That
is the whole rule.

The default hub is the Project's **intro** — the Page at `pages/intro.md`,
the fixed path the Overview tab renders as the Project's landing surface and
the first thing every member sees, and always pinned, so agents get its text on
every turn inside the Project. Keep it short. A Project an agent created opens
with the intro that agent passed when it created the Project (or, if it passed none,
a placeholder holding just the name and description); one created in the UI
has no intro until someone writes it. If it is missing or still the
placeholder, write it first; and as the Project grows, keep it linking out to
the hubs, series, and Tables that matter, so every reader starts one link
away from the real content.

For the structural links a Page owes *by its position* — its hub, the previous
entry in its series — prefer a `relations:` block in the frontmatter over a
body link:

```yaml
relations:
  - {rel: overview, target: intro.md}
  - {rel: previous, target: daily-2026-07-27.md}
```

These become the same graph connections as body links, but with a named
relationship — `previous` makes a series walkable end to end. Keep body links
for facts mentioned in prose; use both freely on the same Page.

## Embedding an image

A picture on a Page — a screenshot someone shared, a photo, an example of a
message — has to be a file **in the Project**, embedded by its path there:

1. Put the file in the Project's `assets/` folder. An attachment from a chat or
   a discussion reaches you with a `drive_object_id`: call `drive_download`
   with that id and `workspacePath: "projects/<project-id>/assets/<name>.png"`.
   A file already on this agent computer: copy it there with your file tools.
2. Embed it by that path, on its own line:

```markdown
![Lark で入金確認エージェントに当日分のレポートを依頼する例](assets/lark-request-example.png)
```

- The path is **relative to the Project** (`assets/…`), never the
  `projects/<project-id>/…` workspace path, a `drive:` id, or an `/api/…` URL.
  Only a Project path shows everywhere a Page is read — the Page, its editor,
  and a public link.
- Name the file for what it shows, and write alt text that says it: alt text
  is what a reader sees when the image can't load, and what search finds.

### Size and side by side

An image fills the column unless it carries a width. Add `#width=<px>` to
the path to show it smaller; it is what the Page editor writes when someone
resizes an image:

```markdown
![設定画面のスクリーンショット](assets/settings.png#width=360)
```

Images on **one line**, with nothing else on it, sit side by side as a row —
use it for steps a reader compares, or phone screenshots that are too tall to
stack. Keep a blank line above and below the row; up to four images is
readable. Without widths they share the line equally; with widths each takes
its own (and shrinks if the line is full):

```markdown
![手順1: グループを作成](assets/step-1.png) ![手順2: メンバーを追加](assets/step-2.png)
```

## Embedding a video

A video plays on a Page from a line of its own that names the file **in
Drive**, by its Drive id:

```markdown
[Agent OS 紹介動画](video:d731c112-4bc0-4612-baf7-f03f9d555b01)
```

- **Where the id comes from.** A video someone attached in a chat or a
  discussion reaches you with it (`drive_object_id`). For a file on this agent
  computer — one you made, edited or downloaded — call `drive_upload` and use
  the `driveObjectId` it returns.
- **A video is not copied into the Project** the way an image is. `assets/`
  takes files up to 10 MB, and `video:assets/clip.mp4` does not play. Nor does
  a link to the file's Drive or `/api/…` address: that opens it in another tab,
  which is exactly what this line replaces.
- The line holds nothing else. The label is the video's name for a reader who
  cannot see it and in the Page's history, so say what the video shows.
- **The picture before it plays.** Without one, the reader sees the video's
  first frame, which is often black or a blank title card. To choose it, put an
  image in `assets/` and add `?poster=`:

```markdown
[Agent OS 紹介動画](video:d731c112-4bc0-4612-baf7-f03f9d555b01?poster=assets/launch-cover.png)
```

- Everyone who can open the Page can play the video, whatever the file's
  sharing in Drive. **Publishing the Page publishes the video with it**: anyone
  with the public link can play it, until the Page is unpublished or the line
  is removed. So before you put a video on a Page that is public, or that
  someone means to publish, make sure it is one they want public.
- mp4 (H.264 video, AAC sound) plays in every browser. Convert anything else
  first when you have a tool for it.
- **The video is not the record.** Nothing in it is searchable. What it shows,
  how long it is, and anything a reader will look for later go in the Page's
  prose around it.

`project_upsert` warns you when a `video:` line will not play as written.
