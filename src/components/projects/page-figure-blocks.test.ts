import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import type { PageBlock } from "./page-embed-block";
import { decodePageFigures, encodePageFigures } from "./page-figure-blocks";

test("figures survive repeated real BlockNote Markdown imports and exports", async () => {
  // BlockNote's server utility must load as ESM (its CJS Tiptap interop differs).
  const { ServerBlockNoteEditor } = await import("@blocknote/server-util");
  const editor = ServerBlockNoteEditor.create();
  const source = "# 評価\n\n- **日本語：2.5/5**\n- 中文: 4/5\n\nNotes with `code`.";
  let markdown = `Before.\n\n\`\`\`score\n${source}\n\`\`\`\n\nAfter.`;
  let previous = "";
  for (let i = 0; i < 3; i++) {
    const parsed = await editor.tryParseMarkdownToBlocks(markdown);
    const blocks = decodePageFigures(parsed as PageBlock[]);
    const snapshot = structuredClone(blocks);
    const figure = blocks.find(block => block.type === "pageFigure");
    assert.ok(figure?.type === "pageFigure");
    assert.equal(figure.props?.source, source);
    assert.equal(figure.props?.language, "score");
    markdown = await editor.blocksToMarkdownLossy(encodePageFigures(blocks) as Parameters<typeof editor.blocksToMarkdownLossy>[0]);
    assert.deepEqual(blocks, snapshot, "Export cannot mutate the live editor");
    assert.ok(markdown.includes(source));
    assert.ok(markdown.includes("Before."));
    assert.ok(markdown.includes("After."));
    if (previous) assert.equal(markdown, previous);
    previous = markdown;
  }
});

test("ordinary and malformed code stays code; nested figures preserve their location", () => {
  const blocks: PageBlock[] = [
    { type: "codeBlock", props: { language: "score" }, content: "- broken: 999/5" },
    { type: "codeBlock", props: { language: "js" }, content: "const score = 1" },
    { type: "paragraph", content: "Parent", children: [
      { id: "nested", type: "codeBlock", props: { language: "check" }, content: "- [x] Done" },
    ] },
  ];
  const decoded = decodePageFigures(blocks);
  assert.deepEqual(decoded.slice(0, 2), blocks.slice(0, 2));
  assert.equal(decoded[2].children?.[0].type, "pageFigure");
  assert.equal(decoded[2].children?.[0].id, "nested");
  assert.deepEqual(decodePageFigures(encodePageFigures(decoded)), decoded);
});

test("all sample figures retain their exact Markdown alongside ordinary Page prose", async () => {
  const { ServerBlockNoteEditor } = await import("@blocknote/server-util");
  const editor = ServerBlockNoteEditor.create();
  let markdown = readFileSync(new URL("../../../docs/examples/markdown-figures.md", import.meta.url), "utf8");
  const original = Array.from(markdown.matchAll(/```(decision|check|table|compare|score)\n([\s\S]*?)\n```/g), match => ({ language: match[1], source: match[2] }));
  for (let pass = 0; pass < 3; pass++) {
    const blocks = decodePageFigures(await editor.tryParseMarkdownToBlocks(markdown) as PageBlock[]);
    const figures = blocks.flatMap(block => block.type === "pageFigure" ? [block.props] : []);
    assert.equal(figures.length, 5);
    for (const [index, expected] of original.entries()) {
      assert.equal(figures[index]?.language, expected.language);
      assert.equal(figures[index]?.source, expected.source);
    }
    markdown = await editor.blocksToMarkdownLossy(encodePageFigures(blocks) as Parameters<typeof editor.blocksToMarkdownLossy>[0]);
    assert.ok(markdown.includes("12月2日には"));
  }
});
