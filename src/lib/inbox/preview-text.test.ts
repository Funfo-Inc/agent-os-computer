import assert from "node:assert/strict";
import { test } from "node:test";

import { clipPreview, previewLines, previewSegments, previewText } from "./preview-text";

test("keeps a markdown link's label and drops its target", () => {
  assert.equal(
    previewText(
      "こちらです： - [Project Overview](projects/e4de3f59-22a0-4d62-bdee-912185abed99/pages/project-overview.md) - [Change History](projects/e4de3f59-22a0-4d62-bdee-912185abed99/log.md)",
    ),
    "こちらです： Project Overview Change History",
  );
});

test("shortens a backticked bundle path to its filename", () => {
  assert.equal(
    previewText(
      "日次Larkメッセージ要約を完了しました。 - 保存先: `projects/e4de3f59-22a0-4d62-bdee-912185abed99/pages/daily-digest-2026-07-27.md`",
    ),
    "日次Larkメッセージ要約を完了しました。 保存先: daily-digest-2026-07-27.md",
  );
});

test("shortens a bare path but keeps its trailing punctuation", () => {
  assert.equal(
    previewText("saved to projects/abc/pages/notes.md, then stopped."),
    "saved to notes.md, then stopped.",
  );
});

test("keeps inline code that is not a path", () => {
  assert.equal(previewText("はい、現在2ページあります。 - `log.md`"), "はい、現在2ページあります。 log.md");
  assert.equal(previewText("run `pnpm test` first"), "run pnpm test first");
});

test("collapses list markers, headings and newlines onto one line", () => {
  assert.equal(previewText("## Summary\n- one\n- two\n\n> quoted"), "Summary one two quoted");
});

test("unwraps emphasis without eating snake_case or math", () => {
  assert.equal(previewText("**bold** and *italic*"), "bold and italic");
  assert.equal(previewText("keep some_file_name intact"), "keep some_file_name intact");
});

test("leaves a plain sentence untouched", () => {
  assert.equal(previewText("At 23:00 jst"), "At 23:00 jst");
});

test("keeps a URL readable rather than mangling it", () => {
  assert.equal(
    previewText("see [the docs](https://example.com/a/b) for more"),
    "see the docs for more",
  );
});

// ── segments ────────────────────────────────────────────────────────────────

test("a markdown link into a bundle becomes a project segment", () => {
  assert.deepEqual(
    previewSegments("こちらです： [Project Overview](projects/proj-1/pages/project-overview.md)"),
    [
      { type: "text", value: "こちらです： " },
      {
        type: "project",
        label: "Project Overview",
        projectId: "proj-1",
        path: "pages/project-overview.md",
      },
    ],
  );
});

test("a backticked bundle path links, labelled by its filename", () => {
  assert.deepEqual(previewSegments("保存先: `projects/p9/pages/daily-digest.md`"), [
    { type: "text", value: "保存先: " },
    { type: "project", label: "daily-digest.md", projectId: "p9", path: "pages/daily-digest.md" },
  ]);
});

test("an external url stays an external link", () => {
  assert.deepEqual(previewSegments("see [the docs](https://example.com/a) now"), [
    { type: "text", value: "see " },
    { type: "link", label: "the docs", url: "https://example.com/a" },
    { type: "text", value: " now" },
  ]);
});

test("a path we cannot resolve reads as text, not a dead link", () => {
  assert.deepEqual(previewSegments("wrote [notes](some/other/file.md)"), [
    { type: "text", value: "wrote notes" },
  ]);
});

test("an image is text — it is not a destination", () => {
  assert.deepEqual(previewSegments("![a chart](projects/p1/pages/x.md)"), [
    { type: "text", value: "a chart" },
  ]);
});

test("trailing punctuation stays prose, outside the link", () => {
  const segments = previewSegments("saved to projects/p1/pages/notes.md, then stopped.");
  assert.deepEqual(segments, [
    { type: "text", value: "saved to " },
    { type: "project", label: "notes.md", projectId: "p1", path: "pages/notes.md" },
    { type: "text", value: ", then stopped." },
  ]);
});

test("plain prose is a single text segment", () => {
  assert.deepEqual(previewSegments("At 23:00 jst"), [{ type: "text", value: "At 23:00 jst" }]);
});

// A preview stored before clipPreview existed was cut at 240 chars wherever
// that fell — sometimes mid-link. The inbox row showed the bracket, the label
// and a half-url as raw text (2026-09-23).
test("mends a link a stored preview was clipped through", () => {
  const stored =
    "Created the page with placeholders. [入金確認エージェント：Larkユーザーガイド](https://www.agent-os.sh/projects/6b7a5cf5-6375-4d...";
  assert.deepEqual(previewSegments(stored), [
    { type: "text", value: "Created the page with placeholders. 入金確認エージェント：Larkユーザーガイド…" },
  ]);
});

test("mends a clip that landed inside a link label, a url or a code span", () => {
  assert.equal(previewText("See [入金確認エー..."), "See 入金確認エー...");
  assert.equal(previewText("See https://www.agent-os.sh/projects/6b7a..."), "See…");
  assert.equal(previewText("Saved to `projects/abc/pages/no..."), "Saved to…");
  assert.equal(previewText("Run `pnpm te..."), "Run pnpm te...");
});

test("leaves a complete link at the end alone", () => {
  assert.deepEqual(previewSegments("Done: [Guide](https://example.com/guide)"), [
    { type: "text", value: "Done: " },
    { type: "link", label: "Guide", url: "https://example.com/guide" },
  ]);
});

test("clipPreview leaves a short body untouched", () => {
  assert.equal(clipPreview("short"), "short");
});

test("clipPreview keeps a link that straddles the limit whole", () => {
  const link =
    "[Lark guide](https://www.agent-os.sh/projects/6b7a5cf5-6375-4d62-bdee-912185abed99/pages/guide.md)";
  const clipped = clipPreview(`${"a".repeat(230)} ${link} and more words after it`);
  assert.equal(clipped, `${"a".repeat(230)} ${link}...`);
  assert.equal(previewText(clipped), `${"a".repeat(230)} Lark guide...`);
});

test("clipPreview stops before a token too long to keep", () => {
  const body = `${"a".repeat(230)} https://example.com/${"x".repeat(400)} tail`;
  assert.equal(clipPreview(body), `${"a".repeat(230)}...`);
});

test("clipPreview cuts plain prose at the limit", () => {
  assert.equal(clipPreview("x".repeat(300)), `${"x".repeat(240)}...`);
  assert.equal(clipPreview("abcdef", 3), "abc...");
});

test("previewLines keeps a message's lines, lists as bullets, and drops fences and rules", () => {
  assert.equal(
    previewLines(
      "## Done\n\n\n\n- **one** — see [Guide](projects/p1/pages/guide.md)\n* two\n1. first\n2) second\n---\n```ts\nconst x = 1;\n```\n> quoted",
    ),
    "Done\n\n• one — see Guide\n• two\n1. first\n2) second\nconst x = 1;\nquoted",
  );
});

test("previewLines leaves a one-line preview exactly as previewText does", () => {
  const stored = "Created the page. See [Overview](projects/p1/pages/overview.md) and [Lark guide](https://x/projects/6b7a...";
  assert.equal(previewLines(stored), previewText(stored));
});
