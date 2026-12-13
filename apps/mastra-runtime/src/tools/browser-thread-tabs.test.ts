import assert from "node:assert/strict";
import { test } from "node:test";

import { BrowserManager } from "agent-browser";

import {
  assertBorrowable,
  borrowManager,
  threadKey,
  ThreadTabRegistry,
  toolCallThreadId,
  type SharedTabManager,
  type TabPage,
} from "./browser-thread-tabs";
import { AgentOsAgentBrowser } from "./browser";

// A Playwright page, as far as per-conversation tabs and agent-browser's
// snapshot / ref code touch one. `aria` is what a snapshot of it reads.
class FakePage implements TabPage {
  closed = false;
  currentUrl = "about:blank";
  clicks: string[] = [];
  private readonly listeners = new Map<string, Array<(popup: TabPage) => void>>();

  constructor(
    readonly name: string,
    readonly aria = `- button "${name}"`,
  ) {}

  url(): string {
    return this.currentUrl;
  }
  async title(): Promise<string> {
    return this.name;
  }
  isClosed(): boolean {
    return this.closed;
  }
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.emit("close");
  }
  async goto(url: string): Promise<void> {
    this.currentUrl = url;
  }
  async evaluate(): Promise<unknown> {
    return { scrollY: 0, scrollHeight: 800, viewportHeight: 800 };
  }
  locator(selector: string) {
    return { page: this, selector, ariaSnapshot: async () => this.aria };
  }
  getByRole(role: string, options: { name?: string }) {
    return {
      page: this,
      role,
      name: options?.name,
      click: async () => {
        this.clicks.push(`${role}:${options?.name}`);
      },
    };
  }
  on(event: "popup" | "close", listener: (popup: TabPage) => void): this {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener]);
    return this;
  }
  once(event: "popup" | "close", listener: (popup: TabPage) => void): this {
    const wrapped = (popup: TabPage) => {
      this.listeners.set(event, (this.listeners.get(event) ?? []).filter((l) => l !== wrapped));
      listener(popup);
    };
    return this.on(event, wrapped);
  }
  emit(event: "popup" | "close", popup?: TabPage): void {
    for (const listener of this.listeners.get(event) ?? []) listener(popup ?? this);
  }
}

/**
 * agent-browser's REAL BrowserManager — its snapshot and ref code run for real
 * — with the context and page list stubbed in place of a launched Chromium.
 * `pages` mirrors what its context tracking would hold.
 */
function fakeManager() {
  const manager = new BrowserManager();
  const pages: FakePage[] = [new FakePage("launch")];
  let opened = 0;
  const context = {
    newPage: async () => {
      const page = new FakePage(`tab-${(opened += 1)}`);
      pages.push(page);
      return page;
    },
  };
  Object.assign(manager, {
    isLaunched: () => true,
    getContext: () => context,
    getPages: () => pages.filter((page) => !page.closed),
  });
  return { manager, pages, shared: manager as unknown as SharedTabManager };
}

function registry(options: ConstructorParameters<typeof ThreadTabRegistry>[1] = {}) {
  const fake = fakeManager();
  return { ...fake, tabs: new ThreadTabRegistry(() => fake.shared, options) };
}

test("the first conversation takes Chromium's launch page; the next gets its own tab", async () => {
  const { tabs, pages } = registry();
  const a = await tabs.view("A").ensurePage();
  const b = await tabs.view("B").ensurePage();
  assert.equal(a, pages[0], "the blank launch page is not left behind as a stray tab");
  assert.notEqual(a, b);
  assert.equal(pages.length, 2);
});

test("a reserved blank page (a parked browser's blank tab) never becomes a conversation's tab", async () => {
  const { tabs, pages } = registry();
  // The only blank, unclaimed page is the one parking put up: a new
  // conversation must get its own tab, not the one about to be closed.
  tabs.reserve(pages[0]!);
  const a = await tabs.view("A").ensurePage();
  assert.notEqual(a, pages[0]);
  assert.equal(pages.length, 2);
  assert.equal(tabs.keyOf(pages[0]!), null);
  assert.deepEqual(tabs.allPages(), [a]);
});

test("one conversation's navigation never moves another's tab", async () => {
  const { tabs } = registry();
  const a = (await tabs.view("A").ensurePage()) as FakePage;
  const b = (await tabs.view("B").ensurePage()) as FakePage;
  await b.goto("https://b.example/");
  assert.equal(tabs.view("A").getPage(), a);
  assert.equal(tabs.view("A").getPage().url(), "about:blank");
  assert.equal(tabs.view("B").getPage().url(), "https://b.example/");
});

test("snapshot refs resolve on the conversation (and tab) they were taken on", async () => {
  const { tabs, manager } = registry();
  const a = tabs.view("A");
  const b = tabs.view("B");
  await a.getSnapshot({ interactive: true, compact: true });
  // B snapshots AFTER A: on the old shared manager this replaced A's refs.
  await b.getSnapshot({ interactive: true, compact: true });
  const locator = a.getLocatorFromRef("@e1") as { page: FakePage; name: string };
  assert.equal(locator.page, a.getPage(), "A's ref lands on A's page");
  assert.equal(locator.name, "launch", "…and means what A's snapshot said");
  const other = b.getLocatorFromRef("@e1") as { page: FakePage; name: string };
  assert.equal(other.page, b.getPage());
  assert.equal(other.name, "tab-1");
  // The borrow put the shared manager back as it was.
  const fields = assertBorrowable(manager);
  assert.deepEqual(fields.pages, []);
  assert.equal(fields.activePageIndex, 0);
});

test("snapshot extras ride the call in progress only (browser_snapshot's clickable)", async () => {
  const { tabs, manager } = registry();
  const seen: unknown[] = [];
  const original = manager.getSnapshot.bind(manager);
  Object.assign(manager, {
    getSnapshot: (options?: Parameters<typeof manager.getSnapshot>[0]) => {
      seen.push(options);
      return original({ interactive: true, compact: true });
    },
  });
  const a = tabs.view("A");
  a.snapshotExtras = { cursor: true };
  await a.getSnapshot({ interactive: true, compact: true });
  a.snapshotExtras = null;
  await a.getSnapshot({ interactive: true, compact: true });
  assert.deepEqual(seen, [
    { interactive: true, compact: true, cursor: true },
    { interactive: true, compact: true },
  ]);
});

test("a clickable ref resolves through its CSS selector on the conversation's page", async () => {
  const { tabs, manager } = registry();
  Object.assign(manager, {
    getSnapshot: async () => ({
      tree: '- clickable "11月8日 11:00–11:30" [ref=e1] [cursor:pointer]',
      refs: { e1: { selector: "div.task > div:nth-of-type(2)", role: "clickable", name: "11月8日 11:00–11:30" } },
    }),
  });
  const a = tabs.view("A");
  await a.getSnapshot({ interactive: true, compact: true, cursor: true });
  const locator = a.getLocatorFromRef("@e1") as { page: FakePage; selector: string };
  assert.equal(locator.page, a.getPage());
  assert.equal(locator.selector, "div.task > div:nth-of-type(2)");
});

test("refs are kept per tab: switching back to a tab keeps the refs taken on it", async () => {
  const { tabs } = registry();
  const a = tabs.view("A");
  await a.getSnapshot();
  await a.newTab();
  assert.equal(a.getLocatorFromRef("@e1"), null, "a fresh tab has no snapshot yet");
  await a.switchTo(0);
  assert.equal((a.getLocatorFromRef("@e1") as { name: string }).name, "launch");
});

test("tab list / switch / close only ever see the caller's tabs", async () => {
  const { tabs } = registry();
  const a = tabs.view("A");
  const b = tabs.view("B");
  await a.ensurePage();
  await a.newTab();
  await b.ensurePage();
  assert.equal((await a.listTabs()).length, 2);
  assert.deepEqual(
    (await b.listTabs()).map((tab) => ({ index: tab.index, active: tab.active })),
    [{ index: 0, active: true }],
  );
  await assert.rejects(b.switchTo(1), /Invalid tab index: 1/);
  await a.switchTo(0);
  assert.equal(a.getActiveIndex(), 0);
  await a.closeTab(1);
  assert.equal(a.getPages().length, 1);
  await assert.rejects(a.closeTab(), /Cannot close the last tab/);
  assert.equal(b.getPages().length, 1, "B's tab was never touched");
});

test("a tab a page opens itself joins that page's conversation, as its active tab", async () => {
  const { tabs } = registry();
  const opener = (await tabs.view("A").ensurePage()) as FakePage;
  await tabs.view("B").ensurePage();
  const popup = new FakePage("popup");
  opener.emit("popup", popup);
  assert.equal(tabs.view("A").getPage(), popup);
  assert.equal(tabs.view("A").getPages().length, 2);
  assert.equal(tabs.view("B").getPages().length, 1);
});

test("a tab closed under a conversation drops out and its active index stays valid", async () => {
  const { tabs } = registry();
  const a = tabs.view("A");
  const first = (await a.ensurePage()) as FakePage;
  await a.newTab();
  const second = a.getPage();
  await first.close(); // the site closed it, not the agent
  assert.equal(a.getPages().length, 1);
  assert.equal(a.getActiveIndex(), 0);
  assert.equal(a.getPage(), second);
});

test("parallel calls in a conversation with no tab open exactly one", async () => {
  const { tabs, pages } = registry();
  await tabs.view("A").ensurePage(); // takes the launch page
  const b = tabs.view("B");
  const [one, two] = await Promise.all([b.ensurePage(), b.ensurePage()]);
  assert.equal(one, two);
  assert.equal(pages.length, 2);
});

test("over the cap, the least-recently-used idle conversation's tabs are closed", async () => {
  const { tabs } = registry({ maxThreads: 2 });
  const a = (await tabs.view("A").ensurePage()) as FakePage;
  await new Promise((resolve) => setTimeout(resolve, 2));
  await tabs.view("B").ensurePage();
  await new Promise((resolve) => setTimeout(resolve, 2));
  await tabs.view("C").ensurePage();
  assert.equal(a.closed, true, "A was coldest");
  assert.equal(tabs.peek("A"), null);
  assert.equal(tabs.view("B").hasPages(), true);
  assert.equal(tabs.view("C").hasPages(), true);
});

test("a conversation mid-call, or being filmed, keeps its tabs however cold", async () => {
  let filming = "";
  const { tabs } = registry({ maxThreads: 1, isBusy: (key) => key === filming });
  const a = (await tabs.view("A").ensurePage()) as FakePage;
  const release = tabs.hold("A");
  const b = (await tabs.view("B").ensurePage()) as FakePage;
  assert.equal(a.closed, false, "held: allowed over the cap rather than pulled mid-call");
  release();
  filming = "B";
  await tabs.view("C").ensurePage();
  assert.equal(a.closed, true, "released: A goes");
  assert.equal(b.closed, false, "B is being recorded");
});

test("a relaunch forgets every tab: the next call opens a fresh one", async () => {
  const { tabs } = registry();
  const a = tabs.view("A");
  await a.ensurePage();
  tabs.reset();
  assert.equal(a.hasPages(), false);
  assert.equal(tabs.mostRecent(), null);
});

test("othersWithTabs / mostRecent report across conversations", async () => {
  const { tabs } = registry();
  await tabs.view("A").ensurePage();
  assert.equal(tabs.othersWithTabs("A"), 0);
  await new Promise((resolve) => setTimeout(resolve, 2));
  await tabs.view("B").ensurePage();
  assert.equal(tabs.othersWithTabs("A"), 1);
  assert.equal(tabs.mostRecent()?.key, "B");
  await tabs.view("B").closeAll();
  assert.equal(tabs.othersWithTabs("A"), 0);
});

test("agent-browser's BrowserManager still has the fields a borrow swaps", () => {
  // Fails on the agent-browser upgrade that renames them, before it ships.
  const fields = assertBorrowable(new BrowserManager());
  assert.deepEqual(fields.pages, []);
  assert.equal(fields.activePageIndex, 0);
  assert.deepEqual(fields.refMap, {});
  assert.throws(() => assertBorrowable({}), /no longer has the pages/);
});

test("a borrow restores the shared manager even when the call throws", () => {
  const { manager, shared } = fakeManager();
  const fields = assertBorrowable(manager);
  const before = { pages: fields.pages, refMap: fields.refMap };
  assert.throws(() =>
    borrowManager(shared, new FakePage("x"), { e1: {} }, () => {
      throw new Error("boom");
    }),
  );
  assert.equal(fields.pages, before.pages);
  assert.equal(fields.refMap, before.refMap);
});

test("thread keys: a missing thread shares the default key, as upstream does", () => {
  assert.equal(threadKey("t-1"), "t-1");
  assert.equal(threadKey(" t-1 "), "t-1");
  assert.equal(threadKey(undefined), threadKey(""));
  assert.equal(toolCallThreadId({ agent: { threadId: "t-9" } }), "t-9");
  assert.equal(toolCallThreadId({ agent: {} }), undefined);
  assert.equal(toolCallThreadId(null), undefined);
});

test("upstream's own tool code runs on the calling thread's tab", async () => {
  // The provider's goto / snapshot / click bodies are upstream's; what makes
  // them per-conversation is AgentOsAgentBrowser's getPage / getManagerForThread.
  const fake = fakeManager();
  const provider = new AgentOsAgentBrowser({ scope: "shared", headless: true });
  Object.assign(provider as unknown as object, { sharedManager: fake.manager, status: "ready" });
  type Upstream = {
    goto(input: { url: string }, threadId?: string): Promise<{ success: boolean; url?: string }>;
    snapshot(input: object, threadId?: string): Promise<{ success: boolean; snapshot?: string }>;
    click(input: { ref: string }, threadId?: string): Promise<{ success: boolean }>;
  };
  const upstream = provider as unknown as Upstream;

  assert.equal((await upstream.goto({ url: "https://a.example/" }, "A")).url, "https://a.example/");
  assert.equal((await upstream.goto({ url: "https://b.example/" }, "B")).url, "https://b.example/");
  assert.match((await upstream.snapshot({}, "A")).snapshot ?? "", /launch/);
  assert.match((await upstream.snapshot({}, "B")).snapshot ?? "", /tab-1/);
  assert.equal((await upstream.click({ ref: "@e1" }, "A")).success, true);

  const [launch, tab1] = fake.pages;
  assert.deepEqual(launch!.clicks, ["button:launch"], "A's click hit A's page");
  assert.deepEqual(tab1!.clicks, []);
  assert.equal(launch!.url(), "https://a.example/");
  assert.equal(tab1!.url(), "https://b.example/");
  assert.equal(await provider.getCurrentUrl("A"), "https://a.example/");
  assert.equal(await provider.getCurrentUrl("C"), null, "a thread that never browsed has no URL, and gets no tab");
  assert.equal(fake.pages.length, 2);
});
