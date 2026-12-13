import assert from "node:assert/strict";
import { test } from "node:test";

import {
  createMacReach,
  MAC_REACH_REFUSED_PAGE,
  portOf,
  type ReachContext,
  type ReachPage,
  type ReachRoute,
  type ReachWebSocket,
} from "./browser-mac-reach";

// A server on the person's Mac opens in the agent's browser only in chats
// whose turns act for that person. What must hold: their own chats are never
// slowed or refused, a chat from a chat app reaches only the agent's own
// programs, a popup is judged by the chat that opened it, and nothing is
// routed where there is no Mac.

type Handler = (route: ReachRoute) => unknown;
type SocketHandler = (ws: ReachWebSocket) => unknown;

function fakePage(opener: ReachPage | null = null, address = "about:blank") {
  const page = {
    sockets: [] as SocketHandler[],
    reloads: 0,
    url: () => address,
    reload: async () => {
      page.reloads += 1;
    },
    opener: async () => opener,
    routeWebSocket: async (_url: (url: URL) => boolean, handler: SocketHandler) => {
      page.sockets.push(handler);
    },
  };
  return page;
}
type FakePage = ReturnType<typeof fakePage>;

/** Chromium's ids: each tab's own, and the tab that opened it (set for a `noopener` popup too). */
const targetInfo = new Map<ReachPage, { targetId: string; openerId?: string }>();

function fakeContext() {
  const context = {
    routes: [] as Array<{ match: (url: URL) => boolean; handler: Handler }>,
    newCDPSession: async (page: ReachPage) => ({
      send: async () => ({ targetInfo: targetInfo.get(page) ?? { targetId: "unknown" } }),
      detach: async () => undefined,
    }),
    route: async (match: (url: URL) => boolean, handler: Handler) => {
      context.routes.push({ match, handler });
    },
    unroute: async (match: (url: URL) => boolean) => {
      context.routes = context.routes.filter((route) => route.match !== match);
    },
  };
  return context;
}

/** What one request comes to: let through, a page saying no, or aborted. */
/** `page` null: a service worker's own request; "new tab": the first page of a tab that is not a page yet. */
async function load(
  context: ReturnType<typeof fakeContext>,
  address: string,
  page: ReachPage | null | "new tab",
  navigation = true,
): Promise<"through" | "refused page" | "aborted"> {
  const url = new URL(address);
  const route = context.routes.find((candidate) => candidate.match(url));
  if (!route) return "through";
  let outcome: "through" | "refused page" | "aborted" = "through";
  await route.handler({
    request: () => ({
      url: () => address,
      isNavigationRequest: () => navigation,
      frame: () => {
        if (!page) throw new Error("Service Worker requests do not have an associated frame.");
        if (page === "new tab") throw new Error("Frame for this navigation request is not available");
        return { page: () => page };
      },
      serviceWorker: () => (page === null ? {} : null),
    }),
    fallback: async () => {
      outcome = "through";
    },
    fulfill: async (options) => {
      assert.equal(options.status, 403);
      assert.equal(options.body, MAC_REACH_REFUSED_PAGE);
      outcome = "refused page";
    },
    abort: async (code) => {
      assert.equal(code, "blockedbyclient");
      outcome = "aborted";
    },
  });
  return outcome;
}

function setup(options: { mac?: boolean } = {}) {
  const context = fakeContext();
  const tabs = new Map<string, FakePage[]>();
  const owner = new Map<ReachPage, string>();
  const logs: string[] = [];
  let running = true;
  const reach = createMacReach({
    agent: "cody",
    // The agent's own sandbox program listens on 5173, nothing else of its own.
    ownProgram: () => (options.mac === false ? null : async (agent, port) => agent === "cody" && port === 5173),
    context: () => (running ? (context as ReachContext) : null),
    conversationOf: (page) => owner.get(page) ?? null,
    allTabs: () => [...tabs.values()].flat(),
    tabsOf: (key) => tabs.get(key) ?? [],
    log: (line) => logs.push(line),
  });
  const open = (key: string, page = fakePage()) => {
    tabs.set(key, [...(tabs.get(key) ?? []), page]);
    owner.set(page, key);
    return page;
  };
  const close = (key: string) => {
    for (const page of tabs.get(key) ?? []) owner.delete(page);
    tabs.delete(key);
  };
  return { context, reach, open, close, logs, stop: () => (running = false) };
}

test("the person's own chats route nothing at all", async () => {
  const { context, reach, open } = setup();
  const leave = await reach.enter("web-chat", true);
  open("web-chat");
  await leave();
  assert.equal(context.routes.length, 0, "no request of theirs passes through here, and the cache stays on");
  assert.equal(reach.isClosed("web-chat"), false);
});

test("a chat from a chat app reaches its own programs, and nothing else at localhost", async () => {
  const { context, reach, open, logs } = setup();
  const leave = await reach.enter("slack-thread", false);
  assert.equal(context.routes.length, 1, "routed before the step loads anything");
  const page = open("slack-thread");
  assert.equal(await load(context, "http://localhost:3000/", page), "refused page", "the Mac's dev server");
  assert.equal(await load(context, "http://127.0.0.1:3000/api/data", page, false), "aborted", "a request from the page");
  assert.equal(await load(context, "http://[::1]:8080/", page), "refused page", "this computer's other ports too");
  assert.equal(await load(context, "http://localhost:5173/", page), "through", "the agent's own program");
  assert.equal(await load(context, "https://example.com/", page), "through", "the web is not touched");
  assert.equal(logs.length, 2, "said once per port: 3000 and 8080");
  await leave();
});

test("while a closed chat has tabs, the person's chats still reach the Mac", async () => {
  const { context, reach, open } = setup();
  const theirs = open("web-chat");
  const leave = await reach.enter("slack-thread", false);
  open("slack-thread");
  await leave();
  assert.equal(context.routes.length, 1);
  assert.equal(await load(context, "http://localhost:3000/", theirs), "through");
});

test("closed is for good: a later step in that chat that looks like the person's does not reopen it", async () => {
  const { context, reach, open } = setup();
  await (await reach.enter("slack-thread", false))();
  const leave = await reach.enter("slack-thread", true);
  const page = open("slack-thread");
  assert.equal(reach.isClosed("slack-thread"), true);
  assert.equal(await load(context, "http://localhost:3000/", page), "refused page");
  await leave();
});

test("a popup is judged by the chat that opened it, before it is anyone's tab", async () => {
  const { context, reach, open } = setup();
  const leave = await reach.enter("slack-thread", false);
  const opener = open("slack-thread");
  await leave();
  assert.equal(await load(context, "http://localhost:3000/", fakePage(opener)), "refused page");
  const theirs = open("web-chat");
  assert.equal(await load(context, "http://localhost:3000/", fakePage(theirs)), "through");
});

test("a no-opener popup is placed by the tab Chromium says opened it", async () => {
  const { context, reach, open } = setup();
  const leave = await reach.enter("slack-thread", false);
  const closedTab = open("slack-thread");
  const theirTab = open("web-chat");
  targetInfo.set(closedTab, { targetId: "T-slack" });
  targetInfo.set(theirTab, { targetId: "T-web" });
  await leave();
  // `opener()` says nothing for these: the page is not told who opened it.
  const fromTheirs = fakePage();
  targetInfo.set(fromTheirs, { targetId: "T-pop-1", openerId: "T-web" });
  assert.equal(await load(context, "http://localhost:3000/", fromTheirs), "through");
  const fromClosed = fakePage();
  targetInfo.set(fromClosed, { targetId: "T-pop-2", openerId: "T-slack" });
  assert.equal(await load(context, "http://localhost:3000/", fromClosed), "refused page");
  const fromGone = fakePage();
  targetInfo.set(fromGone, { targetId: "T-pop-3", openerId: "T-closed-since" });
  assert.equal(await load(context, "http://localhost:3000/", fromGone), "refused page", "an opener nobody has any more");
});

test("a new tab's first page goes through, and is loaded again once it joins a closed chat", async () => {
  const { context, reach, open } = setup();
  const leave = await reach.enter("slack-thread", false);
  open("slack-thread");
  await leave();
  assert.equal(await load(context, "http://localhost:3000/", "new tab"), "through", "no page yet to say whose it is");
  // It joins the Slack chat at that address: loaded again, now refused.
  const popup = open("slack-thread", fakePage(null, "http://localhost:3000/"));
  await reach.prepare("slack-thread", popup);
  assert.equal(popup.reloads, 1);
  // One at its own program, or at a web address, is left as it is.
  const own = open("slack-thread", fakePage(null, "http://localhost:5173/"));
  await reach.prepare("slack-thread", own);
  const web = open("slack-thread", fakePage(null, "https://example.com/"));
  await reach.prepare("slack-thread", web);
  assert.equal(own.reloads + web.reloads, 0);
  // The person's popups are never loaded again.
  const theirs = open("web-chat", fakePage(null, "http://localhost:3000/"));
  await reach.prepare("web-chat", theirs);
  assert.equal(theirs.reloads, 0);
});

test("a request no page owns, or from a page nobody can place, is refused while routed", async () => {
  const { context, reach, open } = setup();
  const leave = await reach.enter("slack-thread", false);
  open("slack-thread");
  await leave();
  assert.equal(await load(context, "http://localhost:3000/sw.js", null, false), "aborted", "a service worker's own");
  assert.equal(await load(context, "http://localhost:3000/", fakePage()), "refused page", "no chat, no opener");
  assert.equal(await load(context, "http://localhost:5173/", null, false), "through", "its own program still");
});

test("the routes go once no closed chat has a tab or a step going", async () => {
  const { context, reach, open, close } = setup();
  const step = await reach.enter("slack-thread", false);
  open("slack-thread");
  await step();
  assert.equal(context.routes.length, 1, "its tab is still open after the step");
  close("slack-thread");
  // The next step of any chat notices.
  await (await reach.enter("web-chat", true))();
  assert.equal(context.routes.length, 0);
  // A new step in the closed chat routes again before it loads anything.
  const leave = await reach.enter("slack-thread", true);
  assert.equal(context.routes.length, 1);
  await leave();
});

test("two steps starting together route once", async () => {
  const { context, reach } = setup();
  const [a, b] = await Promise.all([reach.enter("slack-thread", false), reach.enter("line-chat", false)]);
  assert.equal(context.routes.length, 1);
  await Promise.all([a(), b()]);
});

test("WebSockets: a closed chat's tabs get a guard, its own program's socket goes through", async () => {
  const { reach, open } = setup();
  const leave = await reach.enter("slack-thread", false);
  const page = open("slack-thread");
  await reach.prepare("slack-thread", page);
  await reach.prepare("slack-thread", page);
  assert.equal(page.sockets.length, 1, "one guard per tab");
  const socket = (address: string) => {
    const seen = { connected: false, closed: null as null | { code?: number; reason?: string } };
    return {
      seen,
      ws: {
        url: () => address,
        connectToServer: () => {
          seen.connected = true;
        },
        close: async (options?: { code?: number; reason?: string }) => {
          seen.closed = options ?? {};
        },
      },
    };
  };
  const mac = socket("ws://localhost:3000/_next/webpack-hmr");
  await page.sockets[0]!(mac.ws);
  assert.equal(mac.seen.connected, false);
  assert.equal(mac.seen.closed?.code, 1008);
  const own = socket("ws://localhost:5173/");
  await page.sockets[0]!(own.ws);
  assert.equal(own.seen.connected, true);
  assert.equal(own.seen.closed, null);

  const theirs = open("web-chat");
  await reach.prepare("web-chat", theirs);
  assert.equal(theirs.sockets.length, 0, "the person's tabs are left alone");
  await leave();
});

test("a closed chat's tabs that were open before it closed get the socket guard too", async () => {
  const { reach, open } = setup();
  const page = open("slack-thread");
  await (await reach.enter("slack-thread", false))();
  assert.equal(page.sockets.length, 1);
});

test("a relaunched browser is routed again for a chat closed before", async () => {
  const { context, reach } = setup();
  const leave = await reach.enter("slack-thread", false);
  assert.equal(context.routes.length, 1);
  // Chromium closed and a new one started while the step was going.
  context.routes = [];
  await reach.relaunched();
  assert.equal(context.routes.length, 1);
  await leave();
});

test("with no Mac to reach (the cloud), nothing is closed or routed", async () => {
  const { context, reach, open } = setup({ mac: false });
  const leave = await reach.enter("slack-thread", false);
  const page = open("slack-thread");
  await reach.prepare("slack-thread", page);
  await leave();
  assert.equal(context.routes.length, 0);
  assert.equal(page.sockets.length, 0);
  assert.equal(reach.isClosed("slack-thread"), false);
});

test("with no browser running, a step waits for nothing and routes at launch", async () => {
  const { context, reach, stop } = setup();
  stop();
  const leave = await reach.enter("slack-thread", false);
  assert.equal(context.routes.length, 0);
  await leave();
});

test("the port of an address", () => {
  assert.equal(portOf(new URL("http://localhost:3000/")), 3000);
  assert.equal(portOf(new URL("http://localhost/")), 80);
  assert.equal(portOf(new URL("https://localhost/")), 443);
  assert.equal(portOf(new URL("ws://localhost/")), 80);
  assert.equal(portOf(new URL("wss://localhost/")), 443);
});
