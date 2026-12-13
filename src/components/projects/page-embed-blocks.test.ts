import assert from "node:assert/strict";
import test from "node:test";
import { decodePageEmbeds, encodePageEmbeds } from "./page-embed-blocks";
import type { PageBlock } from "./page-embed-block";

test("standalone table and app links become live blocks and serialize losslessly", () => {
  const blocks: PageBlock[] = [
    { id: "table", type: "paragraph", content: [{ type: "link", href: "table:first-steps", content: [{ type: "text", text: "はじめの一歩", styles: {} }] }] },
    { id: "app", type: "paragraph", content: [{ type: "link", href: "html:apps/demo.html?table=first-steps&height=420&theme=dark#view", content: "Demo" }] },
  ];
  const live = decodePageEmbeds(blocks);
  assert.deepEqual(live.map(block => block.type), ["pageEmbed", "pageEmbed"]);
  assert.equal(live[0].type, "pageEmbed");
  if (live[0].type !== "pageEmbed") throw new Error("Expected embed");
  assert.equal(live[0].props?.label, "はじめの一歩");
  assert.deepEqual(decodePageEmbeds(encodePageEmbeds(live)), live);
  assert.equal(blocks[0].type, "paragraph");
  assert.equal(live[0].type, "pageEmbed");
});

test("links within prose, code and invalid app targets stay ordinary blocks", () => {
  const blocks: PageBlock[] = [
    { type: "paragraph", content: [{ type: "text", text: "See ", styles: {} }, { type: "link", href: "table:first-steps", content: "Table" }] },
    { type: "codeBlock", content: "[Table](table:first-steps)" },
    { type: "paragraph", content: [{ type: "link", href: "html:../secret.html", content: "Invalid" }] },
    { type: "paragraph", content: [{ type: "link", href: "https://example.com", content: "Site" }] },
  ];
  assert.deepEqual(decodePageEmbeds(blocks), blocks);
});

test("a standalone video link becomes a live block and serializes losslessly", () => {
  const href = "video:d731c112-4bc0-4612-baf7-f03f9d555b01?poster=assets/cover.png";
  const blocks: PageBlock[] = [
    { id: "video", type: "paragraph", content: [{ type: "link", href, content: "紹介動画" }] },
    // Not a Drive object: stays the link someone wrote.
    { id: "path", type: "paragraph", content: [{ type: "link", href: "video:assets/clip.mp4", content: "Clip" }] },
  ];
  const live = decodePageEmbeds(blocks);
  assert.deepEqual(live.map(block => block.type), ["pageEmbed", "paragraph"]);
  if (live[0].type !== "pageEmbed") throw new Error("Expected embed");
  assert.deepEqual(live[0].props, { href, label: "紹介動画" });
  assert.deepEqual(decodePageEmbeds(encodePageEmbeds(live)), live);
});
