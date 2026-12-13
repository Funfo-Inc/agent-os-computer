import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement as h } from "react";

test("the dark theme is known on the first render, and a switch is followed", async (t) => {
  const dom = new JSDOM('<!doctype html><html class="dark"><body><main></main></body></html>');
  Object.assign(globalThis, {
    window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement,
    MutationObserver: dom.window.MutationObserver, IS_REACT_ACT_ENVIRONMENT: true,
  });
  const { createRoot } = await import("react-dom/client");
  const { useIsDarkTheme } = await import("./use-dark-theme");
  const { useAppScheme } = await import("@/components/projects/embed-theme-toggle");

  // What each render saw: a light render before the dark one is what made
  // report frames load twice.
  const seen: string[] = [];
  function Probe() {
    const dark = useIsDarkTheme();
    seen.push(`${dark ? "dark" : "light"}/${useAppScheme()}`);
    return null;
  }
  const root = createRoot(document.querySelector("main")!);
  t.after(async () => {
    await act(() => root.unmount());
    dom.window.close();
  });
  const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });

  await act(() => root.render(h(Probe)));
  await settle();
  assert.deepEqual([...new Set(seen)], ["dark/dark"]);

  await act(async () => { document.documentElement.classList.remove("dark"); });
  await settle();
  assert.equal(seen.at(-1), "light/light");
  assert.deepEqual([...new Set(seen)], ["dark/dark", "light/light"]);
});
