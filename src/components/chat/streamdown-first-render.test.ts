import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// History replaces the live row with a newly mounted renderer. Effects have
// not run on its first paint: an empty initial block list would shrink the
// transcript, clamp scrollTop, and only then restore the answer. Exercise both
// package entry points because Next and our Node tests resolve them differently.
const require = createRequire(import.meta.url);
for (const name of ["ESM", "CommonJS"]) {
  test(`${name}: streaming Markdown renders supplied text before effects`, async () => {
    const { Streamdown: Renderer } = name === "ESM"
      ? await import("streamdown")
      : require("streamdown") as typeof import("streamdown");
    const html = renderToStaticMarkup(createElement(Renderer, {
      children: "## Saved answer\n\nAlready streamed text.\n\n- First item\n- Second item",
    }));
    assert.match(html, /<h2[^>]*>Saved answer<\/h2>/);
    assert.match(html, /Already streamed text\./);
    assert.match(html, /Second item/);
  });
}
