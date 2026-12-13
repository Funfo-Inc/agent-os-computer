import assert from "node:assert/strict";
import { test } from "node:test";

import {
  activeBrowserTakeovers,
  applyTakeoverInput,
  browsersInPersonsHands,
  notePersonUsedBrowser,
  paceFrames,
  pictureSender,
  watchPicture,
  type FrameClock,
  attachBrowserTakeover,
  DEFAULT_TAKEOVER_PICTURE,
  fitPicture,
  isBlankTakeoverPage,
  normalizeTakeoverKey,
  parseTakeoverInput,
  runBrowserTakeover,
  runBrowserWatch,
  takeoverPicture,
  takeoverStartUrl,
  TAKEOVER_LIMITS,
  type BrowserWatch,
  type PageShaper,
  type TakeoverBrowserHold,
  type TakeoverContextLike,
  type TakeoverPageLike,
  type TakeoverSocketLike,
} from "./browser-takeover";

// The session is exercised against fakes of the three things it touches — the
// Playwright page, its CDP session, and the socket — so the wiring (frames
// acked and forwarded, input applied in order, popups followed, every exit
// path releasing the browser) is asserted without a Chromium.

const VIEWPORT = { width: 1280, height: 800 };

type Listener = (...args: never[]) => void;

class FakeEmitter {
  listeners = new Map<string, Set<Listener>>();
  on(event: string, handler: Listener): void {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event)!.add(handler);
  }
  off(event: string, handler: Listener): void {
    this.listeners.get(event)?.delete(handler);
  }
  emit(event: string, ...args: unknown[]): void {
    for (const handler of [...(this.listeners.get(event) ?? [])]) {
      (handler as (...a: unknown[]) => void)(...args);
    }
  }
  count(event: string): number {
    return this.listeners.get(event)?.size ?? 0;
  }
}

class FakeCdp extends FakeEmitter {
  sent: Array<{ method: string; params?: Record<string, unknown> }> = [];
  detached = false;
  async send(method: string, params?: Record<string, unknown>): Promise<unknown> {
    this.sent.push({ method, params });
    return {};
  }
  async detach(): Promise<void> {
    this.detached = true;
  }
  frame(data: string, sessionId = 1): void {
    this.emit("Page.screencastFrame", { data, sessionId });
  }
}

class FakeContext extends FakeEmitter implements TakeoverContextLike {
  cdps: FakeCdp[] = [];
  async newCDPSession(): Promise<unknown> {
    const cdp = new FakeCdp();
    this.cdps.push(cdp);
    return cdp;
  }
}

class FakePage extends FakeEmitter implements TakeoverPageLike {
  closed = false;
  actions: string[] = [];
  /** The page's size, as the browser has it. */
  size = { width: 1280, height: 800 };
  viewportSize(): { width: number; height: number } {
    return this.size;
  }
  constructor(
    private ctx: FakeContext,
    private currentUrl = "https://example.test/login",
    private currentTitle = "Login",
  ) {
    super();
  }
  url(): string {
    return this.currentUrl;
  }
  async title(): Promise<string> {
    return this.currentTitle;
  }
  isClosed(): boolean {
    return this.closed;
  }
  context(): TakeoverContextLike {
    return this.ctx;
  }
  mouse = {
    move: async (x: number, y: number) => void this.actions.push(`move ${x},${y}`),
    down: async (o?: { button?: string; clickCount?: number }) =>
      void this.actions.push(`down ${o?.button}x${o?.clickCount}`),
    up: async (o?: { button?: string; clickCount?: number }) =>
      void this.actions.push(`up ${o?.button}x${o?.clickCount}`),
    wheel: async (dx: number, dy: number) => void this.actions.push(`wheel ${dx},${dy}`),
  };
  keyboard = {
    press: async (key: string) => void this.actions.push(`press ${key}`),
    insertText: async (text: string) => void this.actions.push(`text ${text}`),
  };
  goBack = async () => void this.actions.push("back");
  goForward = async () => void this.actions.push("forward");
  reload = async () => void this.actions.push("reload");
  goto = async (url: string) => void this.actions.push(`goto ${url}`);
  navigate(url: string, title: string): void {
    this.currentUrl = url;
    this.currentTitle = title;
    this.emit("framenavigated", { parentFrame: () => null });
  }
  close(): void {
    this.closed = true;
    this.emit("close");
  }
}

class FakeSocket extends FakeEmitter implements TakeoverSocketLike {
  sent: Array<Record<string, unknown>> = [];
  closed: { code?: number; reason?: string } | null = null;
  bufferedAmount = 0;
  pings = 0;
  terminated = 0;
  /** Whether a ping is answered — a dead peer simply never pongs. */
  answersPings = true;
  /** Frames that arrived as pictures (bytes), not as text. */
  pictures: Uint8Array[] = [];
  send(data: string | Uint8Array): void {
    if (typeof data === "string") this.sent.push(JSON.parse(data) as Record<string, unknown>);
    else this.pictures.push(data);
  }
  close(code?: number, reason?: string): void {
    this.closed = { code, reason };
  }
  ping(): void {
    this.pings += 1;
    if (this.answersPings) this.emit("pong");
  }
  terminate(): void {
    this.terminated += 1;
  }
  message(payload: unknown): void {
    this.emit("message", JSON.stringify(payload));
  }
  types(): string[] {
    return this.sent.map((m) => String(m.type));
  }
}

function hold(page: FakePage, fallback: () => FakePage | null = () => null) {
  let released = 0;
  const h: TakeoverBrowserHold & { released(): number } = {
    page,
    viewport: VIEWPORT,
    fallbackPage: fallback,
    release: () => {
      released += 1;
    },
    released: () => released,
  };
  return h;
}

const tick = () => new Promise((r) => setTimeout(r, 0));

// ---------------------------------------------------------------------------
// Where the runtime will point a browser
// ---------------------------------------------------------------------------

test("a page with nothing loaded counts as blank", () => {
  for (const url of ["", "   ", "about:blank", "chrome://newtab/", null, undefined]) {
    assert.equal(isBlankTakeoverPage(url), true, String(url));
  }
  for (const url of ["https://login.jp.mercari.com/signin", "http://localhost:3000/"]) {
    assert.equal(isBlankTakeoverPage(url), false, url);
  }
});

test("only http(s) pages may be opened by the runtime itself", () => {
  assert.equal(
    takeoverStartUrl("https://login.jp.mercari.com/signin"),
    "https://login.jp.mercari.com/signin",
  );
  assert.equal(takeoverStartUrl("  http://example.test/a  "), "http://example.test/a");
  // The person at the controls can browse anywhere by hand; the runtime should
  // still never type a local path into its own browser on their say-so.
  for (const url of [
    "file:///etc/passwd",
    "chrome://settings",
    "data:text/html,<h1>x</h1>",
    "javascript:alert(1)",
    "not a url",
    "",
    null,
    undefined,
    `https://example.test/${"x".repeat(2100)}`,
  ]) {
    assert.equal(takeoverStartUrl(url), null, String(url));
  }
});

// ---------------------------------------------------------------------------
// Input validation
// ---------------------------------------------------------------------------

test("named keys pass, printable keys without a modifier are not keys (they arrive as text)", () => {
  assert.equal(normalizeTakeoverKey({ key: "Enter" }), "Enter");
  assert.equal(normalizeTakeoverKey({ key: "Tab", shift: true }), "Shift+Tab");
  assert.equal(normalizeTakeoverKey({ key: " " }), "Space");
  assert.equal(normalizeTakeoverKey({ key: "a" }), null);
  assert.equal(normalizeTakeoverKey({ key: "あ" }), null);
  assert.equal(normalizeTakeoverKey({ key: "Unidentified" }), null);
});

test("Meta chords become Control chords (the remote Chromium is Linux)", () => {
  assert.equal(normalizeTakeoverKey({ key: "a", meta: true }), "Control+a");
  assert.equal(normalizeTakeoverKey({ key: "z", ctrl: true, shift: true }), "Control+Shift+z");
  // Alt is a menu accelerator on Linux; never forwarded.
  assert.equal(normalizeTakeoverKey({ key: "Enter", alt: true }), null);
});

test("the chord allowlist is exactly what the live view sends — no wider", () => {
  // The runtime is the authoritative gate: a hand-rolled socket must not get a
  // broader set than the UI offers just by asking.
  for (const key of ["a", "z", "y"]) {
    assert.equal(normalizeTakeoverKey({ key, ctrl: true }), `Control+${key}`);
  }
  for (const key of ["l", "t", "n", "w", "p", "s", "o"]) {
    assert.equal(normalizeTakeoverKey({ key, ctrl: true }), null, key);
  }
});

test("toolbar navigation is accepted; anything else under that type is not", () => {
  for (const action of ["back", "forward", "reload"]) {
    assert.deepEqual(parseTakeoverInput({ type: "nav", action }, VIEWPORT), { type: "nav", action });
  }
  for (const action of ["home", "close", "", null, undefined, 1]) {
    assert.equal(parseTakeoverInput({ type: "nav", action }, VIEWPORT), null, String(action));
  }
});

test("the address bar can only send the runtime to an http(s) page", () => {
  assert.deepEqual(parseTakeoverInput({ type: "goto", url: "https://example.test/a" }, VIEWPORT), {
    type: "goto",
    url: "https://example.test/a",
  });
  // Whoever holds the controls can browse anywhere by clicking, so this is not
  // about reach — it is about the runtime never opening a local path itself.
  for (const url of ["file:///etc/passwd", "chrome://settings", "data:text/html,x", "javascript:alert(1)", "", null, 7]) {
    assert.equal(parseTakeoverInput({ type: "goto", url }, VIEWPORT), null, String(url));
  }
});

test("an address-bar navigation opens the page", async () => {
  const page = new FakePage(new FakeContext());
  await applyTakeoverInput(page, { type: "goto", url: "https://example.test/a" });
  assert.deepEqual(page.actions, ["goto https://example.test/a"]);
});

test("toolbar navigation drives the page's own history", async () => {
  const page = new FakePage(new FakeContext());
  await applyTakeoverInput(page, { type: "nav", action: "back" });
  await applyTakeoverInput(page, { type: "nav", action: "forward" });
  await applyTakeoverInput(page, { type: "nav", action: "reload" });
  assert.deepEqual(page.actions, ["back", "forward", "reload"]);
});

test("mouse input is clamped to the viewport and defaults filled", () => {
  const input = parseTakeoverInput({ type: "mouse", action: "down", x: 5000, y: -3 }, VIEWPORT);
  assert.deepEqual(input, {
    type: "mouse",
    action: "down",
    x: 1280,
    y: 0,
    button: "left",
    clickCount: 1,
    deltaX: 0,
    deltaY: 0,
  });
});

test("malformed input is dropped, never thrown on", () => {
  for (const raw of [null, "x", 42, {}, { type: "mouse" }, { type: "mouse", action: "jump", x: 1, y: 1 }, { type: "key", key: "" }, { type: "text", text: "" }, { type: "nope" }]) {
    assert.equal(parseTakeoverInput(raw, VIEWPORT), null, JSON.stringify(raw));
  }
});

test("text input is capped so a pasted document can't flood the page", () => {
  const input = parseTakeoverInput({ type: "text", text: "x".repeat(10_000) }, VIEWPORT);
  assert.equal(input?.type === "text" && input.text.length, 4096);
});

test("every mouse action re-asserts the pointer position first", async () => {
  const page = new FakePage(new FakeContext());
  await applyTakeoverInput(page, {
    type: "mouse",
    action: "down",
    x: 10,
    y: 20,
    button: "left",
    clickCount: 2,
    deltaX: 0,
    deltaY: 0,
  });
  await applyTakeoverInput(page, {
    type: "mouse",
    action: "wheel",
    x: 30,
    y: 40,
    button: "left",
    clickCount: 1,
    deltaX: 0,
    deltaY: 120,
  });
  await applyTakeoverInput(page, { type: "key", key: "Enter" });
  await applyTakeoverInput(page, { type: "text", text: "こんにちは" });
  assert.deepEqual(page.actions, [
    "move 10,20",
    "down leftx2",
    "move 30,40",
    "wheel 0,120",
    "press Enter",
    "text こんにちは",
  ]);
});

// ---------------------------------------------------------------------------
// The session
// ---------------------------------------------------------------------------

test("a session starts the screencast, announces the page, and forwards acked frames", async () => {
  const ctx = new FakeContext();
  const page = new FakePage(ctx);
  const socket = new FakeSocket();
  const h = hold(page);
  await runBrowserTakeover(socket, { hold: h, log: () => undefined });

  const cdp = ctx.cdps[0]!;
  assert.ok(cdp.sent.some((m) => m.method === "Page.startScreencast"));
  assert.deepEqual(socket.types(), ["url", "ready"]);
  assert.equal(socket.sent[1]!.url, "https://example.test/login");
  assert.deepEqual(socket.sent[1]!.viewport, VIEWPORT);

  cdp.frame("AAAA", 7);
  await tick();
  assert.ok(cdp.sent.some((m) => m.method === "Page.screencastFrameAck" && m.params?.sessionId === 7));
  assert.deepEqual(socket.sent.at(-1), { type: "frame", data: "AAAA" });
  assert.equal(h.released(), 0);
});

test("frames are still acked but not forwarded while the socket is backed up", async () => {
  const ctx = new FakeContext();
  const page = new FakePage(ctx);
  const socket = new FakeSocket();
  await runBrowserTakeover(socket, { hold: hold(page), log: () => undefined });
  const cdp = ctx.cdps[0]!;
  const before = socket.sent.length;
  socket.bufferedAmount = 50 * 1024 * 1024;
  cdp.frame("BBBB", 9);
  await tick();
  assert.equal(socket.sent.length, before);
  assert.ok(cdp.sent.some((m) => m.method === "Page.screencastFrameAck" && m.params?.sessionId === 9));
});

test("client input is applied to the page in order; junk is ignored", async () => {
  const ctx = new FakeContext();
  const page = new FakePage(ctx);
  const socket = new FakeSocket();
  await runBrowserTakeover(socket, { hold: hold(page), log: () => undefined });
  socket.message({ type: "mouse", action: "move", x: 1, y: 2 });
  socket.message("not json at all");
  socket.message({ type: "mouse", action: "down", x: 1, y: 2 });
  socket.message({ type: "mouse", action: "up", x: 1, y: 2 });
  socket.message({ type: "text", text: "07011869898" });
  socket.message({ type: "key", key: "Enter" });
  await tick();
  await tick();
  assert.deepEqual(page.actions, [
    "move 1,2",
    "move 1,2",
    "down leftx1",
    "move 1,2",
    "up leftx1",
    "text 07011869898",
    "press Enter",
  ]);
});

test("a main-frame navigation updates the address; a subframe one does not", async () => {
  const ctx = new FakeContext();
  const page = new FakePage(ctx);
  const socket = new FakeSocket();
  await runBrowserTakeover(socket, { hold: hold(page), log: () => undefined });
  page.navigate("https://example.test/home", "Home");
  await tick();
  assert.deepEqual(socket.sent.at(-1), { type: "url", url: "https://example.test/home", title: "Home" });
  const before = socket.sent.length;
  page.emit("framenavigated", { parentFrame: () => ({}) });
  await tick();
  assert.equal(socket.sent.length, before);
});

test("hand-back ends the session: screencast stopped, client told, socket closed, browser released", async () => {
  const ctx = new FakeContext();
  const page = new FakePage(ctx);
  const socket = new FakeSocket();
  const h = hold(page);
  await runBrowserTakeover(socket, { hold: h, log: () => undefined });
  socket.message({ type: "end" });
  await tick();
  await tick();
  const cdp = ctx.cdps[0]!;
  assert.ok(cdp.sent.some((m) => m.method === "Page.stopScreencast"));
  assert.equal(cdp.detached, true);
  assert.deepEqual(socket.sent.at(-1), { type: "ended", reason: "handed-back" });
  assert.equal(socket.closed?.reason, "handed-back");
  assert.equal(h.released(), 1);
  // Listeners are gone: a late navigation says nothing, the popup hook is off.
  assert.equal(page.count("framenavigated"), 0);
  assert.equal(ctx.count("page"), 0);
});

test("the socket dropping releases the browser exactly once", async () => {
  const ctx = new FakeContext();
  const page = new FakePage(ctx);
  const socket = new FakeSocket();
  const h = hold(page);
  const session = await runBrowserTakeover(socket, { hold: h, log: () => undefined });
  socket.emit("close");
  await tick();
  await session.end("again");
  assert.equal(h.released(), 1);
  assert.equal(socket.sent.filter((m) => m.type === "ended").length, 1);
});

test("the session cap ends a forgotten takeover", async () => {
  const ctx = new FakeContext();
  const page = new FakePage(ctx);
  const socket = new FakeSocket();
  const h = hold(page);
  await runBrowserTakeover(socket, { hold: h, maxMs: 5, log: () => undefined });
  await new Promise((r) => setTimeout(r, 25));
  assert.deepEqual(socket.sent.at(-1), { type: "ended", reason: "timeout" });
  assert.equal(h.released(), 1);
});

test("a popup becomes the streamed page, and closing it follows back to the opener", async () => {
  const ctx = new FakeContext();
  const opener = new FakePage(ctx, "https://example.test/login", "Login");
  const popup = new FakePage(ctx, "https://accounts.example.test/oauth", "Sign in");
  const socket = new FakeSocket();
  const h = hold(opener, () => opener);
  await runBrowserTakeover(socket, { hold: h, log: () => undefined });

  ctx.emit("page", popup);
  await tick();
  await tick();
  assert.equal(ctx.cdps.length, 2);
  assert.ok(ctx.cdps[0]!.sent.some((m) => m.method === "Page.stopScreencast"));
  assert.ok(ctx.cdps[1]!.sent.some((m) => m.method === "Page.startScreencast"));
  assert.deepEqual(socket.sent.at(-1), { type: "url", url: "https://accounts.example.test/oauth", title: "Sign in" });

  // Input now lands on the popup, not the opener.
  socket.message({ type: "text", text: "user@example.test" });
  await tick();
  await tick();
  assert.deepEqual(popup.actions, ["text user@example.test"]);
  assert.deepEqual(opener.actions, []);

  popup.close();
  await tick();
  await tick();
  assert.equal(ctx.cdps.length, 3);
  assert.deepEqual(socket.sent.at(-1), { type: "url", url: "https://example.test/login", title: "Login" });
  assert.equal(h.released(), 0);
});

test("the last page closing with nowhere to fall back ends the session", async () => {
  const ctx = new FakeContext();
  const page = new FakePage(ctx);
  const socket = new FakeSocket();
  const h = hold(page, () => null);
  await runBrowserTakeover(socket, { hold: h, log: () => undefined });
  page.close();
  await tick();
  await tick();
  assert.deepEqual(socket.sent.at(-1), { type: "ended", reason: "page-closed" });
  assert.equal(h.released(), 1);
});

// ---------------------------------------------------------------------------
// The socket entry + registry
// ---------------------------------------------------------------------------

test("attachBrowserTakeover registers the agent, refuses a second controller, and clears on release", async () => {
  const ctx = new FakeContext();
  const page = new FakePage(ctx);
  const first = new FakeSocket();
  const h = hold(page);
  assert.equal(activeBrowserTakeovers(), 0);
  await attachBrowserTakeover(first as never, {
    agentSlug: "ben",
    acquire: async () => h,
    log: () => undefined,
  });
  assert.equal(activeBrowserTakeovers(), 1);

  const second = new FakeSocket();
  await attachBrowserTakeover(second as never, {
    agentSlug: "ben",
    acquire: async () => {
      throw new Error("must not be called while the first controller holds the browser");
    },
    log: () => undefined,
  });
  assert.equal(second.sent[0]?.type, "error");
  assert.match(String(second.sent[0]?.error), /Someone else is controlling/);
  assert.equal(second.closed?.code, 1008);
  assert.equal(activeBrowserTakeovers(), 1);

  first.message({ type: "end" });
  await tick();
  await tick();
  assert.equal(activeBrowserTakeovers(), 0);
  assert.equal(h.released(), 1);
});

test("a browser that cannot be acquired is reported and the slot freed", async () => {
  const socket = new FakeSocket();
  await attachBrowserTakeover(socket as never, {
    agentSlug: "mei",
    acquire: async () => {
      throw new Error("launch refused: over cap");
    },
    log: () => undefined,
  });
  assert.equal(socket.sent[0]?.type, "error");
  assert.match(String(socket.sent[0]?.error), /over cap/);
  assert.equal(activeBrowserTakeovers(), 0);
});

// ---------------------------------------------------------------------------
// Liveness
// ---------------------------------------------------------------------------
// A close frame only arrives if the peer can send one. A slept laptop, a
// dropped network or a killed browser sends nothing at all, and before the
// heartbeat that session sat here until the 15-minute cap — with the agent
// refused its own browser, a slot held against the runtime's browser cap, and
// the idle sweep seeing an active takeover so nothing could scale to zero.

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("a peer that stops answering is reaped by the heartbeat, not left to the session cap", async () => {
  const ctx = new FakeContext();
  const page = new FakePage(ctx);
  const socket = new FakeSocket();
  const h = hold(page);
  await runBrowserTakeover(socket, { hold: h, heartbeatMs: 5, log: () => undefined });

  socket.answersPings = false; // the lid closed; no close frame is coming
  await sleep(60);

  assert.equal(h.released(), 1, "the agent gets its browser back");
  assert.ok(socket.types().includes("ended"));
  assert.equal(socket.sent.at(-1)?.reason, "socket-dead");
  // `close()` waits on a handshake a dead peer will never complete.
  assert.equal(socket.terminated, 1);
});

test("a peer that answers is left alone", async () => {
  const ctx = new FakeContext();
  const page = new FakePage(ctx);
  const socket = new FakeSocket();
  const h = hold(page);
  await runBrowserTakeover(socket, { hold: h, heartbeatMs: 5, log: () => undefined });

  await sleep(40);
  assert.ok(socket.pings >= 2, "it is actually probing");
  assert.equal(h.released(), 0, "and not reaping someone who is right there");
  assert.equal(socket.terminated, 0);
});

test("the heartbeat stops with the session rather than firing on a released browser", async () => {
  const ctx = new FakeContext();
  const page = new FakePage(ctx);
  const socket = new FakeSocket();
  const h = hold(page);
  await runBrowserTakeover(socket, { hold: h, heartbeatMs: 5, log: () => undefined });

  socket.message({ type: "end" });
  await tick();
  await tick();
  assert.equal(h.released(), 1);

  const pingsAtHandback = socket.pings;
  socket.answersPings = false;
  await sleep(40);
  assert.equal(socket.pings, pingsAtHandback, "no probing after the hand-back");
  assert.equal(h.released(), 1, "and no second release");
});

test("reconnecting after a dead connection takes the browser back instead of waiting out the cap", async () => {
  const ctx = new FakeContext();
  const page = new FakePage(ctx);
  const first = new FakeSocket();
  const firstHold = hold(page);
  await attachBrowserTakeover(first as never, {
    agentSlug: "rei",
    acquire: async () => firstHold,
    heartbeatMs: 0,
    log: () => undefined,
  });
  assert.equal(activeBrowserTakeovers(), 1);

  // The laptop slept: the socket is still registered but nobody is behind it.
  first.answersPings = false;

  const second = new FakeSocket();
  const secondPage = new FakePage(new FakeContext());
  const secondHold = hold(secondPage);
  await attachBrowserTakeover(second as never, {
    agentSlug: "rei",
    acquire: async () => secondHold,
    probeMs: 10,
    heartbeatMs: 0,
    log: () => undefined,
  });

  assert.equal(first.pings, 1, "the incumbent was asked before being evicted");
  assert.equal(firstHold.released(), 1, "the dead session let go of the browser");
  assert.ok(second.types().includes("ready"), "and the newcomer is driving");
  assert.equal(activeBrowserTakeovers(), 1, "still exactly one controller");

  second.message({ type: "end" });
  await tick();
  await tick();
  assert.equal(activeBrowserTakeovers(), 0);
});

test("a controller who IS there is not evicted by a second person", async () => {
  const ctx = new FakeContext();
  const page = new FakePage(ctx);
  const first = new FakeSocket();
  const firstHold = hold(page);
  await attachBrowserTakeover(first as never, {
    agentSlug: "kaz",
    acquire: async () => firstHold,
    heartbeatMs: 0,
    log: () => undefined,
  });

  const second = new FakeSocket();
  await attachBrowserTakeover(second as never, {
    agentSlug: "kaz",
    acquire: async () => {
      throw new Error("must not acquire while someone is genuinely at the controls");
    },
    probeMs: 50,
    heartbeatMs: 0,
    log: () => undefined,
  });

  assert.equal(first.pings, 1, "it asked");
  assert.equal(firstHold.released(), 0, "and left the page under their hands");
  assert.match(String(second.sent[0]?.error), /Someone else is controlling/);
  assert.equal(second.closed?.code, 1008);

  first.message({ type: "end" });
  await tick();
  await tick();
  assert.equal(activeBrowserTakeovers(), 0);
});


// ---------------------------------------------------------------------------
// The picture: as large as the place it is drawn in, as sharp as the browser
// ---------------------------------------------------------------------------

const SHARP = { quality: 90, scale: 2, binary: true, maxMs: 0, fill: true, frameGapMs: 0 };

/** The sizes the screencast was started at, in order. */
function startedAt(cdp: FakeCdp): string[] {
  return cdp.sent
    .filter((m) => m.method === "Page.startScreencast")
    .map((m) => `${m.params?.maxWidth}x${m.params?.maxHeight} q${m.params?.quality}`);
}

test("a frame is the page's shape, as large as where it is drawn, within what the browser has", () => {
  // A client that never says where it draws gets the picture it always got.
  assert.deepEqual(fitPicture(null, VIEWPORT, 2), { width: 1280, height: 800 });
  // The Browser tab at its usual width on a Retina screen: 560 CSS pixels.
  assert.deepEqual(fitPicture({ width: 1120, height: 1400 }, VIEWPORT, 2), { width: 1120, height: 700 });
  // A wide, short place is filled along its height.
  assert.deepEqual(fitPicture({ width: 2560, height: 400 }, VIEWPORT, 2), { width: 640, height: 400 });
  // Never more pixels than the browser draws.
  assert.deepEqual(fitPicture({ width: 5000, height: 5000 }, VIEWPORT, 2), { width: 2560, height: 1600 });
  assert.deepEqual(fitPicture({ width: 5000, height: 5000 }, VIEWPORT, 1), { width: 1280, height: 800 });
  // And never a postage stamp.
  assert.deepEqual(fitPicture({ width: 10, height: 10 }, VIEWPORT, 2), { width: 320, height: 200 });
});

test("the cloud keeps its picture; a person's own computer gets a sharp one with no time limit", () => {
  assert.deepEqual(takeoverPicture({ local: false, scale: 2, binary: false }), DEFAULT_TAKEOVER_PICTURE);
  assert.deepEqual(takeoverPicture({ local: false, scale: 2, binary: true }), {
    quality: 60,
    scale: 1,
    binary: true,
    maxMs: TAKEOVER_LIMITS.maxSessionMs,
    fill: false,
    frameGapMs: 0,
  });
  assert.deepEqual(takeoverPicture({ local: true, scale: 2, binary: true }), SHARP);
  // An image without the double-density launcher: sharp encoding of the pixels there are.
  assert.equal(takeoverPicture({ local: true, scale: 1, binary: false }).scale, 1);
});

test("where the client draws is a size in device pixels, or nothing", () => {
  assert.deepEqual(parseTakeoverInput({ type: "size", width: 1120.4, height: 700 }, VIEWPORT), {
    type: "size",
    width: 1120,
    height: 700,
    fill: false,
  });
  // The place can be any shape, and says so. Anything but `true` is not saying so.
  assert.equal(
    (parseTakeoverInput({ type: "size", width: 1120, height: 700, fill: true }, VIEWPORT) as { fill: boolean }).fill,
    true,
  );
  assert.equal(
    (parseTakeoverInput({ type: "size", width: 1120, height: 700, fill: "yes" }, VIEWPORT) as { fill: boolean }).fill,
    false,
  );
  assert.equal(parseTakeoverInput({ type: "size", width: 0, height: 700 }, VIEWPORT), null);
  assert.equal(parseTakeoverInput({ type: "size", width: "wide", height: 700 }, VIEWPORT), null);
  assert.equal(parseTakeoverInput({ type: "size", width: 1e9, height: 1e9 }, VIEWPORT)?.type, "size");
});

test("a client that says where it draws gets frames that size, sent as pictures", async () => {
  const ctx = new FakeContext();
  const page = new FakePage(ctx);
  const socket = new FakeSocket();
  await runBrowserTakeover(socket, { hold: hold(page), picture: SHARP, heartbeatMs: 0, log: () => undefined });
  const cdp = ctx.cdps[0]!;
  assert.deepEqual(startedAt(cdp), ["1280x800 q90"]);

  socket.message({ type: "size", width: 1120, height: 1400 });
  await tick();
  await tick();
  assert.deepEqual(startedAt(cdp), ["1280x800 q90", "1120x700 q90"]);
  // A resize that ends where it began, or changes only the side with room to
  // spare, starts nothing again: no flicker for a resize that isn't one.
  socket.message({ type: "size", width: 1121, height: 1400 });
  socket.message({ type: "size", width: 1120, height: 2000 });
  socket.message({ type: "size", width: 1120, height: 9000 });
  await tick();
  await tick();
  assert.equal(startedAt(cdp).length, 2);
  // A wider panel gets more of the pixels the browser has.
  socket.message({ type: "size", width: 2000, height: 2000 });
  await tick();
  await tick();
  assert.deepEqual(startedAt(cdp).slice(2), ["2000x1250 q90"]);

  const texts = socket.sent.length;
  cdp.frame(Buffer.from("jpeg bytes").toString("base64"), 3);
  await tick();
  assert.equal(socket.sent.length, texts, "a frame is not text when the client takes pictures");
  assert.equal(Buffer.from(socket.pictures.at(-1)!).toString(), "jpeg bytes");
  // The size says nothing to the page.
  assert.deepEqual(page.actions, []);
});

test("with no time limit a takeover is not ended by the clock", async () => {
  const ctx = new FakeContext();
  const page = new FakePage(ctx);
  const socket = new FakeSocket();
  const h = hold(page);
  const session = await runBrowserTakeover(socket, { hold: h, picture: SHARP, heartbeatMs: 0, log: () => undefined });
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(h.released(), 0);
  assert.ok(!socket.types().includes("ended"));
  await session.end("test over");
});

// ---------------------------------------------------------------------------
// A watch: the same picture with nobody at the controls
// ---------------------------------------------------------------------------

/** An agent's browser whose shown tab the test moves around. */
function watched(first: FakePage | null) {
  const state = { page: first, asked: 0 };
  const watch: BrowserWatch = {
    viewport: VIEWPORT,
    page: () => {
      state.asked += 1;
      return state.page;
    },
  };
  return { state, watch };
}

const watchOptions = { lookMs: 0, heartbeatMs: 0, log: () => undefined };

test("a watch on a closed browser says so, and shows the tab once the agent opens one", async () => {
  const ctx = new FakeContext();
  const socket = new FakeSocket();
  const { state, watch } = watched(null);
  const session = await runBrowserWatch(socket, { watch, ...watchOptions });
  assert.deepEqual(socket.sent, [
    { type: "ready", mode: "watch", viewport: VIEWPORT },
    { type: "page", open: false, url: "", title: "" },
  ]);
  assert.equal(ctx.cdps.length, 0, "nothing to stream yet");

  state.page = new FakePage(ctx, "http://localhost:5173/", "My app");
  await session.look();
  assert.deepEqual(socket.sent.at(-1), { type: "page", open: true, url: "http://localhost:5173/", title: "My app" });
  assert.deepEqual(startedAt(ctx.cdps[0]!), ["1280x800 q60"]);

  ctx.cdps[0]!.frame("AAAA", 4);
  await tick();
  assert.deepEqual(socket.sent.at(-1), { type: "frame", data: "AAAA" });
  assert.ok(ctx.cdps[0]!.sent.some((m) => m.method === "Page.screencastFrameAck" && m.params?.sessionId === 4));
  await session.end("test over");
});

test("a watcher cannot touch the page: only its size and its goodbye are heard", async () => {
  const ctx = new FakeContext();
  const page = new FakePage(ctx);
  const socket = new FakeSocket();
  const { watch } = watched(page);
  await runBrowserWatch(socket, { watch, picture: SHARP, ...watchOptions });
  socket.message({ type: "mouse", action: "down", x: 10, y: 10 });
  socket.message({ type: "text", text: "hello" });
  socket.message({ type: "key", key: "Enter" });
  socket.message({ type: "goto", url: "https://example.test/elsewhere" });
  socket.message({ type: "nav", action: "back" });
  socket.message({ type: "size", width: 800, height: 500 });
  await tick();
  await tick();
  assert.deepEqual(page.actions, []);
  assert.deepEqual(startedAt(ctx.cdps[0]!), ["1280x800 q90", "800x500 q90"]);

  socket.message({ type: "end" });
  await tick();
  await tick();
  assert.deepEqual(socket.sent.at(-1), { type: "ended", reason: "closed" });
  assert.equal(ctx.cdps[0]!.detached, true);
  assert.equal(page.count("framenavigated"), 0);
  assert.equal(page.count("close"), 0);
});

// A watch with hands: on a person's own computer, what they click and type in
// the view reaches the tab, and they can open the browser when it is closed.

/** A watched browser that writes down what the person's hands did to it. */
function handed(first: FakePage | null, opens: (url: string | null) => FakePage | Error = () => new Error("not asked")) {
  const { state, watch } = watched(first);
  const seen = { touched: [] as string[], opened: [] as Array<string | null>, letGo: 0 };
  watch.hands = {
    touch: async (page, input) => {
      seen.touched.push(input.type === "mouse" ? `${input.action} ${input.x},${input.y}` : input.type);
      await applyTakeoverInput(page, input);
    },
    open: async (url) => {
      seen.opened.push(url);
      const opened = opens(url);
      if (opened instanceof Error) throw opened;
      state.page = opened;
    },
    letGo: () => {
      seen.letGo += 1;
    },
  };
  return { state, watch, seen };
}

test("a watch with hands says so, and what the person does reaches the tab shown, in order", async () => {
  const ctx = new FakeContext();
  const page = new FakePage(ctx);
  const socket = new FakeSocket();
  const { watch, seen } = handed(page);
  const session = await runBrowserWatch(socket, { watch, ...watchOptions });
  assert.deepEqual(socket.sent[0], { type: "ready", mode: "watch", viewport: VIEWPORT, hands: true });

  socket.message({ type: "mouse", action: "down", x: 10, y: 20 });
  socket.message({ type: "mouse", action: "up", x: 10, y: 20 });
  socket.message({ type: "text", text: "hello" });
  socket.message({ type: "key", key: "Enter" });
  socket.message({ type: "goto", url: "https://example.test/elsewhere" });
  socket.message({ type: "nav", action: "back" });
  socket.message({ type: "not a thing" });
  await tick();
  await tick();
  assert.deepEqual(seen.touched, ["down 10,20", "up 10,20", "text", "key", "goto", "nav"]);
  assert.deepEqual(page.actions, [
    "move 10,20",
    "down leftx1",
    "move 10,20",
    "up leftx1",
    "text hello",
    "press Enter",
    "goto https://example.test/elsewhere",
    "back",
  ]);
  assert.deepEqual(seen.opened, [], "the browser is open: nothing to open");
  await session.end("test over");
});

test("the person's input goes to the tab the agent is on now, not the one it left", async () => {
  const ctx = new FakeContext();
  const first = new FakePage(ctx, "https://example.test/one", "One");
  const second = new FakePage(ctx, "https://example.test/two", "Two");
  const socket = new FakeSocket();
  const { state, watch } = handed(first);
  const session = await runBrowserWatch(socket, { watch, ...watchOptions });
  state.page = second;
  await session.look();
  socket.message({ type: "text", text: "for the second tab" });
  await tick();
  await tick();
  assert.deepEqual(first.actions, []);
  assert.deepEqual(second.actions, ["text for the second tab"]);
  await session.end("test over");
});

test("a watch with hands opens the closed browser when the person asks, and shows it at once", async () => {
  const ctx = new FakeContext();
  const socket = new FakeSocket();
  const { watch, seen } = handed(null, () => new FakePage(ctx, "http://localhost:3000/", "My app"));
  const session = await runBrowserWatch(socket, { watch, ...watchOptions });
  assert.deepEqual(socket.sent.at(-1), { type: "page", open: false, url: "", title: "" });

  // Clicks have nowhere to land while there is no tab.
  socket.message({ type: "mouse", action: "down", x: 1, y: 1 });
  socket.message({ type: "open", url: "http://localhost:3000/" });
  await tick();
  await tick();
  await tick();
  assert.deepEqual(seen.touched, []);
  assert.deepEqual(seen.opened, ["http://localhost:3000/"]);
  assert.deepEqual(socket.sent.at(-1), { type: "page", open: true, url: "http://localhost:3000/", title: "My app" });
  await session.end("test over");
});

test("an address typed while the browser is closed opens it there; one the runtime will not open opens it blank", async () => {
  const ctx = new FakeContext();
  const socket = new FakeSocket();
  const { state, watch, seen } = handed(null, () => new FakePage(ctx, "http://localhost:5173/", "Vite"));
  const session = await runBrowserWatch(socket, { watch, ...watchOptions });
  socket.message({ type: "goto", url: "http://localhost:5173/" });
  await tick();
  await tick();
  await tick();
  assert.deepEqual(seen.opened, ["http://localhost:5173/"]);
  assert.equal(socket.sent.at(-1)?.open, true);

  state.page = null;
  await session.look();
  socket.message({ type: "open", url: "file:///etc/passwd" });
  socket.message({ type: "open" });
  await tick();
  await tick();
  await tick();
  assert.deepEqual(seen.opened, ["http://localhost:5173/", null, null]);
  await session.end("test over");
});

test("a browser that cannot be opened is said, and the watch goes on", async () => {
  const socket = new FakeSocket();
  const { watch } = handed(null, () => new Error("too many browsers are open"));
  const session = await runBrowserWatch(socket, { watch, ...watchOptions });
  socket.message({ type: "open", url: null });
  await tick();
  await tick();
  await tick();
  assert.deepEqual(socket.sent.at(-1), {
    type: "error",
    error: "The agent's browser could not be opened: too many browsers are open",
  });
  assert.equal(socket.closed, null);
  await session.end("test over");
});

test("the view closing lets go of whatever the person held", async () => {
  const ctx = new FakeContext();
  const socket = new FakeSocket();
  const { watch, seen } = handed(new FakePage(ctx));
  await runBrowserWatch(socket, { watch, ...watchOptions });
  socket.emit("close");
  await tick();
  assert.equal(seen.letGo, 1);
});

test("a takeover ignores a request to open the browser: it already has it", async () => {
  const ctx = new FakeContext();
  const page = new FakePage(ctx);
  const socket = new FakeSocket();
  const session = await runBrowserTakeover(socket, { hold: hold(page), heartbeatMs: 0, log: () => undefined });
  socket.message({ type: "open", url: "https://example.test/x" });
  await tick();
  assert.deepEqual(page.actions, []);
  await session.end("test over");
});

test("a watch follows the agent to another tab and lets go of the one it left", async () => {
  const ctx = new FakeContext();
  const first = new FakePage(ctx, "https://example.test/one", "One");
  const second = new FakePage(ctx, "https://example.test/two", "Two");
  const socket = new FakeSocket();
  const { state, watch } = watched(first);
  const session = await runBrowserWatch(socket, { watch, ...watchOptions });
  assert.equal(socket.sent.at(-1)!.url, "https://example.test/one");

  first.navigate("https://example.test/one/next", "Next");
  await tick();
  assert.deepEqual(socket.sent.at(-1), { type: "url", url: "https://example.test/one/next", title: "Next" });

  state.page = second;
  await session.look();
  assert.deepEqual(socket.sent.at(-1), { type: "page", open: true, url: "https://example.test/two", title: "Two" });
  assert.equal(ctx.cdps[0]!.detached, true);
  assert.equal(first.count("framenavigated"), 0);
  // A frame still on its way from the tab it left is not shown as the new one.
  const before = socket.sent.length;
  ctx.cdps[0]!.frame("LATE", 9);
  await tick();
  assert.equal(socket.sent.length, before);
  await session.end("test over");
});

test("the watched tab closing shows a closed browser until there is a tab again", async () => {
  const ctx = new FakeContext();
  const page = new FakePage(ctx);
  const socket = new FakeSocket();
  const { state, watch } = watched(page);
  const session = await runBrowserWatch(socket, { watch, ...watchOptions });
  state.page = null;
  page.close();
  await tick();
  await tick();
  assert.deepEqual(socket.sent.at(-1), { type: "page", open: false, url: "", title: "" });
  assert.ok(!socket.types().includes("ended"), "the watch stays, waiting for the next tab");

  state.page = new FakePage(ctx, "https://example.test/again", "Again");
  await session.look();
  assert.deepEqual(socket.sent.at(-1), { type: "page", open: true, url: "https://example.test/again", title: "Again" });
  await session.end("test over");
});

test("a watch keeps looking by itself, and stops when the socket goes", async () => {
  const ctx = new FakeContext();
  const socket = new FakeSocket();
  const { state, watch } = watched(null);
  await runBrowserWatch(socket, { watch, lookMs: 5, heartbeatMs: 0, log: () => undefined });
  state.page = new FakePage(ctx, "https://example.test/found", "Found");
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(socket.sent.at(-1), { type: "page", open: true, url: "https://example.test/found", title: "Found" });

  socket.emit("close");
  await tick();
  await tick();
  assert.equal(ctx.cdps[0]!.detached, true);
  const asked = state.asked;
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(state.asked, asked, "nothing is looked for after the watch ended");
});

test("a watcher that stops answering is let go, like a controller", async () => {
  const ctx = new FakeContext();
  const page = new FakePage(ctx);
  const socket = new FakeSocket();
  socket.answersPings = false;
  const { watch } = watched(page);
  await runBrowserWatch(socket, { watch, lookMs: 0, heartbeatMs: 5, log: () => undefined });
  await new Promise((r) => setTimeout(r, 40));
  assert.deepEqual(socket.sent.at(-1), { type: "ended", reason: "socket-dead" });
  assert.equal(socket.terminated, 1);
  assert.equal(ctx.cdps[0]!.detached, true);
});

// ---------------------------------------------------------------------------
// The page takes the shape of the place it is drawn in
// ---------------------------------------------------------------------------

/** A shaper that does what the real one does to a page, and remembers what it was asked. */
function shaper(options: { refuses?: boolean; most?: number } = {}) {
  const asked: string[] = [];
  const released: FakePage[] = [];
  const it: PageShaper = {
    reshape: async (page, height) => {
      asked.push(`${(page as FakePage).url()} ${height}`);
      if (options.refuses) return null;
      const size = { width: 1280, height: Math.min(options.most ?? 1600, height) };
      (page as FakePage).size = size;
      return size;
    },
    release: (page) => void released.push(page as FakePage),
  };
  return { it, asked, released };
}

test("a place that wants filling gives the page its shape: as wide as it was, as tall as the place", async () => {
  const ctx = new FakeContext();
  const page = new FakePage(ctx);
  const socket = new FakeSocket();
  const shape = shaper();
  const h = { ...hold(page), shaper: shape.it };
  await runBrowserTakeover(socket, { hold: h, picture: SHARP, heartbeatMs: 0, log: () => undefined });
  const cdp = ctx.cdps[0]!;
  assert.deepEqual(shape.asked, [], "nothing is reshaped before the client says where it draws");

  // A card 635 points wide and 590 tall, on a Retina screen.
  socket.message({ type: "size", width: 1270, height: 1180, fill: true });
  await tick();
  await tick();
  assert.deepEqual(shape.asked, ["https://example.test/login 1189"]);
  assert.deepEqual(socket.sent.at(-1), { type: "viewport", viewport: { width: 1280, height: 1189 } });
  // The picture is the place exactly: no band beside it or under it.
  assert.deepEqual(startedAt(cdp).at(-1), "1270x1180 q90");

  // A click below where the page used to end reaches the page.
  socket.message({ type: "mouse", action: "down", x: 600, y: 1100 });
  await tick();
  await tick();
  assert.deepEqual(page.actions, ["move 600,1100", "down leftx1"]);

  socket.message({ type: "end" });
  await tick();
  await tick();
  assert.deepEqual(shape.released, [page], "the page is let go, to take its own shape back");
});

test("the page keeps its shape where the picture may not fill, or the client did not ask", async () => {
  const ctx = new FakeContext();
  const page = new FakePage(ctx);
  const socket = new FakeSocket();
  const shape = shaper();
  // The cloud's picture: a dialog of one shape.
  await runBrowserTakeover(socket, {
    hold: { ...hold(page), shaper: shape.it },
    picture: { ...SHARP, fill: false },
    heartbeatMs: 0,
    log: () => undefined,
  });
  socket.message({ type: "size", width: 1270, height: 1180, fill: true });
  await tick();
  await tick();
  assert.deepEqual(shape.asked, []);
  assert.deepEqual(startedAt(ctx.cdps[0]!).at(-1), "1270x794 q90");

  // And the dialog, which is drawn in a box and does not ask.
  const other = new FakeContext();
  const second = new FakePage(other);
  const socket2 = new FakeSocket();
  const shape2 = shaper();
  await runBrowserTakeover(socket2, {
    hold: { ...hold(second), shaper: shape2.it },
    picture: SHARP,
    heartbeatMs: 0,
    log: () => undefined,
  });
  socket2.message({ type: "size", width: 1270, height: 1180 });
  await tick();
  await tick();
  assert.deepEqual(shape2.asked, []);
  assert.ok(!socket2.types().includes("viewport"));
});

test("a page that may not change now keeps its shape, and the picture is fitted inside the place", async () => {
  const ctx = new FakeContext();
  const page = new FakePage(ctx);
  const socket = new FakeSocket();
  const shape = shaper({ refuses: true });
  await runBrowserTakeover(socket, {
    hold: { ...hold(page), shaper: shape.it },
    picture: SHARP,
    heartbeatMs: 0,
    log: () => undefined,
  });
  socket.message({ type: "size", width: 1270, height: 1180, fill: true });
  await tick();
  await tick();
  assert.equal(shape.asked.length, 1);
  assert.ok(!socket.types().includes("viewport"));
  assert.deepEqual(startedAt(ctx.cdps[0]!).at(-1), "1270x794 q90");
  socket.message({ type: "end" });
  await tick();
  await tick();
  assert.deepEqual(shape.released, [], "it never shaped the page, so there is nothing to let go");
});

test("a place taller than a page may be gets the tallest page, and says its real size", async () => {
  const ctx = new FakeContext();
  const page = new FakePage(ctx);
  const socket = new FakeSocket();
  const shape = shaper({ most: 1600 });
  await runBrowserTakeover(socket, {
    hold: { ...hold(page), shaper: shape.it },
    picture: SHARP,
    heartbeatMs: 0,
    log: () => undefined,
  });
  socket.message({ type: "size", width: 800, height: 2000, fill: true });
  await tick();
  await tick();
  assert.deepEqual(shape.asked, ["https://example.test/login 3200"]);
  assert.deepEqual(socket.sent.at(-1), { type: "viewport", viewport: { width: 1280, height: 1600 } });
  // 1280 x 1600 inside 800 x 2000: as wide as the place.
  assert.deepEqual(startedAt(ctx.cdps[0]!).at(-1), "800x1000 q90");
});

test("a watch shapes the tab it shows, and lets go of the one the agent left", async () => {
  const ctx = new FakeContext();
  const first = new FakePage(ctx, "https://example.test/one", "One");
  const second = new FakePage(ctx, "https://example.test/two", "Two");
  const socket = new FakeSocket();
  const shape = shaper();
  const { state, watch } = watched(first);
  const session = await runBrowserWatch(socket, { watch: { ...watch, shaper: shape.it }, picture: SHARP, ...watchOptions });

  socket.message({ type: "size", width: 1270, height: 1180, fill: true });
  await tick();
  await tick();
  assert.deepEqual(shape.asked, ["https://example.test/one 1189"]);
  assert.deepEqual(socket.sent.at(-1), { type: "viewport", viewport: { width: 1280, height: 1189 } });

  // The agent moves to another tab, which has the browser's own shape.
  state.page = second;
  await session.look();
  assert.deepEqual(shape.released, [first]);
  assert.deepEqual(shape.asked.at(-1), "https://example.test/two 1189");
  assert.deepEqual(startedAt(ctx.cdps[1]!), ["1270x1180 q90"], "the new tab's first frame is already the place's shape");

  await session.end("test over");
  assert.deepEqual(shape.released, [first, second]);
});

// --- A watch in the cloud --------------------------------------------------------

test("a watch in the cloud: as sharp as the browser draws, fills the card, paced, no time limit", () => {
  assert.deepEqual(watchPicture({ local: false, scale: 2, binary: true }), {
    quality: 60,
    scale: 2,
    binary: true,
    maxMs: 0,
    fill: true,
    frameGapMs: TAKEOVER_LIMITS.cloudWatchFrameGapMs,
  });
  // A browser that draws plain gives a plain picture, never less than one pixel per CSS pixel.
  assert.equal(watchPicture({ local: false, scale: 1, binary: true }).scale, 1);
  assert.equal(watchPicture({ local: false, scale: 0, binary: true }).scale, 1);
  // A person's own computer: the watch is the sharp takeover picture it always was.
  assert.deepEqual(watchPicture({ local: true, scale: 2, binary: true }), SHARP);
});

/** A clock the test moves by hand. */
function handClock() {
  let now = 1_000;
  const timers: Array<{ at: number; run: () => void; cancelled: boolean }> = [];
  const clock: FrameClock = {
    now: () => now,
    after: (ms, run) => {
      const timer = { at: now + ms, run, cancelled: false };
      timers.push(timer);
      return { cancel: () => void (timer.cancelled = true) };
    },
  };
  const advance = (ms: number) => {
    now += ms;
    for (const timer of timers.splice(0)) {
      if (timer.cancelled) continue;
      if (timer.at <= now) timer.run();
      else timers.push(timer);
    }
  };
  return { clock, advance, pending: () => timers.filter((t) => !t.cancelled).length };
}

test("paced frames: the first goes at once, a burst sends only its newest, and the last one always arrives", () => {
  const { clock, advance } = handClock();
  const sent: string[] = [];
  const pace = paceFrames((data) => sent.push(data), 125, clock);
  pace.frame("a");
  assert.deepEqual(sent, ["a"]);
  advance(10);
  pace.frame("b");
  advance(10);
  pace.frame("c");
  advance(10);
  pace.frame("d");
  assert.deepEqual(sent, ["a"], "the burst waits for the gap");
  advance(95);
  assert.deepEqual(sent, ["a", "d"], "only the newest of the burst, when the gap ends");
  advance(500);
  pace.frame("e");
  assert.deepEqual(sent, ["a", "d", "e"], "after a quiet spell a frame goes at once");
});

test("paced frames: a waiting frame of a tab left behind is dropped, and nothing is sent after stop", () => {
  const { clock, advance, pending } = handClock();
  const sent: string[] = [];
  const pace = paceFrames((data) => sent.push(data), 125, clock);
  pace.frame("old tab 1");
  pace.frame("old tab 2");
  pace.drop();
  advance(200);
  assert.deepEqual(sent, ["old tab 1"]);
  pace.frame("new tab 1");
  pace.frame("new tab 2");
  pace.stop();
  advance(500);
  assert.deepEqual(sent, ["old tab 1", "new tab 1"]);
  assert.equal(pending(), 0);
});

/** A socket whose unsent bytes the test sets. */
function backloggedSocket() {
  const socket = { bufferedAmount: 0, sent: [] as unknown[], send(data: unknown) { this.sent.push(data); } };
  const frames = () => socket.sent.map((data) => (JSON.parse(String(data)) as { data: string }).data);
  return { socket, frames };
}

test("a frame held back by a full socket goes once it has room, the newest one, and is never lost", () => {
  const { clock, advance } = handClock();
  const { socket, frames } = backloggedSocket();
  const picture = { ...DEFAULT_TAKEOVER_PICTURE, binary: false, frameGapMs: 0 };
  const sender = pictureSender(socket as never, picture, clock);
  socket.bufferedAmount = TAKEOVER_LIMITS.maxBufferedBytes + 1;
  sender.frame("old shape");
  sender.frame("new shape");
  advance(TAKEOVER_LIMITS.backlogRetryMs);
  assert.deepEqual(frames(), [], "nothing goes while the socket is full");
  socket.bufferedAmount = 0;
  advance(TAKEOVER_LIMITS.backlogRetryMs);
  assert.deepEqual(frames(), ["new shape"], "the page's last picture arrives with no new paint");
  advance(1_000);
  assert.deepEqual(frames(), ["new shape"], "and only once");
});

test("a frame waiting for room is dropped with its tab, and nothing goes after stop", () => {
  const { clock, advance, pending } = handClock();
  const { socket, frames } = backloggedSocket();
  const picture = { ...DEFAULT_TAKEOVER_PICTURE, binary: false, frameGapMs: 0 };
  const sender = pictureSender(socket as never, picture, clock);
  socket.bufferedAmount = TAKEOVER_LIMITS.maxBufferedBytes + 1;
  sender.frame("tab left behind");
  sender.dropFrame();
  socket.bufferedAmount = 0;
  advance(TAKEOVER_LIMITS.backlogRetryMs);
  assert.deepEqual(frames(), []);
  socket.bufferedAmount = TAKEOVER_LIMITS.maxBufferedBytes + 1;
  sender.frame("after the end");
  sender.stopFrames();
  socket.bufferedAmount = 0;
  advance(1_000);
  assert.deepEqual(frames(), []);
  assert.equal(pending(), 0);
});

test("a gap of 0 sends every frame as it comes", () => {
  const sent: string[] = [];
  const pace = paceFrames((data) => sent.push(data), 0);
  pace.frame("a");
  pace.frame("b");
  assert.deepEqual(sent, ["a", "b"]);
});

test("a person using an agent's browser from a watch keeps the computer awake for a while, and only that", () => {
  const start = 50_000_000;
  assert.equal(browsersInPersonsHands(start), 0);
  notePersonUsedBrowser("ben", start);
  notePersonUsedBrowser("ada", start + 1_000);
  notePersonUsedBrowser("ben", start + 2_000);
  assert.equal(browsersInPersonsHands(start + 2_000), 2, "two browsers, however many clicks");
  assert.equal(browsersInPersonsHands(start + 1_000 + TAKEOVER_LIMITS.watchHandsAwakeMs), 1, "ada's last use is long enough ago");
  assert.equal(browsersInPersonsHands(start + 2_000 + TAKEOVER_LIMITS.watchHandsAwakeMs), 0);
});

test("a watch says when the person used the page, and not when they only said where they draw", async () => {
  const ctx = new FakeContext();
  const page = new FakePage(ctx);
  const socket = new FakeSocket();
  const { watch } = handed(page);
  let used = 0;
  const session = await runBrowserWatch(socket, { watch, ...watchOptions, onPersonInput: () => void (used += 1) });
  socket.message({ type: "size", width: 800, height: 600 });
  await tick();
  assert.equal(used, 0);
  socket.message({ type: "mouse", action: "down", x: 1, y: 1 });
  socket.message({ type: "text", text: "x" });
  await tick();
  assert.equal(used, 2);
  await session.end("test over");

  // Without hands nothing the watcher sends is a use of the page.
  const looking = new FakeSocket();
  const { watch: onlyLooks } = watched(page);
  let lookedUsed = 0;
  const glance = await runBrowserWatch(looking, { watch: onlyLooks, ...watchOptions, onPersonInput: () => void (lookedUsed += 1) });
  looking.message({ type: "mouse", action: "down", x: 1, y: 1 });
  await tick();
  assert.equal(lookedUsed, 0);
  await glance.end("test over");
});
