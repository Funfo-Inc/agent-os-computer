import assert from "node:assert/strict";
import { test } from "node:test";
import { act, createElement as h, useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { SearchParamsContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { JSDOM } from "jsdom";
import { LocaleProvider } from "@/lib/i18n/context";
import { WorkspaceFetchProvider } from "@/lib/api/workspace-fetch-context";

test("the chat Files panel opens a card in the preview dialog, switches to the tree and follows the selected thread", async (t) => {
  const dom = new JSDOM("<main></main>", { url: "http://localhost/hq/chat", pretendToBeVisual: true });
  Object.assign(globalThis, {
    window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement,
    Element: dom.window.Element, Node: dom.window.Node, ShadowRoot: dom.window.ShadowRoot,
    NodeFilter: dom.window.NodeFilter, MutationObserver: dom.window.MutationObserver,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
    cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
    IntersectionObserver: class { observe() {} disconnect() {} },
    ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  // jsdom runs no animations; base-ui waits for them before it settles.
  dom.window.Element.prototype.getAnimations = () => [];
  // Loaded once the page exists: the dialog's portal decides at load time
  // whether it runs in a browser.
  const { createRoot } = await import("react-dom/client");
  const { WorkspaceTreePanel } = await import("./workspace-tree");
  const root = createRoot(document.querySelector("main")!);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  t.after(async () => {
    await act(() => root.unmount());
    client.clear();
    dom.window.close();
  });

  const id = "e479ac71-ccfb-4a92-93a0-62fe529149f2";
  t.mock.method(globalThis, "fetch", async (input: string) => {
    const url = new URL(input, dom.window.location.href);
    assert.equal(url.searchParams.get("agent"), "cody");
    if (url.pathname.endsWith("/workspace/file")) {
      return url.searchParams.has("mode") ? new Response("") : Response.json({ content: "Grid report" });
    }
    assert.equal(url.pathname, "/api/w/hq/workspace");
    const path = url.searchParams.get("path");
    const entries = !path ? [{ type: "directory", path: "skills", name: "skills" }]
      : path.endsWith("/" + id) ? [
        { type: "file", path: path + "/report.txt", name: "report.txt", size: 8, modifiedAt: "2026-12-01T09:00:00Z" },
        { type: "file", path: path + "/memo.txt", name: "memo.txt", size: 4, modifiedAt: "2026-12-02T07:00:00Z" },
      ]
      : [];
    return Response.json({ entries });
  });

  function Panel({ thread }: { thread?: string }) {
    const [layout, setLayout] = useState<"grid" | "tree">("grid");
    return h(WorkspaceTreePanel, { key: thread ?? "agent", agentSlug: "cody", threadId: thread, layout, onLayoutChange: setLayout });
  }
  function render(thread?: string) {
    const panel = h(SearchParamsContext.Provider, { value: new URLSearchParams() }, h(Panel, { thread }));
    const workspace = h(WorkspaceFetchProvider, {
      value: { workspaceSlug: "hq", viewerUserId: "wei", getAuthHeaders: () => ({}) }, children: panel,
    });
    return act(() => root.render(h(QueryClientProvider, { client }, h(LocaleProvider, { initialLocale: "en", children: workspace }))));
  }
  async function settle() {
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 25)); });
  }
  function button(label: string) {
    const element = document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
    assert.ok(element, label);
    return element;
  }
  await render(id);
  await settle();
  assert.equal(button("Grid").getAttribute("aria-pressed"), "true");
  // The bar names the order the cards are in, where a title used to be.
  assert.equal(button("Sort files").textContent, "Recently updated");
  assert.doesNotMatch(document.body.textContent!, /Files in this thread/);
  assert.equal(document.querySelector("ul button"), button("Open preview: memo.txt"));
  assert.equal(document.querySelector("time")?.dateTime, "2026-12-02T07:00:00Z");
  // A card opens in the same preview dialog as a file in the chat; the grid
  // and its bar stay where they were behind it.
  await act(() => button("Open preview: memo.txt").click());
  await settle();
  const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
  assert.ok(dialog, "preview dialog");
  assert.equal(dialog.querySelector("h2")?.textContent, "memo.txt");
  assert.equal(document.querySelector("ul")!.hidden, false);
  assert.ok(button("Sort files"));
  await act(() => dialog.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  await settle();
  assert.equal(document.querySelector('[role="dialog"]'), null);
  await act(() => button("Folder tree").click());
  await settle();
  assert.equal(button("Folder tree").getAttribute("aria-pressed"), "true");
  assert.match(document.body.textContent!, /skills/);
  await act(() => button("Grid").click());
  await settle();
  assert.equal(document.querySelector("ul button"), button("Open preview: memo.txt"));
  await render("21d0225d-ef24-413c-a279-01a55fbc6b37");
  await settle();
  assert.match(document.body.textContent!, /No files generated in this thread yet/);
  assert.doesNotMatch(document.body.textContent!, /report.txt/);
  // The agent's own page has no thread: the card is the folder tree, with no
  // switch, even though the person's choice is the grid.
  await render();
  await settle();
  assert.match(document.body.textContent!, /skills/);
  assert.doesNotMatch(document.body.textContent!, /No files generated/);
  assert.equal(document.querySelector('[aria-label="File view"]'), null);
  assert.equal(document.querySelector('[aria-label="Sort files"]'), null);
});
