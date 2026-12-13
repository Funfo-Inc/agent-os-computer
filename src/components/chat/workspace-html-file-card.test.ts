import assert from "node:assert/strict";
import { test } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { JSDOM } from "jsdom";
import { act, createElement as h } from "react";
import { WorkspaceFetchProvider } from "@/lib/api/workspace-fetch-context";
import { LocaleProvider } from "@/lib/i18n/context";
import { workspacePreviewKeys } from "@/lib/query/keys";

test("an HTML file loads in scope when visible and only complete documents reach the chat frame", async (t) => {
  const dom = new JSDOM("<main></main>", { url: "http://localhost/hq/chat" });
  let onVisible: () => void = () => assert.fail("card was not observed");
  let observerOptions: { rootMargin?: string; scrollMargin?: string } | undefined;
  Object.assign(globalThis, {
    window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement,
    MutationObserver: dom.window.MutationObserver, IS_REACT_ACT_ENVIRONMENT: true,
    IntersectionObserver: class {
      constructor(notify: (entries: { isIntersecting: boolean }[]) => void, options?: typeof observerOptions) {
        observerOptions = options;
        // What a busy page gets when the thread scrolls to its end right after
        // the card mounts: "off screen" and "on screen" in one callback.
        onVisible = () => notify([{ isIntersecting: false }, { isIntersecting: true }]);
      }
      observe() {}
      disconnect() {}
    },
  });
  const { createRoot } = await import("react-dom/client");
  const { WorkspaceHtmlFileCard } = await import("./workspace-html-file-card");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  const root = createRoot(document.querySelector("main")!);
  t.after(async () => {
    await act(() => root.unmount());
    client.clear();
    dom.window.close();
  });

  const file = { path: "users/me/workspace/thread/outputs/日次 報告.htm", displayPath: "outputs/日次 報告.htm", name: "日次 報告.htm" };
  const content = "<h1>Support outcomes</h1>";
  let available = false;
  const fetchFile = t.mock.method(globalThis, "fetch", async (input: string, init: RequestInit) => {
    const url = new URL(input, dom.window.location.href);
    assert.equal(url.pathname, "/api/w/hq/workspace/file");
    assert.equal(url.searchParams.get("agent"), "ada");
    assert.equal(url.searchParams.get("path"), file.path);
    assert.equal(new Headers(init.headers).get("authorization"), "Bearer fixture");
    return available ? Response.json({ content }) : Response.json({ error: "Not available" }, { status: 404 });
  });
  const open = t.mock.fn();
  const card = h(WorkspaceHtmlFileCard, { agentSlug: "ada", file, onOpen: open });
  const workspace = h(WorkspaceFetchProvider, {
    value: { workspaceSlug: "hq", getAuthHeaders: () => ({ Authorization: "Bearer fixture" }) },
    children: h("p", null, "Report ", card),
  });
  await act(() => root.render(h(QueryClientProvider, { client }, h(LocaleProvider, { initialLocale: "en", children: workspace }))));
  assert.equal(fetchFile.mock.callCount(), 0);
  // The chat thread is its own scrolling area, where only scrollMargin starts
  // the load before the card is on screen.
  assert.deepEqual(observerOptions, { rootMargin: "200px", scrollMargin: "200px" });
  await act(onVisible);
  const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
  await settle();
  assert.equal(fetchFile.mock.callCount(), 1);
  assert.equal(document.querySelector("iframe"), null);
  const retry = [...document.querySelectorAll("button")].find(b => b.textContent === "Retry");
  assert.ok(retry);
  available = true;
  await act(() => retry.click());
  await settle();

  const frame = document.querySelector("iframe");
  assert.equal(frame?.getAttribute("sandbox"), "allow-scripts");
  assert.ok(frame.srcdoc.includes(content));
  assert.ok(frame.closest("[inert]")?.classList.contains("pointer-events-none"));
  assert.ok(frame.srcdoc.includes("html,body{overflow:hidden}"));
  assert.equal(document.querySelector("button[aria-expanded]"), null);
  assert.doesNotMatch(document.body.textContent!, /日次 報告/);
  const openPreview = document.querySelector<HTMLButtonElement>('button[title="Expand preview"]');
  assert.ok(openPreview?.getAttribute("aria-label")?.includes(file.name));
  await act(() => openPreview!.click());
  assert.equal(open.mock.callCount(), 1);
  assert.equal(document.querySelector("h1"), null);
  const key = workspacePreviewKeys.file(`ada:${file.path}`, "hq");
  await act(() => { client.setQueryData(key, { content: "<h1>Partial file", truncated: true }); });
  await settle();
  assert.equal(document.querySelector("iframe"), null);
  const expand = document.querySelector<HTMLButtonElement>('button[aria-label^="Expand preview"]');
  assert.ok(expand);
  await act(() => expand.click());
  assert.equal(open.mock.callCount(), 2);
});
