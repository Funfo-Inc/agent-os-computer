import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LocaleProvider } from "@/lib/i18n/context";
import { HtmlRenderer } from "./html";

function render(props: Parameters<typeof HtmlRenderer>[0]): string {
  return renderToStaticMarkup(createElement(LocaleProvider, null, createElement(HtmlRenderer, props)));
}

test("a fetched frame is not server-rendered, so its load event can't fire before hydration", () => {
  // The public /p/files page server-renders the viewer. A server-rendered
  // `<iframe src>` finishes loading before React attaches `onLoad`, which left
  // the "Loading viewer…" overlay over the page forever.
  const html = render({ inlineUrl: "/api/public/files/abc", text: null });
  assert.doesNotMatch(html, /<iframe/);
  assert.match(html, /role="status"/);
});

test("an inlined document still server-renders its srcdoc frame", () => {
  const html = render({ inlineUrl: "/api/public/files/abc", text: "<html><head></head><body>hi</body></html>" });
  assert.match(html, /<iframe[^>]*srcDoc=/i);
  assert.doesNotMatch(html, /role="status"/);
});
