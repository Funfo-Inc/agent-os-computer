import assert from "node:assert/strict";
import { test } from "node:test";
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";
import { LocaleProvider } from "@/lib/i18n/context";
import { CodeRenderer } from "./code";

test("a text file's highlighting follows the page's light or dark theme", async (t) => {
  const dom = new JSDOM('<html class="dark"><body><main></main></body></html>', { url: "http://localhost/hq/chat" });
  Object.assign(globalThis, {
    window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement,
    Element: dom.window.Element, Node: dom.window.Node, MutationObserver: dom.window.MutationObserver,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const root = createRoot(document.querySelector("main")!);
  t.after(async () => {
    await act(() => root.unmount());
    dom.window.close();
  });
  const highlighted = async (expected: string) => {
    for (let i = 0; i < 100; i++) {
      const pre = document.querySelector(".shiki-host pre");
      if (pre?.classList.contains(expected)) return pre;
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    }
    assert.fail(`expected ${expected}, got ${document.querySelector(".shiki-host pre")?.className}`);
  };

  await act(() => root.render(h(LocaleProvider, { initialLocale: "en", children: h(CodeRenderer, { text: "hello", lang: "text" }) })));
  assert.equal((await highlighted("github-dark")).textContent, "hello");
  await act(async () => {
    document.documentElement.classList.remove("dark");
    await Promise.resolve(); // the class observer reports in a microtask
  });
  await highlighted("github-light");
  // A caller's fixed theme wins over the page.
  await act(() => root.render(h(LocaleProvider, { initialLocale: "en", children: h(CodeRenderer, { text: "hello", lang: "text", theme: "dark" }) })));
  await highlighted("github-dark");
});
