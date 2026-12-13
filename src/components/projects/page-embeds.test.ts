import assert from "node:assert/strict";
import { test } from "node:test";

import {
  appEmbedTarget,
  bundleImageTarget,
  embedLabel,
  htmlEmbedQueryFromMessage,
  inferAppTables,
  isEditorLinkHref,
  isVideoUrl,
  htmlEmbedTarget,
  markdownImageTargets,
  parseHtmlEmbed,
  parseVideoEmbed,
  sanitizeEmbedTableIds,
  segmentBody,
  setHtmlEmbedHeight,
  setHtmlEmbedTheme,
  withHtmlEmbedHeight,
  withHtmlEmbedTheme,
  videoEmbedTarget,
} from "./page-embeds";

test("splits table and html embed lines out of the markdown around them", () => {
  const body = [
    "Revenue held flat this quarter.",
    "",
    "[Q3 pipeline](table:tbl_123)",
    "",
    "[Weekly cohorts](html:reports/cohorts.html)",
    "",
    "See the notes for caveats.",
  ].join("\n");
  // The blank run between the two embeds is whitespace only, so it is dropped
  // rather than rendered as an empty markdown block.
  assert.deepEqual(segmentBody(body), [
    { kind: "markdown", text: "Revenue held flat this quarter.\n" },
    { kind: "dbtable", id: "tbl_123", label: "Q3 pipeline" },
    { kind: "html", path: "reports/cohorts.html", label: "Weekly cohorts", tables: [], height: null, theme: null, line: 4 },
    { kind: "markdown", text: "\nSee the notes for caveats." },
  ]);
});

test("leaves embed-shaped lines inside fenced code as markdown", () => {
  const body = ["```md", "[Chart](html:reports/x.html)", "```"].join("\n");
  assert.deepEqual(segmentBody(body), [{ kind: "markdown", text: body }]);
});

test("an inline html link is a link, not an embed — only a whole line embeds", () => {
  const body = "The [chart](html:reports/x.html) shows the split.";
  assert.deepEqual(segmentBody(body), [{ kind: "markdown", text: body }]);
});

test("accepts bundle-relative html paths, normalizing what agents actually write", () => {
  assert.equal(htmlEmbedTarget("html:reports/cohorts.html"), "reports/cohorts.html");
  assert.equal(htmlEmbedTarget("html:./chart.htm"), "chart.htm");
  assert.equal(htmlEmbedTarget("  html:reports/a.HTML  "), "reports/a.HTML");
  assert.equal(htmlEmbedTarget("HTML:reports/a.html"), "reports/a.html");
  assert.equal(htmlEmbedTarget("html:reports/a.html#section"), "reports/a.html");
});

test("rejects targets that escape the bundle, are absolute, or are not html", () => {
  assert.equal(htmlEmbedTarget("html:../../etc/passwd.html"), null);
  assert.equal(htmlEmbedTarget("html:reports/../../secrets.html"), null);
  assert.equal(htmlEmbedTarget("html:/etc/hosts.html"), null);
  assert.equal(htmlEmbedTarget("html:reports/notes.md"), null);
  assert.equal(htmlEmbedTarget("html:"), null);
  assert.equal(htmlEmbedTarget("https://example.com/x.html"), null);
  assert.equal(htmlEmbedTarget("table:tbl_1"), null);
});

test("a rejected html target degrades to an ordinary markdown link", () => {
  const body = "[Escape](html:../../etc/passwd.html)";
  assert.deepEqual(segmentBody(body), [{ kind: "markdown", text: body }]);
});

test("?table= params subscribe an html embed to Tables (the data bridge)", () => {
  assert.deepEqual(parseHtmlEmbed("html:assets/dash.html?table=sales-2026"), {
    path: "assets/dash.html",
    tables: ["sales-2026"],
    height: null, theme: null,
  });
  // Repeated params accumulate; duplicates collapse; order is preserved.
  assert.deepEqual(
    parseHtmlEmbed("html:dash.html?table=a&table=b&table=a"),
    { path: "dash.html", tables: ["a", "b"], height: null, theme: null },
  );
  // The fragment never matters, before or after the query.
  assert.deepEqual(parseHtmlEmbed("html:dash.html?table=a#top"), {
    path: "dash.html",
    tables: ["a"],
    height: null, theme: null,
  });
  // Unknown params are ignored, table= still honored around them.
  assert.deepEqual(parseHtmlEmbed("html:dash.html?accent=blue&table=a"), {
    path: "dash.html",
    tables: ["a"],
    height: null, theme: null,
  });
  // Percent-encoded ids decode (table ids may be unicode slugs).
  assert.deepEqual(parseHtmlEmbed("html:dash.html?table=%E5%A3%B2%E4%B8%8A"), {
    path: "dash.html",
    tables: ["売上"],
    height: null, theme: null,
  });
});

test("a query alone never changes what is served or rejected", () => {
  assert.equal(htmlEmbedTarget("html:assets/dash.html?table=a"), "assets/dash.html");
  assert.equal(htmlEmbedTarget("html:../../evil.html?table=a"), null);
  assert.equal(parseHtmlEmbed("html:notes.md?table=a"), null);
});

test("malformed table params are dropped, the embed itself survives", () => {
  // Empty value, a value with a separator, and a bare `table` (no `=`).
  assert.deepEqual(
    parseHtmlEmbed("html:dash.html?table=&table=a/b&table&table=ok"),
    { path: "dash.html", tables: ["ok"], height: null, theme: null },
  );
});

test("subscriptions are capped at four tables", () => {
  assert.deepEqual(
    parseHtmlEmbed("html:d.html?table=a&table=b&table=c&table=d&table=e"),
    { path: "d.html", tables: ["a", "b", "c", "d"], height: null, theme: null },
  );
});

test("accepts a well-formed query message from the frame", () => {
  assert.deepEqual(
    htmlEmbedQueryFromMessage({ type: "funfo:embed-query", id: "q1", sql: "SELECT 1" }),
    { id: "q1", sql: "SELECT 1" },
  );
  assert.deepEqual(
    htmlEmbedQueryFromMessage({ type: "funfo:embed-query", id: "q2", sql: "SELECT 1", limit: 50 }),
    { id: "q2", sql: "SELECT 1", limit: 50 },
  );
});

test("rejects malformed or hostile query messages", () => {
  // Not a query message at all.
  assert.equal(htmlEmbedQueryFromMessage(null), null);
  assert.equal(htmlEmbedQueryFromMessage("funfo:embed-query"), null);
  assert.equal(htmlEmbedQueryFromMessage({ type: "funfo:embed-ready" }), null);
  assert.equal(htmlEmbedQueryFromMessage([]), null);
  // Missing / wrong-typed / oversized fields.
  assert.equal(htmlEmbedQueryFromMessage({ type: "funfo:embed-query", sql: "SELECT 1" }), null);
  assert.equal(htmlEmbedQueryFromMessage({ type: "funfo:embed-query", id: "", sql: "SELECT 1" }), null);
  assert.equal(htmlEmbedQueryFromMessage({ type: "funfo:embed-query", id: 7, sql: "SELECT 1" }), null);
  assert.equal(htmlEmbedQueryFromMessage({ type: "funfo:embed-query", id: "q", sql: "  " }), null);
  assert.equal(
    htmlEmbedQueryFromMessage({ type: "funfo:embed-query", id: "q".repeat(129), sql: "SELECT 1" }),
    null,
  );
  assert.equal(
    htmlEmbedQueryFromMessage({ type: "funfo:embed-query", id: "q", sql: "x".repeat(8_001) }),
    null,
  );
  // A bad limit invalidates the whole request rather than being guessed at.
  for (const limit of [0, -5, 1.5, "50", Number.NaN]) {
    assert.equal(
      htmlEmbedQueryFromMessage({ type: "funfo:embed-query", id: "q", sql: "SELECT 1", limit }),
      null,
    );
  }
});

test("sanitizeEmbedTableIds validates, dedupes, and caps decoded ids", () => {
  // Trims, keeps non-ASCII ids, drops blanks and separator-smuggling values.
  assert.deepEqual(
    sanitizeEmbedTableIds([" sales ", "はじめの一歩", "", null, undefined, "a/b", "a b", "a?b", "a#b"]),
    ["sales", "はじめの一歩"],
  );
  // Dedupes, then caps at the embed maximum (4).
  assert.deepEqual(sanitizeEmbedTableIds(["a", "a", "b", "c", "d", "e"]), ["a", "b", "c", "d"]);
});

test("a subscribed embed line carries its tables through segmentBody", () => {
  const body = "[Sales dashboard](html:assets/dash.html?table=sales-2026)";
  assert.deepEqual(segmentBody(body), [
    {
      kind: "html",
      path: "assets/dash.html",
      label: "Sales dashboard",
      tables: ["sales-2026"],
      height: null, theme: null,
      line: 0,
    },
  ]);
});

test("bundleImageTarget claims bundle paths and leaves self-addressing srcs alone", () => {
  // The shape agents write, and the `./` prefix habit.
  assert.equal(bundleImageTarget("assets/shot.jpg"), "assets/shot.jpg");
  assert.equal(bundleImageTarget("  ./assets/shot.PNG  "), "assets/shot.PNG");
  // Percent-encoding is decoded to the path the store actually holds; the view
  // re-encodes per segment when it builds the href.
  assert.equal(bundleImageTarget("assets/a%20b.png"), "assets/a b.png");
  // Anything that already addresses a resource is passed through untouched
  // (null = "not a bundle path", so the view keeps the src as written).
  for (const src of [
    "https://example.com/a.png",
    "//cdn.example.com/a.png",
    "data:image/png;base64,AAAA",
    "blob:https://example.com/x",
    "/api/projects/p1/assets/assets/shot.jpg",
  ]) {
    assert.equal(bundleImageTarget(src), null, src);
  }
  // Nothing may escape the bundle, and only image extensions are servable —
  // an `.html` src must not become an image request for a report.
  for (const src of ["../secrets/a.png", "assets//a.png", "assets/report.html", "assets/notes.md", "assets/noext", ""]) {
    assert.equal(bundleImageTarget(src), null, src);
  }
});

test("markdownImageTargets collects the bundle images a body actually shows", () => {
  const body = [
    "# Clip",
    "",
    "![the video at 8:40](assets/clip.jpg)",
    "",
    "![external](https://example.com/x.png) and ![titled](assets/second.png \"a title\")",
    "",
    "[Report](html:assets/dash.html)",
    "",
    "The evidence file is `![named only](assets/inline.png)` in prose.",
    "",
    "```md",
    "![not rendered](assets/fenced.png)",
    "```",
  ].join("\n");
  // Only what the renderer DRAWS widens the public allowlist: fenced blocks and
  // inline code spans are text about an image, so naming an asset path in prose
  // must not make that file publicly fetchable. The html: embed is a different
  // segment kind with its own target list.
  assert.deepEqual(
    [...markdownImageTargets(body)].sort(),
    ["assets/clip.jpg", "assets/second.png"],
  );
});

test("height= on an html target is the card's shared height; garbage is not", () => {
  assert.equal(parseHtmlEmbed("html:dash.html?table=a&height=640")?.height, 640);
  assert.equal(parseHtmlEmbed("html:dash.html?height=640&table=a")?.tables[0], "a");
  // Clamped, not refused: the embed still renders.
  assert.equal(parseHtmlEmbed("html:dash.html?height=20")?.height, 160);
  assert.equal(parseHtmlEmbed("html:dash.html?height=99999")?.height, 4000);
  assert.equal(parseHtmlEmbed("html:dash.html?height=tall")?.height, null);
  assert.equal(parseHtmlEmbed("html:dash.html")?.height, null);
});

test("withHtmlEmbedHeight sets, replaces or removes height= and touches nothing else", () => {
  assert.equal(withHtmlEmbedHeight("html:dash.html", 640), "html:dash.html?height=640");
  assert.equal(withHtmlEmbedHeight("html:dash.html?table=a&table=b", 640), "html:dash.html?table=a&table=b&height=640");
  assert.equal(withHtmlEmbedHeight("html:dash.html?height=300&table=a#top", 640), "html:dash.html?table=a&height=640#top");
  assert.equal(withHtmlEmbedHeight("html:dash.html?table=a&height=300", null), "html:dash.html?table=a");
  assert.equal(withHtmlEmbedHeight("html:dash.html?height=300", null), "html:dash.html");
  // Percent-encoded ids and unknown params ride along untouched.
  assert.equal(
    withHtmlEmbedHeight("html:dash.html?theme=dark&table=%E5%A3%B2%E4%B8%8A", 500),
    "html:dash.html?theme=dark&table=%E5%A3%B2%E4%B8%8A&height=500",
  );
});

test("setHtmlEmbedHeight rewrites exactly the embed's line, and refuses a line that moved", () => {
  const body = ["# Report", "", "[Dash](html:dash.html?table=a)", "", "Notes."].join("\n");
  assert.equal(
    setHtmlEmbedHeight(body, 2, 640),
    ["# Report", "", "[Dash](html:dash.html?table=a&height=640)", "", "Notes."].join("\n"),
  );
  // Same height again is a no-op, byte for byte.
  const withHeight = setHtmlEmbedHeight(body, 2, 640)!;
  assert.equal(setHtmlEmbedHeight(withHeight, 2, 640), withHeight);
  // Reset removes the param.
  assert.equal(setHtmlEmbedHeight(withHeight, 2, null), body);
  // The page changed under the reader: that line is prose now, or a Table.
  assert.equal(setHtmlEmbedHeight(body, 4, 640), null);
  assert.equal(setHtmlEmbedHeight("[T](table:t1)", 0, 640), null);
  assert.equal(setHtmlEmbedHeight(body, 99, 640), null);
  // The line index segmentBody hands out is the one to rewrite.
  const segment = segmentBody(body).find((entry) => entry.kind === "html");
  assert.equal(segment?.kind === "html" ? segment.line : -1, 2);
});

test("theme= is the embed's chosen scheme; anything else follows the page", () => {
  assert.equal(parseHtmlEmbed("html:dash.html?theme=dark")?.theme, "dark");
  assert.equal(parseHtmlEmbed("html:dash.html?height=320&theme=LIGHT")?.theme, "light");
  assert.equal(parseHtmlEmbed("html:dash.html?theme=sepia")?.theme, null);
  assert.equal(parseHtmlEmbed("html:dash.html")?.theme, null);
  const [segment] = segmentBody("[Dash](html:dash.html?theme=dark)");
  assert.equal(segment?.kind === "html" ? segment.theme : undefined, "dark");
});

test("a dark-mode toggle rewrites theme= on its line and leaves height and tables alone", () => {
  assert.equal(withHtmlEmbedTheme("html:dash.html", "dark"), "html:dash.html?theme=dark");
  assert.equal(
    withHtmlEmbedTheme("html:dash.html?table=a&theme=dark&height=320#top", "light"),
    "html:dash.html?table=a&height=320&theme=light#top",
  );
  const body = ["Intro", "[Dash](html:dash.html?height=320)"].join("\n");
  const dark = setHtmlEmbedTheme(body, 1, "dark")!;
  assert.equal(dark, ["Intro", "[Dash](html:dash.html?height=320&theme=dark)"].join("\n"));
  // Height edits keep the theme, and the other way round.
  assert.equal(setHtmlEmbedHeight(dark, 1, 400), ["Intro", "[Dash](html:dash.html?theme=dark&height=400)"].join("\n"));
  assert.equal(setHtmlEmbedTheme(body, 0, "dark"), null);
});

test("the editor keeps embed links and still drops script links", () => {
  for (const href of [
    "table:sales-2026",
    "table:売上-2026",
    "html:assets/dash.html?table=a&height=420",
    "https://example.com",
    "mailto:a@b.co",
    "../invoices/_schema.md",
    "notes.md",
    "#heading",
    "",
  ]) {
    assert.equal(isEditorLinkHref(href), true, href);
  }
  for (const href of ["javascript:alert(1)", "java\tscript:alert(1)", "data:text/html,x", "vbscript:x"]) {
    assert.equal(isEditorLinkHref(href), false, href);
  }
});

test("an embed label cannot end its own link early", () => {
  assert.equal(embedLabel("Q3 [draft] pipeline"), "Q3 draft pipeline");
  assert.equal(embedLabel("  two\nlines  "), "two lines");
  assert.equal(segmentBody(`[${embedLabel("a]b")}](table:t1)`)[0]?.kind, "dbtable");
});

test("an app target names the app and its tables, or nothing when it can't be written", () => {
  assert.equal(appEmbedTarget("assets/dash.html"), "html:assets/dash.html");
  assert.equal(
    appEmbedTarget("assets/dash.html", ["sales", "refunds", "sales"]),
    "html:assets/dash.html?table=sales&table=refunds",
  );
  assert.deepEqual(parseHtmlEmbed(appEmbedTarget("dash.html", ["売上-2026"])!)?.tables, ["売上-2026"]);
  assert.equal(appEmbedTarget("assets/my dash.html"), null);
  assert.equal(appEmbedTarget("assets/dash(1).html"), null);
  assert.equal(appEmbedTarget("../outside.html"), null);
  assert.equal(appEmbedTarget("assets/data.json"), null);
  // Every target it writes is one segmentBody expands.
  const [segment] = segmentBody(`[Dash](${appEmbedTarget("assets/dash.html", ["a", "b"])})`);
  assert.deepEqual(segment?.kind === "html" ? segment.tables : null, ["a", "b"]);
});

test("an app reads the tables its source quotes, in the order it names them", () => {
  const source = `<script>
    addEventListener("message", (e) => {
      if (e.data.type !== "funfo:embed-data") return;
      const refunds = e.data.tables.find((t) => t.id === 'refunds');
      const sales = e.data.tables.find((t) => t.id === "sales");
    });
  </script><p>sales and refunds by month</p>`;
  assert.deepEqual(inferAppTables(source, ["sales", "refunds", "costs"]), ["refunds", "sales"]);
  // A query app names them in SQL.
  const query = "parent.postMessage({ type: 'funfo:embed-query', sql: `SELECT * FROM rows WHERE table_id = 'costs'` })";
  assert.deepEqual(inferAppTables(query, ["sales", "costs"]), ["costs"]);
});

test("an app that never asks for data is not subscribed to anything", () => {
  assert.deepEqual(inferAppTables(`<script>const t = "sales";</script>`, ["sales"]), []);
});

test("a data-fed app that quotes no table gets the Apps-tab feed: the project's tables in list order, capped", () => {
  const source = `onmessage = (e) => e.data.type === "funfo:embed-data" && render(e.data.tables[0]);`;
  assert.deepEqual(inferAppTables(source, ["todo"]), ["todo"]);
  assert.deepEqual(inferAppTables(source, ["a", "b", "c", "d", "e"]), ["a", "b", "c", "d"]);
  // A bare word is not a reference, so it doesn't narrow the feed.
  assert.deepEqual(inferAppTables(`${source} // done list`, ["todo", "done"]), ["todo", "done"]);
});

// ---- Video embeds ----------------------------------------------------------

const VIDEO_ID = "d731c112-4bc0-4612-baf7-f03f9d555b01";

test("a video line of its own becomes a player segment; the prose around it stays prose", () => {
  const body = [
    "## 紹介動画",
    "",
    `[Agent OS紹介動画](video:${VIDEO_ID})`,
    "",
    "完成版 · 62秒",
  ].join("\n");
  assert.deepEqual(segmentBody(body), [
    { kind: "markdown", text: "## 紹介動画\n" },
    { kind: "video", objectId: VIDEO_ID, label: "Agent OS紹介動画", poster: null },
    { kind: "markdown", text: "\n完成版 · 62秒" },
  ]);
});

test("a video takes a poster from the bundle, and only from the bundle", () => {
  assert.deepEqual(parseVideoEmbed(`video:${VIDEO_ID}?poster=assets/cover.png`), {
    objectId: VIDEO_ID,
    poster: "assets/cover.png",
  });
  // Not a bundle image: an outside address, a path out of the bundle, a file that is not a picture.
  for (const poster of ["https://example.com/cover.png", "../cover.png", "/api/x.png", "assets/cover.mp4", "drive:" + VIDEO_ID]) {
    assert.equal(parseVideoEmbed(`video:${VIDEO_ID}?poster=${poster}`)?.poster, null, poster);
  }
  // Other params and a fragment are ignored.
  assert.deepEqual(parseVideoEmbed(`video:${VIDEO_ID}?autoplay=1&poster=assets/a.jpg#t=10`), {
    objectId: VIDEO_ID,
    poster: "assets/a.jpg",
  });
});

test("a video target must name a Drive object", () => {
  // How an agent names a Drive file elsewhere: read the same.
  assert.equal(parseVideoEmbed(`video:drive:${VIDEO_ID}`)?.objectId, VIDEO_ID);
  assert.equal(parseVideoEmbed(`VIDEO:${VIDEO_ID.toUpperCase()}`)?.objectId, VIDEO_ID);
  for (const target of [
    "video:",
    "video:assets/clip.mp4",
    "video:https://example.com/clip.mp4",
    `video:${VIDEO_ID}/../x`,
    `video:${VIDEO_ID.slice(0, -1)}`,
    `table:${VIDEO_ID}`,
    VIDEO_ID,
  ]) {
    assert.equal(parseVideoEmbed(target), null, target);
  }
  // A target that is not a video stays an ordinary link in the Markdown.
  assert.deepEqual(segmentBody("[Clip](video:assets/clip.mp4)"), [
    { kind: "markdown", text: "[Clip](video:assets/clip.mp4)" },
  ]);
});

test("a video line inside prose or a code fence is not a player", () => {
  const inProse = `Watch [the clip](video:${VIDEO_ID}) first.`;
  assert.deepEqual(segmentBody(inProse), [{ kind: "markdown", text: inProse }]);
  const fenced = ["```", `[Clip](video:${VIDEO_ID})`, "```"].join("\n");
  assert.deepEqual(segmentBody(fenced), [{ kind: "markdown", text: fenced }]);
});

test("the editor writes the same video line it reads, and keeps the link", () => {
  assert.equal(videoEmbedTarget(VIDEO_ID.toUpperCase()), `video:${VIDEO_ID}`);
  assert.equal(videoEmbedTarget("not-an-id"), null);
  assert.deepEqual(parseVideoEmbed(videoEmbedTarget(VIDEO_ID)!), { objectId: VIDEO_ID, poster: null });
  assert.equal(isEditorLinkHref(`video:${VIDEO_ID}?poster=assets/cover.png`), true);
});

test("an image line that names a video on the web is a video", () => {
  assert.equal(isVideoUrl("https://example.com/media/clip.mp4"), true);
  assert.equal(isVideoUrl("https://example.com/clip.MOV?token=1#t=3"), true);
  assert.equal(isVideoUrl("http://example.com/clip.webm"), true);
  // An image, a bundle path, a Drive id, and an app route are not.
  for (const src of ["https://example.com/shot.png", "assets/clip.mp4", `drive:${VIDEO_ID}`, "/api/x/clip.mp4", "https://example.com/mp4"]) {
    assert.equal(isVideoUrl(src), false, src);
  }
});
