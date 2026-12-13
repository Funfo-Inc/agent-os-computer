import { isLoopbackHost } from "../browser-loopback.js";

/**
 * Servers on the person's Mac, from the agent's browser, only in chats that
 * are theirs.
 *
 * In the Mac app the agent's browser sends `localhost` through a proxy that
 * reaches a dev server running on the Mac from a folder the person picked for
 * the agent (browser-loopback.ts). Working in such a folder is allowed only
 * in a turn that acts for the person at this Mac (mac-folder.ts,
 * `turnActsForThePerson`): never for a chat app's message, a visitor or
 * another product's conversation. The browser follows the same rule. A
 * conversation in which such a turn used the browser is closed to the Mac
 * from then on: its pages reach `localhost` only for programs the agent runs
 * in its own sandbox here, and nothing else there, neither the Mac nor this
 * agent computer's other ports.
 *
 * Why on the pages and not in the proxy: every conversation's tabs live in
 * the agent's one Chromium, and a connection to the proxy does not say which
 * tab made it. The browser's request interception does say which page asks:
 *
 *   - Web requests, for every page of the browser (`context.route`) while a
 *     closed conversation has tabs or is taking a step. A popup is placed by
 *     the tab that opened it, as Chromium reports it even for a `noopener`
 *     popup, whose opener the page itself is not told. Its very first page is
 *     asked for before there is a page to place (Playwright cannot name one
 *     yet), so that load goes through, and once the popup joins a closed
 *     conversation (`prepare`, before the agent's next step can look at it)
 *     a popup at `localhost` is loaded again, which is then refused. A
 *     request no page owns (a service worker's own), or from a page nobody
 *     can place, is refused.
 *   - WebSockets, on the closed conversation's own tabs (`page.routeWebSocket`;
 *     a context's WebSocket route does not say which page opened the socket).
 *
 * Routing has a cost: every request of the browser passes through this
 * process, and Chromium's cache is off meanwhile. So it is on only while a
 * closed conversation needs it, and the person's own chats otherwise run as
 * before. Nothing here runs where there is no proxy (the cloud): there is no
 * Mac to keep a page from.
 */

/** The slices of Playwright's objects this module uses. */
export type ReachRequest = {
  url(): string;
  isNavigationRequest(): boolean;
  /**
   * Throws for a request no page owns: a service worker's own, or the first
   * page of a new tab, asked for before the tab is a page.
   */
  frame(): { page(): ReachPage };
  serviceWorker(): unknown;
};
export type ReachRoute = {
  request(): ReachRequest;
  fallback(): Promise<void>;
  fulfill(options: { status: number; contentType: string; body: string }): Promise<void>;
  abort(errorCode?: string): Promise<void>;
};
export type ReachWebSocket = {
  url(): string;
  connectToServer(): unknown;
  close(options?: { code?: number; reason?: string }): Promise<void>;
};
export type ReachPage = {
  url(): string;
  reload(): Promise<unknown>;
  opener(): Promise<ReachPage | null>;
  routeWebSocket(url: (url: URL) => boolean, handler: (ws: ReachWebSocket) => unknown): Promise<void>;
};
type UrlMatch = (url: URL) => boolean;
type RouteHandler = (route: ReachRoute) => unknown;
export type ReachCdpSession = {
  send(method: "Target.getTargetInfo"): Promise<{ targetInfo: { targetId: string; openerId?: string } }>;
  detach(): Promise<void>;
};
export type ReachContext = {
  route(url: UrlMatch, handler: RouteHandler): Promise<void>;
  unroute(url: UrlMatch, handler?: RouteHandler): Promise<void>;
  newCDPSession(page: ReachPage): Promise<ReachCdpSession>;
};

/** Whether `agent` runs a program in its own sandbox on `port` (preview-ports.ts). */
export type OwnProgram = (agent: string, port: number) => Promise<boolean>;

export type MacReach = {
  /**
   * A browser step of a turn in conversation `key` begins. A turn that does
   * not act for the person closes the conversation to the Mac, for good.
   * Returns what to call when the step is over.
   */
  enter(key: string, actsForThePerson: boolean): Promise<() => Promise<void>>;
  /** Whether conversation `key` is closed to the Mac. */
  isClosed(key: string): boolean;
  /** A new tab of conversation `key`, before anything is loaded in it. */
  prepare(key: string, page: ReachPage): Promise<void>;
  /** The browser launched or closed: routes and tabs are those of the new one. */
  relaunched(): Promise<void>;
};

/** What a closed conversation's page shows at a `localhost` address it may not open. */
export const MAC_REACH_REFUSED_PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Not opened in this chat</title></head>
<body style="font-family: system-ui, sans-serif; max-width: 40rem; margin: 3rem auto; line-height: 1.5">
<h1 style="font-size: 1.25rem">Not opened in this chat</h1>
<p>This chat did not come from the person at this Mac in the Agent OS app (it came from a chat app, a visitor or another product). Here, <code>localhost</code> opens only programs this agent runs in its own agent computer: not servers on the person's Mac, and not the agent computer's other ports.</p>
<p>Servers on the Mac open in the agent's browser in a chat the person started in the Agent OS app.</p>
</body></html>`;

const SOCKET_REFUSED = "not opened in this chat: it did not come from the person at this Mac";

/** The port a web or WebSocket address goes to. */
export function portOf(url: URL): number {
  if (url.port) return Number(url.port);
  return url.protocol === "https:" || url.protocol === "wss:" ? 443 : 80;
}

const loopback: UrlMatch = (url) => isLoopbackHost(url.hostname);

export function createMacReach(options: {
  agent: string;
  /** Null where there is no proxy to the Mac: nothing to guard. */
  ownProgram: () => OwnProgram | null;
  /** The browser's context while it runs. */
  context: () => ReachContext | null;
  /** The conversation `page` is a tab of, or null. */
  conversationOf: (page: ReachPage) => string | null;
  /** Every conversation's tabs, to find the one that opened a popup. */
  allTabs: () => ReachPage[];
  /** Conversation `key`'s tabs. */
  tabsOf: (key: string) => ReachPage[];
  now?: () => number;
  log?: (line: string) => void;
}): MacReach {
  const now = options.now ?? Date.now;
  const log = options.log ?? ((line: string) => console.warn(line));
  const closed = new Set<string>();
  const stepping = new Map<string, number>();
  const guarded = new WeakSet<ReachPage>();
  const logged = new Map<number, number>();
  let routed: ReachContext | null = null;

  const refused = (port: number) => {
    if ((logged.get(port) ?? 0) > now()) return;
    logged.set(port, now() + 60_000);
    log(`[browser-mac-reach] kept ${options.agent}'s browser off localhost:${port} in a chat that is not the person's`);
  };

  const ownThere = async (url: URL): Promise<boolean> => {
    const own = options.ownProgram();
    return own ? own(options.agent, portOf(url)).catch(() => false) : false;
  };

  /** Chromium's id for a page's tab, and the tab that opened it; null when it cannot say. */
  const targets = new WeakMap<ReachPage, { targetId: string; openerId?: string }>();
  const target = async (page: ReachPage) => {
    const known = targets.get(page);
    if (known) return known;
    const context = options.context();
    if (!context) return null;
    try {
      const session = await context.newCDPSession(page);
      try {
        const { targetInfo } = await session.send("Target.getTargetInfo");
        const info = { targetId: targetInfo.targetId, openerId: targetInfo.openerId };
        targets.set(page, info);
        return info;
      } finally {
        await session.detach().catch(() => undefined);
      }
    } catch {
      return null;
    }
  };

  /** The conversation a page belongs to: its own, or for a popup not claimed yet, the one of the tab that opened it. */
  const whose = async (first: ReachPage): Promise<string | null> => {
    let page: ReachPage | null = first;
    for (let hop = 0; page && hop < 4; hop += 1) {
      const key = options.conversationOf(page);
      if (key !== null) return key;
      const opener: ReachPage | null = await page.opener().catch(() => null);
      if (opener) {
        page = opener;
        continue;
      }
      // A `noopener` popup: the page is not told who opened it, Chromium is.
      const openerId = (await target(page))?.openerId;
      if (!openerId) return null;
      page = null;
      for (const tab of options.allTabs()) {
        if ((await target(tab))?.targetId === openerId) {
          page = tab;
          break;
        }
      }
    }
    return null;
  };

  const route: RouteHandler = async (route) => {
    const request = route.request();
    let url: URL;
    try {
      url = new URL(request.url());
    } catch {
      return route.fallback();
    }
    let page: ReachPage | null = null;
    try {
      page = request.frame().page();
    } catch {
      // A new tab's first page: whose it is shows once it joins a
      // conversation, and `prepare` loads it again then if it must not stay.
      if (request.isNavigationRequest() && !request.serviceWorker()) return route.fallback();
      // Otherwise a service worker's own request: no page, so no conversation to go by.
    }
    const key = page ? await whose(page) : null;
    if (key !== null && !closed.has(key)) return route.fallback();
    if (await ownThere(url)) return route.fallback();
    refused(portOf(url));
    if (request.isNavigationRequest()) {
      return route.fulfill({ status: 403, contentType: "text/html; charset=utf-8", body: MAC_REACH_REFUSED_PAGE });
    }
    return route.abort("blockedbyclient");
  };

  const guardSockets = async (page: ReachPage) => {
    if (guarded.has(page)) return;
    guarded.add(page);
    try {
      await page.routeWebSocket(loopback, async (ws) => {
        let url: URL | null = null;
        try {
          url = new URL(ws.url());
        } catch {
          // Closed below.
        }
        if (url && (await ownThere(url))) {
          ws.connectToServer();
          return;
        }
        if (url) refused(portOf(url));
        await ws.close({ code: 1008, reason: SOCKET_REFUSED }).catch(() => undefined);
      });
    } catch {
      // The page closed meanwhile.
      guarded.delete(page);
    }
  };

  const needed = () =>
    [...closed].some((key) => (stepping.get(key) ?? 0) > 0 || options.tabsOf(key).length > 0);

  const apply = async () => {
    const context = options.ownProgram() ? options.context() : null;
    if (!context) {
      routed = null;
      return;
    }
    if (needed()) {
      if (routed !== context) {
        await context.route(loopback, route);
        routed = context;
      }
      for (const key of closed) {
        for (const page of options.tabsOf(key)) await guardSockets(page);
      }
    } else if (routed === context) {
      routed = null;
      await context.unroute(loopback, route).catch(() => undefined);
    }
  };
  // One change at a time: two steps starting together must not route twice.
  let queue: Promise<void> = Promise.resolve();
  const sync = () => {
    queue = queue.then(apply, apply).catch(() => undefined);
    return queue;
  };

  return {
    async enter(key, actsForThePerson) {
      if (!options.ownProgram()) return async () => undefined;
      if (!actsForThePerson) closed.add(key);
      if (!closed.has(key)) {
        // The person's own step: the routes may no longer be needed.
        if (routed) await sync();
        return async () => undefined;
      }
      stepping.set(key, (stepping.get(key) ?? 0) + 1);
      await sync();
      let left = false;
      return async () => {
        if (left) return;
        left = true;
        stepping.set(key, Math.max(0, (stepping.get(key) ?? 1) - 1));
        await sync();
      };
    },
    isClosed: (key) => closed.has(key),
    async prepare(key, page) {
      if (!closed.has(key) || !options.ownProgram()) return;
      // A popup's first page loaded before anyone could say whose it was.
      let url: URL | null = null;
      try {
        url = new URL(page.url());
      } catch {
        // about:blank and the like: nothing loaded from anywhere.
      }
      if (url && loopback(url) && !(await ownThere(url))) await page.reload().catch(() => undefined);
      await guardSockets(page);
    },
    async relaunched() {
      routed = null;
      await sync();
    },
  };
}
