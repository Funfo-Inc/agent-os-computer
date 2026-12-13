import { DEFAULT_THREAD_ID } from "@mastra/core/browser";

// --- One set of tabs per conversation -----------------------------------------
//
// An agent has ONE Chromium (browser.ts says why: one profile, one lock), and
// every conversation it is in drives it — a chat, a scheduled task, a Lark
// group, a dispatched run. Upstream's `scope: "shared"` routes all of them
// through the same agent-browser BrowserManager, which holds ONE active-tab
// pointer and ONE snapshot ref map. Two conversations browsing at once
// therefore drove the same page: B's `browser_goto` navigated away from the
// form A was filling, a tab switch in one moved the other, and A's `@e5`
// resolved against B's latest snapshot.
//
// So each conversation (Mastra thread) gets a `ThreadTabs`: its own tabs in
// that one browser, its own active tab, and its own snapshot refs (kept per
// tab, so switching back to a tab keeps the refs taken on it). Logins stay
// shared — same profile, same context — and no second Chromium starts.
// `AgentOsAgentBrowser` hands a thread its `ThreadTabs` wherever upstream asks
// for "the manager" or "the page", so every provider tool acts on the calling
// thread's tab without being rewritten. Tabs that pages open themselves
// (target=_blank, window.open) join the conversation whose page opened them.
//
// Snapshots and ref lookups still run on agent-browser's own code:
// `borrowManager` points the shared manager at one thread's page (and refs)
// for the synchronous part of the call, then puts it back before anything
// else can run. That touches three private fields; `assertBorrowable` checks
// they still exist, so an agent-browser upgrade that renames them fails loudly
// — and its unit test fails first.

/** The slice of a Playwright Page this module needs. */
export type TabPage = {
  url(): string;
  title(): Promise<string>;
  isClosed(): boolean;
  close(options?: { runBeforeUnload?: boolean }): Promise<void>;
  locator(selector: string): unknown;
  on(event: "popup", listener: (popup: TabPage) => void): unknown;
  once(event: "close", listener: () => void): unknown;
};

type RefMap = Record<string, unknown>;

/** The public surface of agent-browser's BrowserManager this module uses. */
export type SharedTabManager = {
  isLaunched(): boolean;
  getContext(): { newPage(): Promise<TabPage> } | null;
  getPages(): TabPage[];
  getSnapshot(options?: unknown): Promise<{ tree?: string; refs?: RefMap }>;
  getLocatorFromRef(ref: string): unknown;
};

/** The private BrowserManager fields `borrowManager` swaps. */
type BorrowedFields = { pages: TabPage[]; activePageIndex: number; refMap: RefMap };

/**
 * Most conversations of ONE agent that keep tabs open at once. A thread's tabs
 * otherwise live as long as the browser, and every conversation that ever
 * browsed would leave a page (a renderer) behind. Past the cap, the
 * least-recently-used idle conversation's tabs are closed when another one
 * opens a tab; it gets a fresh tab on its next browser call. Exported for the
 * unit test.
 */
export const MAX_THREADS_WITH_TABS = 4;

/** The registry key for a thread; runs without one share the default key, as upstream does. */
export function threadKey(threadId?: string | null): string {
  const trimmed = typeof threadId === "string" ? threadId.trim() : "";
  return trimmed || DEFAULT_THREAD_ID;
}

/** The Mastra thread a tool call runs in — the `{ agent }` upstream's tools read. */
export function toolCallThreadId(context: unknown): string | undefined {
  if (!context || typeof context !== "object") return undefined;
  const agent = (context as { agent?: { threadId?: unknown } }).agent;
  return typeof agent?.threadId === "string" ? agent.threadId : undefined;
}

/**
 * Check the shared manager still has the private fields `borrowManager`
 * swaps, and hand them back typed. Exported for the unit test, which runs it
 * against a real BrowserManager so an agent-browser upgrade that renames them
 * is caught before it ships.
 */
export function assertBorrowable(manager: unknown): BorrowedFields {
  const fields = manager as Partial<BorrowedFields> | null;
  if (
    !fields ||
    !Array.isArray(fields.pages) ||
    typeof fields.activePageIndex !== "number" ||
    !fields.refMap ||
    typeof fields.refMap !== "object"
  ) {
    throw new Error(
      "agent-browser's BrowserManager no longer has the pages / activePageIndex / refMap fields that per-conversation tabs borrow (browser-thread-tabs.ts)",
    );
  }
  return fields as BorrowedFields;
}

/**
 * Run `call` with the shared manager pointed at `page` and `refs`, restoring
 * it before returning. Only the SYNCHRONOUS part of `call` sees the swap: that
 * covers all of `getLocatorFromRef`, and the part of `getSnapshot` that picks
 * its page (it reads `getPage()` before its first await). Nothing else can run
 * inside a synchronous section, so concurrent threads never see each other's
 * page. Exported for the unit test.
 */
export function borrowManager<T>(
  manager: SharedTabManager,
  page: TabPage,
  refs: RefMap,
  call: () => T,
): T {
  const fields = assertBorrowable(manager);
  const saved: BorrowedFields = {
    pages: fields.pages,
    activePageIndex: fields.activePageIndex,
    refMap: fields.refMap,
  };
  fields.pages = [page];
  fields.activePageIndex = 0;
  fields.refMap = refs;
  try {
    return call();
  } finally {
    fields.pages = saved.pages;
    fields.activePageIndex = saved.activePageIndex;
    fields.refMap = saved.refMap;
  }
}

/**
 * One conversation's tabs. Implements the parts of agent-browser's
 * BrowserManager that upstream's tools call on "the manager" (snapshot, ref
 * lookup, tab list/new/switch/close, page state), scoped to this thread.
 */
export class ThreadTabs {
  private pages: TabPage[] = [];
  private active = 0;
  /** Snapshot refs per tab: a ref is only meaningful on the page it was taken from. */
  private readonly refs = new WeakMap<TabPage, RefMap>();
  private opening: Promise<TabPage> | null = null;
  lastUsedAt = 0;
  /** Tool calls (or a takeover) currently using these tabs: never evicted while non-zero. */
  holds = 0;

  constructor(
    readonly key: string,
    private readonly registry: ThreadTabRegistry,
  ) {}

  isLaunched(): boolean {
    return this.registry.manager()?.isLaunched() ?? false;
  }

  getContext(): { newPage(): Promise<TabPage> } | null {
    return this.registry.manager()?.getContext() ?? null;
  }

  /** Open tabs, oldest first. */
  getPages(): TabPage[] {
    this.prune();
    return [...this.pages];
  }

  getActiveIndex(): number {
    this.prune();
    return this.active;
  }

  hasPages(): boolean {
    return this.getPages().length > 0;
  }

  /** The active tab. Throws when this thread has none — `ensurePage` opens one. */
  getPage(): TabPage {
    this.prune();
    const page = this.pages[this.active];
    if (!page) {
      throw new Error("This conversation has no browser tab open yet. Call browser_goto to open one.");
    }
    return page;
  }

  /** The active tab, opening this thread's first one if it has none. */
  async ensurePage(): Promise<TabPage> {
    this.touch();
    this.prune();
    const current = this.pages[this.active];
    if (current) return current;
    // Parallel tool calls in one step must not each open a tab.
    this.opening ??= this.registry.openFirstTab(this).finally(() => {
      this.opening = null;
    });
    return this.opening;
  }

  /**
   * Extra agent-browser snapshot options for the call in progress, merged over
   * what upstream asks for — `{ cursor: true }` while `browser_snapshot` runs
   * with `clickable` (AgentOsAgentBrowser.snapshot). Null otherwise.
   */
  snapshotExtras: Record<string, unknown> | null = null;

  async getSnapshot(options?: unknown): Promise<{ tree?: string; refs?: RefMap }> {
    const page = await this.ensurePage();
    const manager = this.registry.requireManager();
    const merged = this.snapshotExtras
      ? { ...((options as Record<string, unknown> | undefined) ?? {}), ...this.snapshotExtras }
      : options;
    const snapshot = await borrowManager(manager, page, {}, () => manager.getSnapshot(merged));
    this.refs.set(page, snapshot.refs ?? {});
    return snapshot;
  }

  getLocatorFromRef(ref: string): unknown {
    this.prune();
    const page = this.pages[this.active];
    const manager = this.registry.manager();
    if (!page || !manager) return null;
    return borrowManager(manager, page, this.refs.get(page) ?? {}, () => manager.getLocatorFromRef(ref));
  }

  /** A ref from this tab's latest snapshot, or else a CSS selector (browser_download uses both). */
  getLocator(selectorOrRef: string): unknown {
    return this.getLocatorFromRef(selectorOrRef) ?? this.getPage().locator(selectorOrRef);
  }

  async listTabs(): Promise<Array<{ index: number; url: string; title: string; active: boolean }>> {
    this.touch();
    const pages = this.getPages();
    return Promise.all(
      pages.map(async (page, index) => ({
        index,
        url: page.url(),
        title: await page.title().catch(() => ""),
        active: index === this.active,
      })),
    );
  }

  async newTab(): Promise<{ index: number; total: number }> {
    this.touch();
    const context = this.registry.requireManager().getContext();
    if (!context) throw new Error("Browser not launched");
    const page = await context.newPage();
    this.adopt(page);
    await this.registry.prepare(this, page);
    await this.registry.enforceCap(this);
    return { index: this.active, total: this.pages.length };
  }

  async switchTo(index: number): Promise<{ index: number; url: string; title: string }> {
    this.touch();
    const pages = this.getPages();
    if (!Number.isInteger(index) || index < 0 || index >= pages.length) {
      throw new Error(
        pages.length
          ? `Invalid tab index: ${index}. This conversation's tabs are 0-${pages.length - 1}.`
          : "This conversation has no browser tabs open yet.",
      );
    }
    this.active = index;
    return { index, url: pages[index]!.url(), title: "" };
  }

  async closeTab(index?: number): Promise<{ closed: number; remaining: number }> {
    this.touch();
    const pages = this.getPages();
    const target = index ?? this.active;
    if (!Number.isInteger(target) || target < 0 || target >= pages.length) {
      throw new Error(`Invalid tab index: ${target}`);
    }
    if (pages.length === 1) {
      throw new Error("Cannot close the last tab. Use browser_close when you are done browsing.");
    }
    const page = pages[target]!;
    this.drop(page);
    await page.close().catch(() => undefined);
    return { closed: target, remaining: this.pages.length };
  }

  /** Close every tab of this thread. Returns how many were open. */
  async closeAll(): Promise<number> {
    const pages = this.getPages();
    for (const page of pages) this.drop(page);
    await Promise.all(pages.map((page) => page.close({ runBeforeUnload: false }).catch(() => undefined)));
    return pages.length;
  }

  /** Make `page` one of this thread's tabs, and the active one. */
  adopt(page: TabPage): void {
    const existing = this.pages.indexOf(page);
    if (existing !== -1) {
      this.active = existing;
      return;
    }
    this.registry.claim(page, this);
    this.pages.push(page);
    this.active = this.pages.length - 1;
    page.once("close", () => this.drop(page));
    // A tab one of our pages opens is ours too, and becomes the active one —
    // what upstream's shared manager does for the whole browser. Playwright
    // reports `noopener` popups to their opener as well.
    page.on("popup", (popup) => {
      this.adopt(popup);
      void this.registry.prepare(this, popup);
    });
  }

  /** Forget the tabs without closing them: the browser they lived in is gone. */
  forget(): void {
    for (const page of this.pages) this.registry.unclaim(page);
    this.pages = [];
    this.active = 0;
  }

  private touch(): void {
    this.lastUsedAt = Date.now();
  }

  private drop(page: TabPage): void {
    const index = this.pages.indexOf(page);
    if (index === -1) return;
    this.pages.splice(index, 1);
    this.registry.unclaim(page);
    if (this.active > index) this.active -= 1;
    if (this.active >= this.pages.length) this.active = Math.max(0, this.pages.length - 1);
  }

  private prune(): void {
    for (const page of [...this.pages]) {
      if (page.isClosed()) this.drop(page);
    }
  }
}

/** Every conversation's tabs in ONE agent's browser. */
export class ThreadTabRegistry {
  private readonly views = new Map<string, ThreadTabs>();
  private readonly owners = new WeakMap<TabPage, ThreadTabs>();
  /** Pages that are no conversation's tab and must never become one: the blank tab parking puts up (browser-park.ts). */
  private readonly reserved = new WeakSet<object>();

  constructor(
    private readonly current: () => SharedTabManager | null,
    private readonly options: {
      maxThreads?: number;
      /** Extra "in use" signal beyond tool calls, e.g. a recording running on that thread's tab. */
      isBusy?: (key: string) => boolean;
      /**
       * A page just became one of a thread's tabs. Awaited, before anything
       * loads in it, for the tabs a thread opens itself; a popup has started
       * loading by the time it joins (browser-mac-reach.ts).
       */
      prepare?: (key: string, page: TabPage) => Promise<void>;
    } = {},
  ) {}

  manager(): SharedTabManager | null {
    return this.current();
  }

  requireManager(): SharedTabManager {
    const manager = this.current();
    if (!manager) throw new Error("Browser not launched");
    return manager;
  }

  /** A thread's tabs, created on first ask (no tab opens until it browses). */
  view(threadId?: string | null): ThreadTabs {
    const key = threadKey(threadId);
    let view = this.views.get(key);
    if (!view) {
      view = new ThreadTabs(key, this);
      this.views.set(key, view);
    }
    return view;
  }

  /** A thread's tabs if it has ever browsed; never creates. */
  peek(threadId?: string | null): ThreadTabs | null {
    return this.views.get(threadKey(threadId)) ?? null;
  }

  /** The thread that browsed most recently and still has a tab open. */
  mostRecent(): ThreadTabs | null {
    let best: ThreadTabs | null = null;
    for (const view of this.views.values()) {
      if (!view.hasPages()) continue;
      if (!best || view.lastUsedAt > best.lastUsedAt) best = view;
    }
    return best;
  }

  /** How many threads other than `threadId` have tabs open. */
  othersWithTabs(threadId?: string | null): number {
    const key = threadKey(threadId);
    let count = 0;
    for (const view of this.views.values()) {
      if (view.key !== key && view.hasPages()) count += 1;
    }
    return count;
  }

  /** Mark a thread's tabs in use (a tool call, a takeover) so eviction keeps off them. Idempotent release. */
  hold(threadId?: string | null): () => void {
    const view = this.view(threadId);
    view.holds += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      view.holds = Math.max(0, view.holds - 1);
    };
  }

  /** The browser closed or relaunched: every tab it had is gone. */
  reset(): void {
    for (const [key, view] of this.views) {
      view.forget();
      if (view.holds === 0) this.views.delete(key);
    }
  }

  /** Every thread's open tabs. */
  allPages(): TabPage[] {
    return [...this.views.values()].flatMap((view) => view.getPages());
  }

  /** The thread `page` is a tab of, or null. */
  keyOf(page: TabPage): string | null {
    return this.owners.get(page)?.key ?? null;
  }

  /** @internal — see `options.prepare`. */
  async prepare(view: ThreadTabs, page: TabPage): Promise<void> {
    await this.options.prepare?.(view.key, page).catch(() => undefined);
  }

  /** Keep `page` out of every conversation's tabs, though it is blank and nobody's. */
  reserve(page: object): void {
    this.reserved.add(page);
  }

  /** @internal — ThreadTabs bookkeeping. */
  claim(page: TabPage, view: ThreadTabs): void {
    this.owners.set(page, view);
  }

  /** @internal */
  unclaim(page: TabPage): void {
    this.owners.delete(page);
  }

  /**
   * Open a thread's first tab. Chromium starts with one blank page nobody has
   * claimed yet; the first thread takes that one rather than leaving it
   * behind as a stray tab. Never a reserved one: the blank tab in front of a
   * parked browser is blank and nobody's too, and is about to be closed.
   */
  async openFirstTab(view: ThreadTabs): Promise<TabPage> {
    const manager = this.requireManager();
    let page = manager.getPages().find(
      (candidate) =>
        !candidate.isClosed() &&
        !this.owners.has(candidate) &&
        !this.reserved.has(candidate) &&
        candidate.url() === "about:blank",
    );
    if (!page) {
      const context = manager.getContext();
      if (!context) throw new Error("Browser not launched");
      page = await context.newPage();
    }
    view.adopt(page);
    await this.prepare(view, page);
    await this.enforceCap(view);
    return page;
  }

  /**
   * Keep at most `maxThreads` threads holding tabs: close the tabs of the
   * least-recently-used idle ones, never `keep`'s and never one mid-call.
   * Soft — when every other thread is busy, it allows going over rather than
   * pulling a page out from under a running call. Runs only after `keep`
   * has its new tab, so the browser never drops to zero pages on the way.
   */
  async enforceCap(keep: ThreadTabs): Promise<void> {
    const max = this.options.maxThreads ?? MAX_THREADS_WITH_TABS;
    // Threads whose tabs are all gone (closed, or closed by the site) and
    // that nothing is using need no entry; `view` makes a new one on demand.
    for (const [key, view] of this.views) {
      if (view !== keep && view.holds === 0 && !view.hasPages()) this.views.delete(key);
    }
    const holding = [...this.views.values()].filter((view) => view.hasPages());
    const excess = holding.length - max;
    if (excess <= 0) return;
    const victims = holding
      .filter((view) => view !== keep && view.holds === 0 && !this.options.isBusy?.(view.key))
      .sort((a, b) => a.lastUsedAt - b.lastUsedAt)
      .slice(0, excess);
    for (const victim of victims) {
      const closed = await victim.closeAll();
      this.views.delete(victim.key);
      console.log(`[browser] closed ${closed} idle tab(s) of conversation ${victim.key} to stay under ${max} conversations with tabs`);
    }
  }
}
