import assert from "node:assert/strict";
import { test } from "node:test";

import { pageExcerpt } from "./excerpt.js";

const file = (body: string, frontmatter = "type: Page\ntitle: Notes") =>
  `---\n${frontmatter}\n---\n\n${body}`;

test("the frontmatter block never reaches the preview", () => {
  const raw = file("The quarterly numbers landed this morning.");
  assert.equal(pageExcerpt(raw), "The quarterly numbers landed this morning.");
});

test("a file whose head stops inside the frontmatter yields nothing", () => {
  // A bounded read can end mid-block. Showing raw YAML would be worse than
  // showing no preview at all.
  const truncated = "---\ntype: Page\ntitle: Notes\nsummary: a very long value that";
  assert.equal(pageExcerpt(truncated), "");
});

test("a file with no frontmatter is previewed from its first line", () => {
  assert.equal(pageExcerpt("Plain notes, no fence."), "Plain notes, no fence.");
});

test("headings lose their hashes and lines join into one run", () => {
  const raw = file("## Summary\n\nRevenue rose.\n\n### Detail\n\nMostly renewals.");
  assert.equal(pageExcerpt(raw), "Summary Revenue rose. Detail Mostly renewals.");
});

test("a body that opens by repeating the title skips that heading", () => {
  const raw = file("# Notes\n\nThe first real sentence.");
  assert.equal(pageExcerpt(raw, { title: "Notes" }), "The first real sentence.");
  // Without the title to compare against, the heading is just the first line.
  assert.equal(pageExcerpt(raw), "Notes The first real sentence.");
});

test("only a leading title heading is skipped, not a later one", () => {
  const raw = file("Intro line.\n\n# Notes\n\nMore.");
  assert.equal(pageExcerpt(raw, { title: "Notes" }), "Intro line. Notes More.");
});

test("links keep their label and images drop out entirely", () => {
  const raw = file("See [the spec](specs/api.md) and ![chart](chart.png) below.");
  assert.equal(pageExcerpt(raw), "See the spec and below.");
});

test("an embed link reads as its label, not its target", () => {
  const raw = file("[Live dashboard](html:dash.html?table=t_1) tracks it.");
  assert.equal(pageExcerpt(raw), "Live dashboard tracks it.");
});

test("emphasis markers go but snake_case and arithmetic survive", () => {
  const raw = file("**Bold** and *italic* and ~~gone~~ in api_key_name at 2 * 3.");
  assert.equal(pageExcerpt(raw), "Bold and italic and gone in api_key_name at 2 * 3.");
});

test("inline code keeps the code and drops the backticks", () => {
  assert.equal(pageExcerpt(file("Run `pnpm test` first.")), "Run pnpm test first.");
});

test("fenced code blocks are skipped whole", () => {
  const raw = file("Before.\n\n```ts\nconst secret = 1;\n```\n\nAfter.");
  assert.equal(pageExcerpt(raw), "Before. After.");
});

test("an unterminated fence swallows the rest rather than leaking code", () => {
  const raw = file("Before.\n\n```ts\nconst secret = 1;");
  assert.equal(pageExcerpt(raw), "Before.");
});

test("list bullets and blockquote marks are dropped, their text kept", () => {
  const raw = file("- first item\n- second item\n\n> a quotation\n\n1. numbered");
  assert.equal(pageExcerpt(raw), "first item second item a quotation numbered");
});

test("a table reads as its cells, without pipes or the separator row", () => {
  const raw = file("| Name | Value |\n| --- | --- |\n| Revenue | 12 |");
  assert.equal(pageExcerpt(raw), "Name Value Revenue 12");
});

test("horizontal rules carry no words", () => {
  assert.equal(pageExcerpt(file("Above.\n\n---\n\nBelow.")), "Above. Below.");
});

test("a Setext underline never becomes preview text", () => {
  assert.equal(pageExcerpt(file("Heading\n=======\n\nBody.")), "Heading Body.");
});

test("a page with nothing but frontmatter previews as empty", () => {
  assert.equal(pageExcerpt("---\ntype: Page\ntitle: Empty\n---\n"), "");
});

test("a page holding only its own title previews as empty", () => {
  const raw = file("# Notes");
  assert.equal(pageExcerpt(raw, { title: "Notes" }), "");
});

test("long text is clamped with an ellipsis, breaking on a word", () => {
  const raw = file("alpha bravo charlie delta echo foxtrot golf hotel india juliet");
  const out = pageExcerpt(raw, { maxChars: 30 });
  assert.ok(out.length <= 31, out);
  assert.ok(out.endsWith("…"), out);
  assert.ok(!out.slice(0, -1).endsWith(" "), out);
  // The break lands on a word boundary, so no word is cut in half.
  assert.ok("alpha bravo charlie delta echo foxtrot golf hotel india juliet".startsWith(out.slice(0, -1)), out);
});

test("Japanese text clamps on the character, not on a stray space", () => {
  const sentence = "本日の売上は前年同期比で大きく伸びました。詳細は以下の表をご覧ください。";
  const out = pageExcerpt(file(sentence), { maxChars: 20 });
  assert.equal(out, `${sentence.slice(0, 20)}…`);
});

test("a replacement character from a split read is dropped", () => {
  // A bounded byte read can cut a multi-byte character in half.
  assert.equal(pageExcerpt(file("売上は好調です�")), "売上は好調です");
});

test("text shorter than the limit is returned whole, with no ellipsis", () => {
  const out = pageExcerpt(file("Short."), { maxChars: 200 });
  assert.equal(out, "Short.");
});
