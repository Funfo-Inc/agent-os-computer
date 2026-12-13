import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";

import type { ChatConversation } from "@/components/shell/types";
import { WorkspaceFetchProvider } from "@/lib/api/workspace-fetch-context";
import { LocaleProvider } from "@/lib/i18n/context";
import { CodingThreadDetails } from "./coding-thread-details";

/**
 * The chat row's coding details with a worktree on the Mac
 * (docs/mac-coding-folder.md, "Runs that start in a worktree"): its name in
 * the row, its branch (or the commit it is on) in the hover text, and the
 * agent computer's worktrees as they were.
 */
const CHAT = "e479ac71-ccfb-4a92-93a0-62fe529149f2";

async function rendered(locale: "en" | "ja", info: unknown, t: TestContext) {
  const dom = new JSDOM("<main></main>", { url: "http://localhost/hq/chat", pretendToBeVisual: true });
  Object.assign(globalThis, {
    window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement,
    Element: dom.window.Element, Node: dom.window.Node, getComputedStyle: dom.window.getComputedStyle,
    requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
    cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
    // The row is on screen: the details are asked for at once.
    IntersectionObserver: class {
      constructor(private readonly seen: (entries: { isIntersecting: boolean }[]) => void) {}
      observe() { this.seen([{ isIntersecting: true }]); }
      disconnect() {}
    },
    ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const asked: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: string) => {
    asked.push(new URL(input, dom.window.location.href).pathname);
    return Response.json(info);
  });
  const root = createRoot(document.querySelector("main")!);
  t.after(async () => {
    await act(() => root.unmount());
    dom.window.close();
  });
  const thread = { id: CHAT, persisted: true, messages: [], lastMessageAt: "2026-12-05T08:32:00Z" } as unknown as ChatConversation;
  const workspace = h(WorkspaceFetchProvider, {
    value: { workspaceSlug: "hq", viewerUserId: "wei", getAuthHeaders: () => ({}) },
    children: h(CodingThreadDetails, { thread }),
  });
  await act(() => root.render(h(LocaleProvider, { initialLocale: locale, children: workspace })));
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 25)); });
  return { asked, body: document.body };
}

const info = {
  folders: ["/Users/me/Dev/Projects/acme-app"],
  repositories: ["Acme-Inc/acme-agent-os"],
  pullRequests: [{ repository: "Acme-Inc/acme-agent-os", number: 1433, state: "merged" }],
  worktrees: [
    { path: "acme-app-mac-size-copy", branch: "agent-os/mac-size-limit", onMac: true },
    { path: "acme-app-detached", commit: "1bf86b0f1", onMac: true },
    { repository: "Acme-Inc/acme-agent-os", branch: "vm-branch", path: "vm-tree" },
  ],
};

test("a worktree on the Mac shows its name in the row and its branch on hover", async (t) => {
  const { asked, body } = await rendered("en", info, t);
  assert.equal(asked.length, 1);
  assert.match(asked[0]!, new RegExp(`/chat/sessions/${CHAT}/coding-info$`));
  const mac = body.querySelector<HTMLElement>('[aria-label="Worktree: acme-app-mac-size-copy (agent-os/mac-size-limit)"]');
  assert.ok(mac, body.innerHTML);
  // Only the name in the row: the branch is in the hover text, and no path.
  assert.equal(mac.textContent, "acme-app-mac-size-copy");
  assert.equal(mac.tabIndex, 0, "the hover text is reachable from the keyboard");
  const detached = body.querySelector<HTMLElement>('[aria-label="Worktree: acme-app-detached (commit 1bf86b0f1, no branch)"]');
  assert.equal(detached?.textContent, "acme-app-detached");
  // The agent computer's worktree reads as it did.
  const vm = body.querySelector<HTMLElement>('[title="Worktree: vm-tree (vm-branch)"]');
  assert.equal(vm?.textContent, "vm-tree · vm-branch");
  // The rest of the row is unchanged.
  assert.match(body.textContent!, /acme-app/);
  assert.match(body.textContent!, /Acme-Inc\/acme-agent-os/);
  assert.match(body.textContent!, /PR #1433/);
  assert.doesNotMatch(body.innerHTML, /\/Users\/me\/Dev\/Projects\/acme-app-mac-size-copy/);
});

test("the hover text is in the person's language", async (t) => {
  const { body } = await rendered("ja", info, t);
  assert.ok(body.querySelector('[aria-label="作業ツリー：acme-app-mac-size-copy（agent-os/mac-size-limit）"]'), body.innerHTML);
  assert.ok(body.querySelector('[aria-label="作業ツリー：acme-app-detached（コミット 1bf86b0f1、ブランチなし）"]'));
});

test("a chat with no worktree on the Mac shows none", async (t) => {
  const { body } = await rendered("en", { ...info, worktrees: [] }, t);
  assert.equal(body.querySelector('[aria-label^="Worktree:"]'), null);
  assert.match(body.textContent!, /PR #1433/);
});
