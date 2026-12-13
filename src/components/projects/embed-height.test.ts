import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  EMBED_HEIGHT_DEFAULT,
  EMBED_HEIGHT_MAX,
  EMBED_HEIGHT_MIN,
  EMBED_HEIGHT_STEP,
  clampEmbedHeight,
  embedHeightAfterKey,
  parseEmbedHeightParam,
} from "./embed-height";

test("a height stays within the bounds, and a non-number falls back to the default", () => {
  assert.equal(clampEmbedHeight(300.4), 300);
  assert.equal(clampEmbedHeight(10), EMBED_HEIGHT_MIN);
  assert.equal(clampEmbedHeight(99_999), EMBED_HEIGHT_MAX);
  assert.equal(clampEmbedHeight(Number.NaN), EMBED_HEIGHT_DEFAULT);
});

test("a height= value comes back clamped; nothing or garbage comes back as null", () => {
  assert.equal(parseEmbedHeightParam("640"), 640);
  assert.equal(parseEmbedHeightParam(" 640 "), 640);
  assert.equal(parseEmbedHeightParam("50"), EMBED_HEIGHT_MIN);
  assert.equal(parseEmbedHeightParam(null), null);
  assert.equal(parseEmbedHeightParam(""), null);
  assert.equal(parseEmbedHeightParam("tall"), null);
  assert.equal(parseEmbedHeightParam("-200"), null);
});

test("fixed sheets bound embed heights, including the default, to the printable area", () => {
  assert.equal(clampEmbedHeight(800, 542.5), 542);
  assert.equal(clampEmbedHeight(320, 542), 320);
  assert.equal(clampEmbedHeight(50, 542), EMBED_HEIGHT_MIN);
  assert.equal(clampEmbedHeight(Number.NaN, 300), 300);
});

test("arrow keys move the bottom edge the way they point; other keys are not a resize", () => {
  assert.equal(embedHeightAfterKey("ArrowDown", 420), 420 + EMBED_HEIGHT_STEP);
  assert.equal(embedHeightAfterKey("ArrowUp", 420), 420 - EMBED_HEIGHT_STEP);
  assert.equal(embedHeightAfterKey("ArrowUp", EMBED_HEIGHT_MIN), EMBED_HEIGHT_MIN);
  assert.equal(embedHeightAfterKey("Enter", 420), null);
});

// Source tripwires: the height lives in the PAGE, not in a browser. Both
// embeds take it from the page's embed line and resize through the shared
// handle; the member view writes a writer's drag back into that line; nothing
// remembers a height in localStorage; and the app's own emblem leads the
// caption.
const embed = readFileSync(new URL("./project-html-embed.tsx", import.meta.url), "utf8");
const publicView = readFileSync(new URL("./public-page-view.tsx", import.meta.url), "utf8");
const pageView = readFileSync(new URL("./project-page-view.tsx", import.meta.url), "utf8");
const handle = readFileSync(new URL("./embed-resize-handle.tsx", import.meta.url), "utf8");

test("both embeds resize freely through the shared handle instead of two fixed heights", () => {
  for (const [name, src] of [["project-html-embed", embed], ["public-page-view", publicView]] as const) {
    // A bare height class, not the table snapshot's unrelated max-h-[420px].
    assert.doesNotMatch(src, /(?<![\w-])h-\[(?:80vh|420px)\]|setTall/, name);
    assert.match(src, /<EmbedResizeHandle control=\{embedHeight\} \/>/, name);
  }
  assert.match(embed, /useEmbedHeight\(height, onHeightChange\)/);
  assert.match(publicView, /useEmbedHeight\(height\)/);
});

test("the height is the page's: a writer's drag rewrites the embed line, nothing uses localStorage", () => {
  assert.match(pageView, /setHtmlEmbedHeight\(body, line, height\)/);
  assert.match(pageView, /expectedHash: page\.hash/);
  assert.match(pageView, /height=\{segment\.height\}/);
  for (const [name, src] of [["handle", handle], ["embed", embed], ["public-page-view", publicView]] as const) {
    assert.doesNotMatch(src, /localStorage/, name);
  }
});

test("so is the dark-mode choice: a writer's toggle rewrites the embed line too", () => {
  assert.match(pageView, /setHtmlEmbedTheme\(body, line, theme\)/);
  assert.match(pageView, /theme=\{segment\.theme\}/);
  assert.match(embed, /<EmbedThemeToggle control=\{scheme\} \/>/);
});

test("the caption leads with the Apps emblem the side nav uses", () => {
  assert.match(embed, /<AssetsIcon className="size-3\.5 shrink-0 text-muted-foreground" \/>\s*<span className="truncate">\{title\}<\/span>/);
  assert.match(publicView, /<AssetsIcon className="size-3\.5 shrink-0 text-muted-foreground" \/>\s*<span className="truncate">\{label\}<\/span>/);
});
