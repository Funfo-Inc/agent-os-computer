import assert from "node:assert/strict";
import { test } from "node:test";
import { createRequire } from "node:module";
import { act, createElement as h } from "react";
import { JSDOM } from "jsdom";
import { LocaleProvider } from "@/lib/i18n";
import { WorkspaceFetchProvider } from "@/lib/api/workspace-fetch-context";
import { ChatConversationsContext, useChatStreamRegistry } from "@/components/chat/context";

test("opening a counter reads one metadata batch; choosing an unloaded thread navigates with its agent", async t => {
  const dom = new JSDOM('<main></main>', { url: "http://localhost/hq/chat", pretendToBeVisual: true });
  const w = dom.window;
  Object.assign(globalThis, {
    window: w, document: w.document, HTMLElement: w.HTMLElement, Element: w.Element, Node: w.Node,
    ShadowRoot: w.ShadowRoot, NodeFilter: w.NodeFilter, MutationObserver: w.MutationObserver,
    getComputedStyle: w.getComputedStyle.bind(w), requestAnimationFrame: w.requestAnimationFrame.bind(w),
    cancelAnimationFrame: w.cancelAnimationFrame.bind(w), IS_REACT_ACT_ENVIRONMENT: true,
  });
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} } as unknown as MediaQueryList);
  Object.assign(globalThis, { ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });
  const { createRoot } = await import("react-dom/client");
  const { AgentThreadIndicators } = await import("./agent-thread-indicators");
  const require = createRequire(import.meta.url);
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query") as typeof import("@tanstack/react-query");
  const root = createRoot(document.querySelector("main")!);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  t.after(async () => { await act(() => root.unmount()); client.clear(); dom.window.close(); });
  const older = "10000000-0000-4000-8000-000000000001";
  const newer = "10000000-0000-4000-8000-000000000002";
  const calls: string[] = [];
  const opened: string[][] = [];
  t.mock.method(globalThis, "fetch", async (input: string, init: RequestInit) => {
    const url = new URL(input, w.location.href);
    calls.push(url.pathname);
    assert.equal(init.method ?? "GET", "GET");
    assert.equal(url.pathname, "/api/w/hq/chat/sessions/summaries");
    assert.equal(url.searchParams.get("ids"), [older, newer].join(","));
    return Response.json({ threads: [
      { id: older, title: "Older shared chat", activityAt: "2026-01-01" },
      { id: newer, title: "Newer chat", activityAt: "2026-12-01" },
    ] });
  });
  function Fixture() {
    return h(ChatConversationsContext.Provider, { value: {
      ...useChatStreamRegistry(), conversations: [], setConversations() {}, runtimeAgents: [],
      runtimeAgentsLoading: false, runtimeReadySlugs: [], sessionsOlderCursor: null, sessionsInitialLoading: false,
    } }, h(AgentThreadIndicators, { desktop: true, agentSlug: "cody",
      groups: { background: new Set([older]), active: new Set<string>(), unread: new Set([older, newer]) },
      onSelect: (id, slug) => opened.push([id, slug]) }));
  }
  await act(() => root.render(h(QueryClientProvider, { client },
    h(WorkspaceFetchProvider, { value: { workspaceSlug: "hq" }, children:
      h(LocaleProvider, { initialLocale: "en", children: h(Fixture) }) }))));
  assert.equal(calls.length, 0);
  const trigger = document.querySelector<HTMLButtonElement>('button[aria-label="2 unread chats"]')!;
  const dialog = () => document.querySelector('[role="dialog"]');
  const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });
  async function open() {
    await act(() => trigger.click());
    await settle();
  }
  await open();
  assert.deepEqual(opened, []);
  assert.equal(calls.length, 1, dialog()?.textContent ?? "popover did not open");
  assert.deepEqual([...dialog()!.querySelectorAll("li button > span:first-child")].map(e => e.textContent), ["Newer chat", "Older shared chat"]);
  assert.ok(dialog()!.querySelector('[aria-label="Background work"]'));
  await act(() => { dialog()!.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  assert.equal(dialog(), null);
  await settle();
  assert.equal(trigger.textContent, "2");
  await open();
  await act(() => dialog()!.querySelectorAll<HTMLButtonElement>("li button")[1].click());
  await settle();
  assert.deepEqual(opened, [[older, "cody"]]);
  assert.equal(dialog(), null);
});
