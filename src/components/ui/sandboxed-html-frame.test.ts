import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement as h } from "react";

// Chrome leaves a sandboxed frame blank (it reports a height of 0 and paints
// nothing) when its document is replaced right after the frame is inserted.
// In dark mode that used to happen on every mount: the frame was given the
// light document first and the dark one a moment later.
test("a frame loads one document: dark from the start, and a new frame for a new theme", async (t) => {
  const dom = new JSDOM('<!doctype html><html class="dark"><body><main></main></body></html>', {
    url: "http://localhost/hq/chat",
  });
  Object.assign(globalThis, {
    window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement,
    MutationObserver: dom.window.MutationObserver, IS_REACT_ACT_ENVIRONMENT: true,
  });
  const { createRoot } = await import("react-dom/client");
  const { SandboxedHtmlFrame } = await import("./sandboxed-html-frame");
  const main = document.querySelector("main")!;

  const inserted: HTMLIFrameElement[] = [];
  let replacedDocuments = 0;
  const record = (records: MutationRecord[]) => {
    for (const entry of records) {
      if (entry.type === "attributes") replacedDocuments += 1;
      for (const node of entry.addedNodes) if (node.nodeName === "IFRAME") inserted.push(node as HTMLIFrameElement);
    }
  };
  const watcher = new dom.window.MutationObserver(record);
  watcher.observe(main, { childList: true, subtree: true, attributes: true, attributeFilter: ["srcdoc"] });
  const loads = () => {
    record(watcher.takeRecords());
    return { frames: inserted.length, replacedDocuments };
  };

  const root = createRoot(main);
  t.after(async () => {
    watcher.disconnect();
    await act(() => root.unmount());
    dom.window.close();
  });
  const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });

  await act(() => root.render(h(SandboxedHtmlFrame, { html: "<h1>Report</h1>", title: "Report", followAppScheme: true })));
  await settle();
  const dark = document.querySelector("iframe")!;
  assert.match(dark.srcdoc, /<html class="dark">/);
  assert.match(dark.getAttribute("style") ?? "", /color-scheme:\s*dark/);
  assert.deepEqual(loads(), { frames: 1, replacedDocuments: 0 });

  // Someone switches the app to light while the report is open.
  await act(async () => { document.documentElement.classList.remove("dark"); });
  await settle();
  const light = document.querySelector("iframe")!;
  assert.notEqual(light, dark);
  assert.equal(document.querySelectorAll("iframe").length, 1);
  assert.doesNotMatch(light.srcdoc, /<html class="dark">/);
  assert.match(light.srcdoc, /<h1>Report<\/h1>/);
  assert.deepEqual(loads(), { frames: 2, replacedDocuments: 0 });

  // A re-render that changes nothing in the document keeps the frame.
  await act(() => root.render(h(SandboxedHtmlFrame, { html: "<h1>Report</h1>", title: "Report again", followAppScheme: true })));
  assert.equal(document.querySelector("iframe"), light);
  assert.deepEqual(loads(), { frames: 2, replacedDocuments: 0 });
});
