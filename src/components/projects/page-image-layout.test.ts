import assert from "node:assert/strict";
import { test } from "node:test";

import type { PartialBlock } from "@blocknote/core";

import {
  applyStoredImageLayout,
  extractImageRows,
  imageRowLine,
  isImageRowNode,
  parseImageRowLine,
  parseRowImages,
  prepareImageLayoutForExport,
  restoreImageRowLines,
  serializeRowImages,
  splitImageWidth,
  withImageWidth,
} from "./page-image-layout";

/**
 * The editor half of the round trip (BlockNote parsing the placeholder line,
 * exporting the `#width=` src) is library behaviour, pinned end to end by
 * scripts/test-blocknote-roundtrip.mts. These pin our half.
 */

test("a width rides on the src as a fragment and comes back off it", () => {
  assert.deepEqual(splitImageWidth("assets/a.png#width=320"), { src: "assets/a.png", width: 320 });
  assert.deepEqual(splitImageWidth("assets/a.png"), { src: "assets/a.png", width: null });
  // Another fragment is part of the address, not a size.
  assert.deepEqual(splitImageWidth("https://x.test/a.png#top"), { src: "https://x.test/a.png#top", width: null });
  assert.equal(withImageWidth("assets/a.png", 320.4), "assets/a.png#width=320");
  assert.equal(withImageWidth("assets/a.png#width=320", 200), "assets/a.png#width=200");
  assert.equal(withImageWidth("assets/a.png#width=320", null), "assets/a.png");
  // Clamped to the resize floor, and zero/garbage means "no width".
  assert.equal(withImageWidth("a.png", 10), "a.png#width=64");
  assert.equal(withImageWidth("a.png", 0), "a.png");
  assert.deepEqual(splitImageWidth("a.png#width=0"), { src: "a.png", width: null });
});

test("a row is two or more images and nothing else on the line", () => {
  assert.deepEqual(parseImageRowLine("![A](assets/a.png#width=300) ![B \\] x](assets/b.png \"t\")"), [
    { src: "assets/a.png", alt: "A", width: 300 },
    { src: "assets/b.png", alt: "B ] x", width: null },
  ]);
  assert.equal(parseImageRowLine("![A](assets/a.png)"), null, "one image is just an image");
  assert.equal(parseImageRowLine("![A](a.png) and ![B](b.png)"), null, "prose makes it a paragraph");
  assert.equal(parseImageRowLine("[![A](a.png)](x) ![B](b.png)"), null, "a linked image is not a row member");
  assert.equal(imageRowLine([
    { src: "assets/a.png", alt: "A [1]", width: 300 },
    { src: "assets/b.png", alt: "", width: null },
  ]), "![A \\[1\\]](assets/a.png#width=300) ![](assets/b.png)");
});

test("only a row Markdown reads as its own paragraph is swapped for a placeholder", () => {
  const body = [
    "# Steps",
    "![a](assets/a.png) ![b](assets/b.png)",
    "",
    "Intro line",
    "![c](assets/c.png) ![d](assets/d.png)",
    "",
    "```md",
    "![e](assets/e.png) ![f](assets/f.png)",
    "```",
    "",
    "![g](assets/g.png#width=200) ![h](assets/h.png)",
  ].join("\n");
  const extracted = extractImageRows(body, "n0nce");
  assert.equal(extracted.rows.length, 2);
  const lines = extracted.markdown.split("\n");
  assert.equal(lines[1], "pageimagerown0ncer0x", "under a heading is its own paragraph");
  assert.equal(lines[4], "![c](assets/c.png) ![d](assets/d.png)", "folded into the prose above: left alone");
  assert.equal(lines[7], "![e](assets/e.png) ![f](assets/f.png)", "inside a fence: code, not images");
  assert.equal(lines[10], "pageimagerown0ncer1x");
  assert.deepEqual(extracted.rows[1][0], { src: "assets/g.png", alt: "g", width: 200 });
});

test("load: placeholders become row blocks and widths become previewWidth", () => {
  const extracted = extractImageRows("![a](assets/a.png) ![b](assets/b.png#width=240)", "n0nce");
  const parsed = [
    { type: "paragraph", content: [{ type: "text", text: "pageimagerown0ncer0x", styles: {} }], children: [] },
    { type: "image", props: { url: "/api/x/assets/c.png#width=320", name: "c" }, children: [] },
    { type: "codeBlock", content: [{ type: "text", text: "see pageimagerown0ncer0x", styles: {} }], children: [] },
  ] as unknown as PartialBlock[];
  const blocks = applyStoredImageLayout(parsed, extracted, (src) => `/api/x/${src}`) as unknown as {
    type: string; props: Record<string, unknown>; content?: { text: string }[];
  }[];
  assert.equal(blocks[0].type, "imageRow");
  assert.deepEqual(parseRowImages(blocks[0].props.images), [
    { src: "/api/x/assets/a.png", alt: "a", width: null },
    { src: "/api/x/assets/b.png", alt: "b", width: 240 },
  ]);
  assert.deepEqual(blocks[1].props, { url: "/api/x/assets/c.png", name: "c", previewWidth: 320 });
  assert.equal(blocks[2].content?.[0].text, "see ![a](assets/a.png) ![b](assets/b.png#width=240)",
    "a placeholder that landed anywhere else is written back as the line it replaced");
});

test("save: rows become placeholder paragraphs and come back as one line", () => {
  const document = [
    { id: "1", type: "image", props: { url: "/api/x/assets/c.png", name: "c", previewWidth: 320 }, children: [] },
    {
      id: "2",
      type: "imageRow",
      props: { images: serializeRowImages([{ src: "/api/x/a.png", alt: "a", width: 300 }, { src: "/api/x/b.png", alt: "b", width: null }]) },
      children: [],
    },
  ];
  const { blocks, rows } = prepareImageLayoutForExport(document, "n0nce");
  assert.equal((blocks[0].props as { url: string }).url, "/api/x/assets/c.png#width=320");
  assert.deepEqual(blocks[1], { type: "paragraph", content: "pageimagerown0ncer0x", children: [] });
  assert.equal(
    restoreImageRowLines("![c](/api/x/assets/c.png#width=320)\n\npageimagerown0ncer0x\n", rows, "n0nce"),
    "![c](/api/x/assets/c.png#width=320)\n\n![a](/api/x/a.png#width=300) ![b](/api/x/b.png)\n",
  );
  assert.equal((document[0].props as { url: string }).url, "/api/x/assets/c.png", "the live document is untouched");
});

test("row props tolerate anything stored in them", () => {
  assert.deepEqual(parseRowImages("not json"), []);
  assert.deepEqual(parseRowImages('[{"src":"a.png"},{"alt":"no src"},null,{"src":"b.png","width":"wide"}]'), [
    { src: "a.png", alt: "", width: null },
    { src: "b.png", alt: "", width: null },
  ]);
});

test("a rendered paragraph of only images is a row", () => {
  const img = { type: "element", tagName: "img" };
  const space = { type: "text", value: " " };
  assert.equal(isImageRowNode({ children: [img, space, img] }), true);
  assert.equal(isImageRowNode({ children: [img] }), false);
  assert.equal(isImageRowNode({ children: [img, { type: "text", value: " and " }, img] }), false);
  assert.equal(isImageRowNode(undefined), false);
});
