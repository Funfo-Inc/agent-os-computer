// Browser takeover: a user drives an agent's Chromium by hand, over a socket.
//
// The agent hits something only a person can finish — a bot check (reCAPTCHA,
// "verify you are human"), an SMS code, an authenticator code — and calls
// `browser_request_takeover`, which puts a card in the chat and ends the turn.
// "Take control" on that card opens a socket here (authenticated by the
// short-lived token the control plane minted, see browser-takeover-token.ts),
// and this module:
//
//   - streams the agent's CURRENT page down as JPEG frames (a CDP
//     `Page.startScreencast`, the same capture `browser_record` uses), and
//   - applies the user's mouse / keyboard input to that page through Playwright.
//
// Nothing here is a second browser: the user is in the agent's own Chromium,
// against the agent's own profile, so whatever they sign into is what the
// agent finds signed in on its next turn. When they hand back (or the socket
// drops, or the session cap lapses), the screencast stops and the browser is
// released to the agent.
//
// Popups follow: a sign-in that opens an OAuth window would otherwise leave the
// user staring at the frozen opener, so a page the context opens during the
// takeover becomes the streamed page until it closes.
//
// A WATCH is the same picture with nothing held (`runBrowserWatch`): the
// Browser tab beside a chat shows the agent's browser while the agent works,
// in the Mac app and in the cloud. There the person's clicks and keys reach
// the page too, at any time and without taking anything from the agent
// (`WatchHands`, browser-shared-hands.ts): the two share one browser, as a
// person and an agent share the browser of a coding app. And the picture
// itself is the client's to size (`fitPicture`): it says where it draws, and
// gets frames that large and no larger.
//
// Pure-ish by construction: the session runs against structural Page / socket
// shapes so the unit test can drive it with fakes, and the only module-level
// state is the "who is being taken over right now" registry the busy probe
// reads (`/admin/active-runs` counts these so the idle sweep never scales a
// runtime to zero under a person's hands).

import type { WebSocket } from "ws";

export const BROWSER_TAKEOVER_PATH = "/browser/takeover";

export const TAKEOVER_LIMITS = {
  /** A takeover is a moment's help, not a workstation: cap it so a forgotten tab can't pin the runtime awake. */
  maxSessionMs: 15 * 60_000,
  /** Frame encoding. Quality/size are tuned for readable form text at a modest bit rate. */
  jpegQuality: 60,
  /** The same, where the picture never leaves the person's own computer (a local edition). */
  sharpJpegQuality: 90,
  /** The smallest picture a client can ask for, as a share of the viewport: a quarter (320 x 200). */
  minPictureShare: 0.25,
  /** How often a watch looks for the tab to show (it follows the agent from tab to tab). */
  watchLookMs: 700,
  /**
   * The least time between two frames of a watch in the cloud, where every
   * frame crosses the internet: about eight a second. A takeover (someone
   * doing a step by hand) and a person's own computer are not held back.
   */
  cloudWatchFrameGapMs: 125,
  /**
   * How long a person's click or key in a watch keeps the agent computer
   * awake (`/admin/active-runs`). Looking keeps nothing awake: only using the
   * page does, as a takeover does.
   */
  watchHandsAwakeMs: 10 * 60_000,
  /**
   * Hold frames back while the socket has this much unsent, newest kept: a
   * slow link shows a slower picture, not a stale one (`pictureSender`).
   */
  maxBufferedBytes: 2 * 1024 * 1024,
  /** How often a frame held back by a full socket tries again. */
  backlogRetryMs: 100,
  /** Liveness ping cadence. A peer that misses two rounds is gone: detection inside ~60s, not ~15min. */
  heartbeatMs: 30_000,
  /** How long a socket has to answer the probe that decides whether a NEW controller may evict it. */
  probeTimeoutMs: 2_000,
} as const;

// --- The picture --------------------------------------------------------------

/** How the page is drawn for the person looking at it. */
export type TakeoverPicture = {
  /** JPEG quality, 1 to 100. */
  quality: number;
  /**
   * Device pixels the browser draws per CSS pixel (tools/browser-sharp.ts).
   * A frame can be this many times the viewport, and never more: Chromium
   * captures the pixels the window really has.
   */
  scale: number;
  /** Frames as binary socket messages, one JPEG each, instead of base64 inside JSON. */
  binary: boolean;
  /** How long a person may hold the controls, in ms. 0 is no limit. */
  maxMs: number;
  /**
   * The client may give the page the shape of the place it is drawn in (see
   * `PageShaper`). Off, the page keeps its own shape and the picture is
   * fitted inside the place.
   */
  fill: boolean;
  /**
   * The least time between two frames sent, in ms; 0 sends every frame the
   * browser paints. A frame that comes sooner waits, and a newer one takes
   * its place, so the last picture of a change is always the one shown.
   */
  frameGapMs: number;
};

/** What every agent computer sent before a client could ask for anything else. */
export const DEFAULT_TAKEOVER_PICTURE: TakeoverPicture = {
  quality: TAKEOVER_LIMITS.jpegQuality,
  scale: 1,
  binary: false,
  maxMs: TAKEOVER_LIMITS.maxSessionMs,
  fill: false,
  frameGapMs: 0,
};

/**
 * The picture for this agent computer and this client.
 *
 * A local edition draws its browser at `scale` pixels per CSS pixel and sends
 * the picture a few centimetres, so it is as sharp as the screen showing it,
 * at a quality where text has no halo, and nothing ends it: there is no
 * sleeping computer for a forgotten tab to keep awake. The cloud keeps the
 * picture it had, which crosses the internet on every frame.
 */
export function takeoverPicture(input: { local: boolean; scale: number; binary: boolean }): TakeoverPicture {
  if (!input.local) return { ...DEFAULT_TAKEOVER_PICTURE, binary: input.binary };
  return {
    quality: TAKEOVER_LIMITS.sharpJpegQuality,
    scale: input.scale >= 1 ? input.scale : 1,
    binary: input.binary,
    maxMs: 0,
    // One person's own computer, looking at their own agent's browser in a
    // panel they size as they like: the page fills it. In the cloud the view
    // is a dialog of one shape, and the page keeps the shape the agent knows.
    fill: true,
    frameGapMs: 0,
  };
}

/**
 * The picture for a watch: the Browser tab beside a chat.
 *
 * On a person's own computer it is the takeover's picture there. In the cloud
 * it is as sharp as the browser draws (`scale`, double since 0.370.0:
 * tools/browser-sharp.ts) at quality 60, and frames come at most about eight
 * a second (`cloudWatchFrameGapMs`): a watch can stay open on a page the
 * agent scrolls for minutes, and every frame crosses the internet. The page
 * takes the shape of the card it is drawn in, as on the Mac: a panel beside a
 * chat is whatever shape the person made it. Nothing ends a watch: it holds
 * nothing, so it keeps nothing awake.
 */
export function watchPicture(input: { local: boolean; scale: number; binary: boolean }): TakeoverPicture {
  if (input.local) return takeoverPicture(input);
  return {
    ...DEFAULT_TAKEOVER_PICTURE,
    scale: input.scale >= 1 ? input.scale : 1,
    binary: input.binary,
    maxMs: 0,
    fill: true,
    frameGapMs: TAKEOVER_LIMITS.cloudWatchFrameGapMs,
  };
}

/**
 * The frame size to capture at: the page's shape, as large as the place the
 * client draws it in (`asked`, in device pixels), within what the browser has.
 *
 * Until a client says where it draws, a frame is one pixel per CSS pixel, as
 * it always was: a client that never asks gets exactly the old picture.
 * Sending more pixels than the screen shows costs an encode, a megabyte and a
 * decode per frame for nothing, so a narrow panel gets a small frame, drawn
 * from the same sharp page.
 */
export function fitPicture(
  asked: { width: number; height: number } | null,
  viewport: { width: number; height: number },
  scale: number,
): { width: number; height: number } {
  if (!asked) return { width: viewport.width, height: viewport.height };
  const most = scale >= 1 ? scale : 1;
  const fit = Math.min(asked.width / viewport.width, asked.height / viewport.height);
  const share = Math.min(most, Math.max(TAKEOVER_LIMITS.minPictureShare, Number.isFinite(fit) ? fit : 1));
  return { width: Math.round(viewport.width * share), height: Math.round(viewport.height * share) };
}

// --- Where the runtime will point a browser ---------------------------------

/** A page is "blank" when nothing has been loaded into it yet. */
export function isBlankTakeoverPage(url: string | null | undefined): boolean {
  const value = (url ?? "").trim();
  return value === "" || value === "about:blank" || value === "chrome://newtab/";
}

/**
 * A URL the runtime may navigate its own browser to on the client's say-so, or
 * null. Two callers: the page a fresh takeover opens on, and the address bar in
 * the live view.
 *
 * Validated rather than trusted: http(s) only, never `file:`/`chrome:`/`data:`/
 * `javascript:`, which are the schemes that would turn "open this login page"
 * into "read this box's disk". Not a privilege boundary — whoever holds the
 * controls can already browse anywhere by hand — but the runtime should not be
 * the one typing a local path into its own browser.
 */
export function takeoverStartUrl(value: string | null | undefined): string | null {
  const raw = (value ?? "").trim();
  if (!raw || raw.length > 2000) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  return parsed.toString();
}

// --- Structural shapes ------------------------------------------------------
// Playwright is not a direct dependency of the runtime (it arrives through
// agent-browser), so the page is typed by what this module actually calls.

export type TakeoverMouseButton = "left" | "right" | "middle";

export type TakeoverPageLike = {
  url(): string;
  title(): Promise<string>;
  isClosed(): boolean;
  on(event: string, handler: (...args: never[]) => void): unknown;
  off(event: string, handler: (...args: never[]) => void): unknown;
  context(): TakeoverContextLike;
  mouse: {
    move(x: number, y: number): Promise<void>;
    down(options?: { button?: TakeoverMouseButton; clickCount?: number }): Promise<void>;
    up(options?: { button?: TakeoverMouseButton; clickCount?: number }): Promise<void>;
    wheel(deltaX: number, deltaY: number): Promise<void>;
  };
  keyboard: {
    press(key: string): Promise<void>;
    insertText(text: string): Promise<void>;
  };
  // History + reload, for the toolbar in the live view. Playwright resolves
  // `goBack`/`goForward` to null (rather than throwing) at the ends of the
  // history, so "nothing to go back to" needs no special case.
  goBack(options?: Record<string, unknown>): Promise<unknown>;
  goForward(options?: Record<string, unknown>): Promise<unknown>;
  reload(options?: Record<string, unknown>): Promise<unknown>;
  goto(url: string, options?: Record<string, unknown>): Promise<unknown>;
  /** The page's size in CSS pixels, as Playwright set it; null when it follows its window. */
  viewportSize?(): { width: number; height: number } | null;
};

export type TakeoverContextLike = {
  newCDPSession(page: unknown): Promise<unknown>;
  on(event: string, handler: (...args: never[]) => void): unknown;
  off(event: string, handler: (...args: never[]) => void): unknown;
};

type CdpSessionLike = {
  send(method: string, params?: Record<string, unknown>): Promise<unknown>;
  on(event: string, handler: (payload: never) => void): void;
  detach(): Promise<void>;
};

/** What the session needs from a socket — the `ws` WebSocket satisfies it. */
export type TakeoverSocketLike = {
  /** Text for everything said; bytes for a frame sent as a picture (`TakeoverPicture.binary`). */
  send(data: string | Uint8Array): void;
  close(code?: number, reason?: string): void;
  on(event: "message" | "close" | "error" | "pong", handler: (...args: never[]) => void): unknown;
  readonly bufferedAmount: number;
  /**
   * Liveness probe. A browser that is closed, asleep or off the network sends
   * no close frame, so without this the session is only reaped by the 15-minute
   * cap — holding the agent out of its own browser, holding a slot against the
   * per-runtime browser cap, and keeping the agent computer awake all the while.
   * Optional so a caller can pass a socket that cannot ping (a test fake).
   */
  ping?(): void;
  /** Drop a socket that failed the probe; `close()` waits for a handshake that will never come. */
  terminate?(): void;
};

/**
 * Gives a page the shape of the place it is drawn in (tools/browser.ts).
 *
 * The agent's browser is 1280 x 800, and a panel beside a chat is whatever
 * shape the person made it. Fitting the one inside the other leaves a band of
 * nothing, so the page is made as tall as the panel is, at the width it had:
 * the same layout and the same size of text, more or less of the page. It is
 * the agent's real page that changes, which is why the width never does, why
 * the height has limits, and why it goes back when nobody is looking.
 */
export type PageShaper = {
  /**
   * Make `page` this tall. Resolves to the size it has then (the height is
   * kept within limits), or null when it may not change now.
   */
  reshape(page: TakeoverPageLike, height: number): Promise<{ width: number; height: number } | null>;
  /** This session is done with `page`: it goes back to its own shape once no session shapes it. */
  release(page: TakeoverPageLike): void;
};

/** The browser a takeover drives, as handed over by tools/browser.ts. */
export type TakeoverBrowserHold = {
  page: TakeoverPageLike;
  viewport: { width: number; height: number };
  /** Where to point the stream after a popup closes: the agent's active page, if any. */
  fallbackPage(): TakeoverPageLike | null;
  /** How this session gives the page the shape of the place it is drawn in, where it may. */
  shaper?: PageShaper;
  /** Give the browser back to the agent. Idempotent. */
  release(): void;
};

// --- Client → runtime input --------------------------------------------------

export type TakeoverInput =
  | {
      type: "mouse";
      action: "move" | "down" | "up" | "wheel";
      x: number;
      y: number;
      button: TakeoverMouseButton;
      clickCount: number;
      deltaX: number;
      deltaY: number;
    }
  | { type: "key"; key: string }
  | { type: "text"; text: string }
  | { type: "nav"; action: "back" | "forward" | "reload" }
  | { type: "goto"; url: string }
  /**
   * Where the client draws the picture, in device pixels (see `fitPicture`).
   * `fill`: the place can be any shape, and the page should take it.
   */
  | { type: "size"; width: number; height: number; fill: boolean }
  /**
   * A watch with hands only: open the agent's browser for this conversation
   * when it is closed, at `url` when one is named (see `WatchHands.open`).
   */
  | { type: "open"; url: string | null }
  | { type: "end" };

/** Keys the client may press by NAME (everything printable arrives as `text`). */
const NAMED_KEYS = new Set([
  "Enter",
  "Tab",
  "Backspace",
  "Delete",
  "Escape",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "Insert",
  "Space",
  "F1",
  "F2",
  "F3",
  "F4",
  "F5",
  "F6",
  "F7",
  "F8",
  "F9",
  "F10",
  "F11",
  "F12",
]);

/**
 * Single-character keys that make sense with a modifier: select-all, undo,
 * redo. Deliberately the same three the live view sends and no more — the
 * runtime is the authoritative gate, so it should not accept a wider set than
 * its own client offers just because a hand-rolled socket could ask.
 */
const CHORD_KEYS = /^[azy]$/;

/**
 * Turn a client key event into the Playwright chord to press, or null when it
 * should be ignored. The client already keeps printable typing out of here (it
 * arrives as `text`, which is what makes IME composition — Japanese input —
 * work), so this is about named keys and a few chords.
 *
 * `meta` maps to Control: the remote Chromium runs on Linux, where select-all
 * is Ctrl+A, while the person pressing it is most likely on a Mac.
 */
export function normalizeTakeoverKey(input: {
  key: string;
  shift?: boolean;
  ctrl?: boolean;
  alt?: boolean;
  meta?: boolean;
}): string | null {
  const key = input.key === " " ? "Space" : input.key;
  const control = Boolean(input.ctrl || input.meta);
  if (!NAMED_KEYS.has(key) && !(control && CHORD_KEYS.test(key))) return null;
  // Alt chords are menu accelerators on Linux Chromium; nothing useful in a page.
  if (input.alt) return null;
  const mods: string[] = [];
  if (control) mods.push("Control");
  if (input.shift) mods.push("Shift");
  return [...mods, key].join("+");
}

function finite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * Validate one client message into a `TakeoverInput`, clamping coordinates to
 * the viewport. Returns null for anything malformed — a takeover socket is a
 * user's browser, and a stray message must be dropped, never thrown on.
 */
export function parseTakeoverInput(
  raw: unknown,
  viewport: { width: number; height: number },
): TakeoverInput | null {
  if (!raw || typeof raw !== "object") return null;
  const msg = raw as Record<string, unknown>;
  switch (msg.type) {
    case "mouse": {
      const action = msg.action;
      if (action !== "move" && action !== "down" && action !== "up" && action !== "wheel") return null;
      const x = finite(msg.x);
      const y = finite(msg.y);
      if (x === null || y === null) return null;
      const button =
        msg.button === "right" || msg.button === "middle" ? msg.button : ("left" as const);
      const clickCount = Math.min(3, Math.max(1, Math.round(finite(msg.clickCount) ?? 1)));
      return {
        type: "mouse",
        action,
        x: Math.min(viewport.width, Math.max(0, x)),
        y: Math.min(viewport.height, Math.max(0, y)),
        button,
        clickCount,
        deltaX: Math.min(2000, Math.max(-2000, finite(msg.deltaX) ?? 0)),
        deltaY: Math.min(2000, Math.max(-2000, finite(msg.deltaY) ?? 0)),
      };
    }
    case "key": {
      if (typeof msg.key !== "string" || !msg.key) return null;
      const key = normalizeTakeoverKey({
        key: msg.key,
        shift: msg.shift === true,
        ctrl: msg.ctrl === true,
        alt: msg.alt === true,
        meta: msg.meta === true,
      });
      return key ? { type: "key", key } : null;
    }
    case "text": {
      if (typeof msg.text !== "string" || !msg.text) return null;
      // A paste of a whole document is not typing; keep it to something a
      // form field would take.
      return { type: "text", text: msg.text.slice(0, 4096) };
    }
    case "nav": {
      const action = msg.action;
      if (action !== "back" && action !== "forward" && action !== "reload") return null;
      return { type: "nav", action };
    }
    case "goto": {
      // The address bar. Whoever holds the controls can already browse
      // anywhere by clicking, so this adds no reach — but the scheme check is
      // what keeps the runtime from opening a local path on their say-so.
      const url = takeoverStartUrl(typeof msg.url === "string" ? msg.url : null);
      return url ? { type: "goto", url } : null;
    }
    case "size": {
      const width = finite(msg.width);
      const height = finite(msg.height);
      if (width === null || height === null || width < 1 || height < 1) return null;
      return {
        type: "size",
        width: Math.min(16384, Math.round(width)),
        height: Math.min(16384, Math.round(height)),
        fill: msg.fill === true,
      };
    }
    case "open":
      // The address is the client's, so it is checked like the address bar's:
      // one the runtime will not open is left out, and the browser opens blank.
      return { type: "open", url: takeoverStartUrl(typeof msg.url === "string" ? msg.url : null) };
    case "end":
      return { type: "end" };
    default:
      return null;
  }
}

/** Apply one validated input to a page. Errors propagate — the caller decides what a dead page means. */
export async function applyTakeoverInput(page: TakeoverPageLike, input: TakeoverInput): Promise<void> {
  switch (input.type) {
    case "mouse":
      // Playwright's button events land wherever the pointer last was, so
      // every action re-asserts the position first.
      await page.mouse.move(input.x, input.y);
      if (input.action === "down") {
        await page.mouse.down({ button: input.button, clickCount: input.clickCount });
      } else if (input.action === "up") {
        await page.mouse.up({ button: input.button, clickCount: input.clickCount });
      } else if (input.action === "wheel") {
        await page.mouse.wheel(input.deltaX, input.deltaY);
      }
      return;
    case "key":
      await page.keyboard.press(input.key);
      return;
    case "text":
      await page.keyboard.insertText(input.text);
      return;
    case "nav": {
      // `domcontentloaded` rather than `load`: the person is watching, and a
      // page whose images are still arriving is already usable.
      const options = { waitUntil: "domcontentloaded", timeout: 30_000 };
      if (input.action === "back") await page.goBack(options);
      else if (input.action === "forward") await page.goForward(options);
      else await page.reload(options);
      return;
    }
    case "goto":
      await page.goto(input.url, { waitUntil: "domcontentloaded", timeout: 30_000 });
      return;
    case "size":
    case "open":
    case "end":
      return;
  }
}

// --- One page's picture ------------------------------------------------------

type ScreencastFramePayload = { data: string; sessionId: number };

type PageStream = {
  /** Start the picture again at the size wanted now. */
  resize(): Promise<void>;
  /** Stop the picture and let go of the page. */
  close(): Promise<void>;
};

/**
 * Stream one page: its frames, its main-frame navigations and its closing.
 * Shared by a takeover and a watch, which differ in who may touch the page,
 * not in how it is shown.
 */
async function openPageStream(
  page: TakeoverPageLike,
  deps: {
    quality: number;
    /** The frame size wanted now. Read at each start, so a resize just starts again. */
    size: () => { width: number; height: number };
    /** One frame: a JPEG, base64. */
    frame: (data: string) => void;
    navigated: () => void;
    closed: () => void;
  },
): Promise<PageStream> {
  const session = (await page.context().newCDPSession(page)) as CdpSessionLike;
  let streaming = true;

  session.on("Page.screencastFrame", (payload: never) => {
    const frame = payload as ScreencastFramePayload;
    // Ack first — an unacked frame stalls the whole screencast.
    void session.send("Page.screencastFrameAck", { sessionId: frame.sessionId }).catch(() => undefined);
    if (!streaming || typeof frame.data !== "string") return;
    deps.frame(frame.data);
  });

  const onNavigated = (frame: never) => {
    // Only the main frame's navigations change the address the user sees.
    const parent = (frame as { parentFrame?: () => unknown }).parentFrame?.();
    if (parent || !streaming) return;
    deps.navigated();
  };
  const onClose = () => {
    if (streaming) deps.closed();
  };
  page.on("framenavigated", onNavigated as never);
  page.on("close", onClose as never);

  let running = { width: 0, height: 0 };
  const start = async () => {
    const size = deps.size();
    running = size;
    await session.send("Page.startScreencast", {
      format: "jpeg",
      quality: deps.quality,
      maxWidth: size.width,
      maxHeight: size.height,
      everyNthFrame: 1,
    });
  };
  await start();

  return {
    resize: async () => {
      if (!streaming) return;
      // A panel being dragged asks many times; by the time this runs, the
      // size wanted may be the one already running.
      const wanted = deps.size();
      if (wanted.width === running.width && wanted.height === running.height) return;
      await session.send("Page.stopScreencast").catch(() => undefined);
      if (streaming) await start();
    },
    close: async () => {
      if (!streaming) return;
      streaming = false;
      page.off("framenavigated", onNavigated as never);
      page.off("close", onClose as never);
      await session.send("Page.stopScreencast").catch(() => undefined);
      await session.detach().catch(() => undefined);
    },
  };
}

/** A page's address and title, whatever state it is in. */
async function describePage(page: TakeoverPageLike): Promise<{ url: string; title: string }> {
  let title = "";
  try {
    title = await page.title();
  } catch {
    /* mid-navigation */
  }
  let url = "";
  try {
    url = page.url();
  } catch {
    /* closed */
  }
  return { url, title };
}

/**
 * What both kinds of session send down a socket: text, and frames in the form
 * the client asked for.
 *
 * While the socket has too much unsent, a frame waits instead of going, a
 * newer one takes its place, and the newest goes once the socket has room: a
 * slow link shows a slower picture, not a stale one. It used to be dropped,
 * and a page that has stopped changing sends no more frames, so the picture
 * could stay behind for good. That is what a panel resized on a slow link
 * showed (2026-12-07, with the cloud's double-density frames): the page took
 * the panel's new shape, the frame of it was dropped, and the picture caught
 * up only when a hover made the page paint again.
 */
export function pictureSender(socket: TakeoverSocketLike, picture: TakeoverPicture, clock: FrameClock = REAL_FRAME_CLOCK) {
  const send = (payload: Record<string, unknown>) => {
    try {
      socket.send(JSON.stringify(payload));
    } catch {
      /* socket gone; the close handler ends the session */
    }
  };
  let held: string | null = null;
  let retry: { cancel(): void } | null = null;
  let stopped = false;
  const now = (data: string) => {
    if (stopped) return;
    if (socket.bufferedAmount > TAKEOVER_LIMITS.maxBufferedBytes) {
      held = data;
      retry ??= clock.after(TAKEOVER_LIMITS.backlogRetryMs, () => {
        retry = null;
        const next = held;
        held = null;
        if (next !== null) now(next);
      });
      return;
    }
    held = null;
    if (!picture.binary) return send({ type: "frame", data });
    try {
      socket.send(Buffer.from(data, "base64"));
    } catch {
      /* socket gone */
    }
  };
  const paced = paceFrames(now, picture.frameGapMs, clock);
  return {
    send,
    frame: paced.frame,
    dropFrame: () => {
      paced.drop();
      held = null;
    },
    stopFrames: () => {
      paced.stop();
      stopped = true;
      held = null;
      retry?.cancel();
      retry = null;
    },
  };
}

/** The clock frames are paced by; the test passes its own. */
export type FrameClock = {
  now(): number;
  after(ms: number, run: () => void): { cancel(): void };
};

const REAL_FRAME_CLOCK: FrameClock = {
  now: () => Date.now(),
  after: (ms, run) => {
    const timer = setTimeout(run, ms);
    timer.unref?.();
    return { cancel: () => clearTimeout(timer) };
  },
};

/**
 * At most one frame every `gapMs`. A frame that comes sooner waits for the gap
 * to end, and a newer one replaces it while it waits: the browser paints a
 * page that is still changing many times, and only the latest of those is
 * worth sending. So the picture is never left on a frame that is out of date
 * once the page stops changing, which is what holding back the browser's own
 * screencast would risk. `gapMs` 0 sends each frame as it comes.
 */
export function paceFrames(
  send: (data: string) => void,
  gapMs: number,
  clock: FrameClock = REAL_FRAME_CLOCK,
): { frame(data: string): void; drop(): void; stop(): void } {
  if (!(gapMs > 0)) return { frame: send, drop: () => undefined, stop: () => undefined };
  let lastAt = Number.NEGATIVE_INFINITY;
  let waiting: string | null = null;
  let timer: { cancel(): void } | null = null;
  let stopped = false;
  const flush = () => {
    timer = null;
    if (stopped || waiting === null) return;
    const data = waiting;
    waiting = null;
    lastAt = clock.now();
    send(data);
  };
  return {
    frame: (data) => {
      if (stopped) return;
      const wait = lastAt + gapMs - clock.now();
      if (wait <= 0 && !timer) {
        lastAt = clock.now();
        send(data);
        return;
      }
      waiting = data;
      timer ??= clock.after(Math.max(0, wait), flush);
    },
    drop: () => {
      waiting = null;
    },
    stop: () => {
      stopped = true;
      waiting = null;
      timer?.cancel();
      timer = null;
    },
  };
}

/**
 * The size of the page a session shows, kept in step with the place the
 * client draws it in. Both kinds of session have one.
 *
 * `place` is what the client says: how large the place is, and whether the
 * page should take its shape. `fit` then gives a page that shape where it is
 * asked for and allowed (`TakeoverPicture.fill`, a `PageShaper`), and learns
 * the size the page really has. `size` is the frame to capture at.
 */
function pageFrame(input: {
  base: { width: number; height: number };
  picture: TakeoverPicture;
  shaper: PageShaper | undefined;
  /** The page's size changed: the client maps its clicks through it. */
  changed: (viewport: { width: number; height: number }) => void;
}) {
  let viewport = { width: input.base.width, height: input.base.height };
  let asked: { width: number; height: number } | null = null;
  let fill = false;
  /** The page this session has given a shape to, and must let go of. */
  let shaped: TakeoverPageLike | null = null;
  return {
    viewport: () => viewport,
    size: () => fitPicture(asked, viewport, input.picture.scale),
    place: (next: { width: number; height: number; fill: boolean }) => {
      asked = { width: next.width, height: next.height };
      fill = next.fill && input.picture.fill && Boolean(input.shaper);
    },
    fit: async (page: TakeoverPageLike | null): Promise<void> => {
      if (!page) return;
      let next = page.viewportSize?.() ?? input.base;
      if (fill && asked && input.shaper) {
        const wanted = Math.round((next.width * asked.height) / asked.width);
        const got = await input.shaper.reshape(page, wanted).catch(() => null);
        if (got) {
          next = got;
          shaped = page;
        }
      }
      if (next.width === viewport.width && next.height === viewport.height) return;
      viewport = { width: next.width, height: next.height };
      input.changed(viewport);
    },
    leave: (page: TakeoverPageLike | null) => {
      if (!page || shaped !== page) return;
      shaped = null;
      input.shaper?.release(page);
    },
  };
}

// --- Liveness ------------------------------------------------------------------
// A close frame only arrives if the peer can send one. A slept laptop, a
// dropped network or a killed browser sends nothing, and a session would
// otherwise sit here until its cap: with the agent locked out of its own
// browser, a browser slot held against the runtime cap, and the idle sweep
// seeing an active takeover so the whole agent computer stays awake.

type PeerWatch = {
  /**
   * Ping the peer and resolve whether it answered inside `ms`. Resolves true
   * when the socket cannot be probed at all: never call a peer gone on a guess.
   */
  isAlive(ms: number): Promise<boolean>;
  stop(): void;
};

function watchPeer(
  socket: TakeoverSocketLike,
  input: { beatMs: number; ended: () => boolean; gone: () => void },
): PeerWatch {
  const pongWaiters = new Set<(alive: boolean) => void>();
  let answered = true;
  let heartbeat: NodeJS.Timeout | undefined;
  socket.on("pong", (() => {
    answered = true;
    for (const waiter of [...pongWaiters]) waiter(true);
  }) as never);

  const isAlive = (ms: number): Promise<boolean> =>
    new Promise<boolean>((resolve) => {
      if (input.ended()) return resolve(false);
      if (typeof socket.ping !== "function") return resolve(true);
      let settled = false;
      const settle = (alive: boolean) => {
        if (settled) return;
        settled = true;
        pongWaiters.delete(settle);
        clearTimeout(deadline);
        resolve(alive);
      };
      const deadline = setTimeout(() => settle(false), ms);
      deadline.unref?.();
      pongWaiters.add(settle);
      try {
        socket.ping();
      } catch {
        settle(false);
      }
    });

  if (input.beatMs > 0 && typeof socket.ping === "function") {
    heartbeat = setInterval(() => {
      if (input.ended()) return;
      if (!answered) {
        // Missed a full round: the peer is gone.
        input.gone();
        return;
      }
      answered = false;
      try {
        socket.ping!();
      } catch {
        /* the close/error handler will take it from here */
      }
    }, input.beatMs);
    heartbeat.unref?.();
  }

  return { isAlive, stop: () => clearInterval(heartbeat) };
}

// --- The session -------------------------------------------------------------

export type TakeoverSessionDeps = {
  hold: TakeoverBrowserHold;
  /** How the page is drawn, and for how long; defaults to DEFAULT_TAKEOVER_PICTURE. */
  picture?: TakeoverPicture;
  /** Session cap; defaults to the picture's (`maxMs`). 0 is no cap. */
  maxMs?: number;
  /** Liveness ping cadence; defaults to TAKEOVER_LIMITS.heartbeatMs. 0 disables it. */
  heartbeatMs?: number;
  log?: (message: string) => void;
};

export type TakeoverSession = {
  /** Stop streaming, tell the client why, close the socket, release the browser. Idempotent. */
  end(reason: string): Promise<void>;
  /**
   * Ping the peer and resolve whether it answered inside `ms`. Used to decide
   * whether a second controller is arriving because the first one's connection
   * died (evict it) or because two people are genuinely competing (refuse).
   * Resolves true when the socket cannot be probed at all — refusing is the
   * safe answer when we cannot tell.
   */
  isAlive(ms: number): Promise<boolean>;
};

/**
 * Run one takeover over an open socket. Resolves once the session is wired
 * (first page attached, `ready` sent); the session then lives until the socket
 * closes, the client sends `end`, the cap lapses, or the last page closes.
 */
export async function runBrowserTakeover(
  socket: TakeoverSocketLike,
  deps: TakeoverSessionDeps,
): Promise<TakeoverSession> {
  const { hold } = deps;
  const log = deps.log ?? (() => undefined);
  const picture = deps.picture ?? DEFAULT_TAKEOVER_PICTURE;
  let ended = false;
  let current: TakeoverPageLike | null = null;
  let stream: PageStream | null = null;
  let timer: NodeJS.Timeout | undefined;
  // Input is applied strictly in order: overlapping Playwright calls on one
  // page interleave badly (a `down` racing its `move`).
  let queue: Promise<void> = Promise.resolve();
  const { send, frame, stopFrames } = pictureSender(socket, picture);
  const shown = pageFrame({
    base: hold.viewport,
    picture,
    shaper: hold.shaper,
    changed: (viewport) => send({ type: "viewport", viewport }),
  });

  const end = async (reason: string): Promise<void> => {
    if (ended) return;
    ended = true;
    clearTimeout(timer);
    peer.stop();
    try {
      hold.page.context().off("page", onPopup as never);
    } catch {
      /* context gone */
    }
    if (stream) await stream.close().catch(() => undefined);
    stopFrames();
    shown.leave(current);
    send({ type: "ended", reason });
    try {
      socket.close(1000, reason);
    } catch {
      /* already closed */
    }
    hold.release();
    log(`takeover ended (${reason})`);
  };

  const attach = async (page: TakeoverPageLike): Promise<void> => {
    if (ended) return;
    if (stream) await stream.close().catch(() => undefined);
    stream = null;
    shown.leave(current);
    current = page;
    await shown.fit(page);
    stream = await openPageStream(page, {
      quality: picture.quality,
      size: shown.size,
      frame: (data) => {
        if (!ended && current === page) frame(data);
      },
      navigated: () => {
        void describePage(page).then((info) => {
          if (current === page && !ended) send({ type: "url", ...info });
        });
      },
      closed: () => {
        if (current !== page || ended) return;
        const next = hold.fallbackPage();
        if (next && next !== page && !next.isClosed()) {
          void attach(next).catch((err) => {
            log(`could not follow back after popup closed: ${err instanceof Error ? err.message : String(err)}`);
            void end("page-closed");
          });
        } else {
          void end("page-closed");
        }
      },
    });
    send({ type: "url", ...(await describePage(page)) });
  };

  const onPopup = (page: TakeoverPageLike) => {
    if (ended) return;
    void attach(page).catch((err) => {
      log(`could not follow popup: ${err instanceof Error ? err.message : String(err)}`);
    });
  };

  socket.on("message", ((data: unknown, isBinary?: boolean) => {
    if (ended || isBinary) return;
    let raw: unknown;
    try {
      raw = JSON.parse(String(data));
    } catch {
      return;
    }
    const input = parseTakeoverInput(raw, shown.viewport());
    if (!input) return;
    if (input.type === "end") {
      void end("handed-back");
      return;
    }
    if (input.type === "size") {
      shown.place(input);
      // In the same line as the clicks: one that was sent before the page
      // changed shape lands on the page it was aimed at.
      queue = queue
        .then(async () => {
          if (ended) return;
          await shown.fit(current);
          await stream?.resize();
        })
        .catch((err) => {
          log(`could not resize the picture: ${err instanceof Error ? err.message : String(err)}`);
        });
      return;
    }
    queue = queue
      .then(async () => {
        const page = current;
        if (!page || page.isClosed() || ended) return;
        await applyTakeoverInput(page, input);
      })
      .catch((err) => {
        // A closed page or a navigation mid-click; the next frame shows the truth.
        log(`input dropped: ${err instanceof Error ? err.message : String(err)}`);
      });
  }) as never);
  socket.on("close", (() => void end("socket-closed")) as never);
  socket.on("error", (() => void end("socket-error")) as never);

  const peer = watchPeer(socket, {
    beatMs: deps.heartbeatMs ?? TAKEOVER_LIMITS.heartbeatMs,
    ended: () => ended,
    gone: () => {
      // `close()` waits for a handshake that will never come, so drop the
      // socket outright.
      log("peer missed a heartbeat; releasing the browser");
      void end("socket-dead").then(() => {
        try {
          socket.terminate?.();
        } catch {
          /* already gone */
        }
      });
    },
  });

  const maxMs = deps.maxMs ?? picture.maxMs;
  if (maxMs > 0) {
    timer = setTimeout(() => void end("timeout"), maxMs);
    timer.unref?.();
  }

  hold.page.context().on("page", onPopup as never);
  await attach(hold.page);
  send({ type: "ready", viewport: shown.viewport(), ...(await describePage(hold.page)) });
  return { end, isAlive: peer.isAlive };
}

// --- A watch -------------------------------------------------------------------
// The same picture with nothing held: the person looks on while the agent
// works. The agent's tools run as usual, the browser may be closed or evicted
// under the watch, and a watch never opens one by itself. It follows the
// agent, so the tab it shows is asked for again every moment.
//
// A watch may have HANDS (`WatchHands`): what
// the person clicks and types then reaches the tab shown, beside the agent's
// own steps, and they can open the browser when it is closed.

/** What a person's input needs from the browser it lands in (tools/browser.ts). */
export type WatchHands = {
  /**
   * Apply one input of the person's to the tab shown. It may be dropped: an
   * agent's step that uses the pointer is running (browser-shared-hands.ts).
   */
  touch(page: TakeoverPageLike, input: TakeoverInput): Promise<void>;
  /**
   * Open the agent's browser for this conversation: launch it when it is
   * closed, give the conversation a tab when it has none, and point a blank
   * tab at `url`. The one thing a watch does that changes the agent's
   * browser without a page to click on, and only because the person asked.
   */
  open(url: string | null): Promise<void>;
  /** The person's view closed: whatever they held is let go. */
  letGo(): void;
};

/** An agent's browser as a watch sees it (tools/browser.ts). */
export type BrowserWatch = {
  viewport: { width: number; height: number };
  /** How this watch gives the page the shape of the place it is drawn in, where it may. */
  shaper?: PageShaper;
  /**
   * The tab to show now, or null: the browser is closed, or this conversation
   * has no tab in it. Never opens a browser, never opens a tab.
   */
  page(): TakeoverPageLike | null;
  /** The person's hands on the page, where they have them. Absent, a watch only looks. */
  hands?: WatchHands;
};

export type WatchSessionDeps = {
  watch: BrowserWatch;
  picture?: TakeoverPicture;
  /** How often to look for the tab to show; defaults to TAKEOVER_LIMITS.watchLookMs. */
  lookMs?: number;
  /** Liveness ping cadence; defaults to TAKEOVER_LIMITS.heartbeatMs. 0 disables it. */
  heartbeatMs?: number;
  /** The person used the page (anything but saying where they draw, or goodbye). Only with hands. */
  onPersonInput?: () => void;
  log?: (message: string) => void;
};

export type WatchSession = {
  /** Stop streaming, tell the client why, close the socket. Idempotent. */
  end(reason: string): Promise<void>;
  /** Look for the tab to show now, without waiting for the next round. For the unit test. */
  look(): Promise<void>;
};

/**
 * Run one watch over an open socket. Resolves once `ready` is sent; the watch
 * then lives until the socket closes or the client sends `end`. Without hands
 * the only things a watcher can say are where it draws (`size`) and goodbye:
 * a click sent down this socket goes nowhere. With them (`ready` says so),
 * clicks, keys and the address bar reach the tab shown, and `open` opens the
 * browser when there is none.
 */
export async function runBrowserWatch(socket: TakeoverSocketLike, deps: WatchSessionDeps): Promise<WatchSession> {
  const { watch } = deps;
  const log = deps.log ?? (() => undefined);
  const picture = deps.picture ?? DEFAULT_TAKEOVER_PICTURE;
  let ended = false;
  let current: TakeoverPageLike | null = null;
  let stream: PageStream | null = null;
  let looker: NodeJS.Timeout | undefined;
  // One change at a time: a look that finds a new tab must finish attaching
  // before the next look, or a resize, touches the stream.
  let queue: Promise<void> = Promise.resolve();
  // The person's input, in the order it was sent, and in a line of its own:
  // an address that is slow to open must not stop the picture following the
  // agent to another tab.
  let touching: Promise<void> = Promise.resolve();
  const hands = watch.hands;
  const { send, frame, dropFrame, stopFrames } = pictureSender(socket, picture);
  const shown = pageFrame({
    base: watch.viewport,
    picture,
    shaper: watch.shaper,
    changed: (viewport) => send({ type: "viewport", viewport }),
  });

  const end = async (reason: string): Promise<void> => {
    if (ended) return;
    ended = true;
    clearInterval(looker);
    peer.stop();
    hands?.letGo();
    if (stream) await stream.close().catch(() => undefined);
    stream = null;
    stopFrames();
    shown.leave(current);
    send({ type: "ended", reason });
    try {
      socket.close(1000, reason);
    } catch {
      /* already closed */
    }
    log(`watch ended (${reason})`);
  };

  const show = async (page: TakeoverPageLike | null): Promise<void> => {
    if (ended || page === current) return;
    if (stream) await stream.close().catch(() => undefined);
    stream = null;
    // A frame of the tab being left, still waiting for its turn, is not sent.
    dropFrame();
    shown.leave(current);
    current = page;
    if (!page) {
      send({ type: "page", open: false, url: "", title: "" });
      return;
    }
    try {
      await shown.fit(page);
      stream = await openPageStream(page, {
        quality: picture.quality,
        size: shown.size,
        frame: (data) => {
          if (!ended && current === page) frame(data);
        },
        navigated: () => {
          void describePage(page).then((info) => {
            if (current === page && !ended) send({ type: "url", ...info });
          });
        },
        // The next look finds what took its place, if anything did.
        closed: () => void look(),
      });
    } catch (err) {
      // Closed between the look and the attach. Say so, and look again later.
      log(`could not show the page: ${err instanceof Error ? err.message : String(err)}`);
      current = null;
      send({ type: "page", open: false, url: "", title: "" });
      return;
    }
    send({ type: "page", open: true, ...(await describePage(page)) });
  };

  const look = (): Promise<void> => {
    queue = queue
      .then(async () => {
        if (ended) return;
        let page: TakeoverPageLike | null = null;
        try {
          page = watch.page();
          if (page?.isClosed()) page = null;
        } catch {
          page = null;
        }
        await show(page);
      })
      .catch((err) => {
        log(`look failed: ${err instanceof Error ? err.message : String(err)}`);
      });
    return queue;
  };

  socket.on("message", ((data: unknown, isBinary?: boolean) => {
    if (ended || isBinary) return;
    let raw: unknown;
    try {
      raw = JSON.parse(String(data));
    } catch {
      return;
    }
    const input = parseTakeoverInput(raw, shown.viewport());
    if (!input) return;
    if (input.type === "end") {
      void end("closed");
      return;
    }
    if (input.type === "size") {
      shown.place(input);
      queue = queue
        .then(async () => {
          if (ended) return;
          await shown.fit(current);
          await stream?.resize();
        })
        .catch((err) => {
          log(`could not resize the picture: ${err instanceof Error ? err.message : String(err)}`);
        });
      return;
    }
    // Everything else is the person's hands, which only some watches have.
    if (!hands) return;
    deps.onPersonInput?.();
    const open = async (url: string | null) => {
      try {
        await hands.open(url);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        log(`could not open the browser: ${message}`);
        send({ type: "error", error: `The agent's browser could not be opened: ${message}` });
      }
      // Show it now, not at the next round.
      await look();
    };
    touching = touching
      .then(async () => {
        if (ended) return;
        if (input.type === "open") return open(input.url);
        const page = current;
        if (!page || page.isClosed()) {
          // An address typed while the browser is closed opens it there.
          if (input.type === "goto") await open(input.url);
          return;
        }
        await hands.touch(page, input);
      })
      .catch((err) => {
        // A closed page or a navigation mid-click; the next frame shows the truth.
        log(`input dropped: ${err instanceof Error ? err.message : String(err)}`);
      });
  }) as never);
  socket.on("close", (() => void end("socket-closed")) as never);
  socket.on("error", (() => void end("socket-error")) as never);

  const peer = watchPeer(socket, {
    beatMs: deps.heartbeatMs ?? TAKEOVER_LIMITS.heartbeatMs,
    ended: () => ended,
    gone: () => {
      log("peer missed a heartbeat; ending the watch");
      void end("socket-dead").then(() => {
        try {
          socket.terminate?.();
        } catch {
          /* already gone */
        }
      });
    },
  });

  send({ type: "ready", mode: "watch", viewport: shown.viewport(), ...(hands ? { hands: true } : {}) });
  // `ready` first: `current` starts null, so a look that finds no tab sends
  // nothing, and the client must still learn there is none.
  let first: TakeoverPageLike | null = null;
  try {
    first = watch.page();
  } catch {
    first = null;
  }
  if (!first) send({ type: "page", open: false, url: "", title: "" });
  await look();
  const lookMs = deps.lookMs ?? TAKEOVER_LIMITS.watchLookMs;
  if (lookMs > 0) {
    looker = setInterval(() => void look(), lookMs);
    looker.unref?.();
  }
  return { end, look };
}

// --- Registry + socket entry -------------------------------------------------

type ActiveTakeover = {
  startedAt: number;
  /**
   * Null while the session is still wiring up. A second socket arriving in that
   * window is refused rather than allowed to evict: there is nothing to probe
   * yet, and a half-started session is not evidence of a dead one.
   */
  session: TakeoverSession | null;
};

const active = new Map<string, ActiveTakeover>();

/** How many agents' browsers are under a person's control right now. */
export function activeBrowserTakeovers(): number {
  return active.size;
}

/** When a person last used each agent's browser through a watch. */
const handsUsedAt = new Map<string, number>();

/** A person clicked, typed or went somewhere in `agentSlug`'s browser from a watch, just now. */
export function notePersonUsedBrowser(agentSlug: string, now: number = Date.now()): void {
  handsUsedAt.set(agentSlug, now);
}

/**
 * How many agents' browsers a person used from a watch in the last
 * `watchHandsAwakeMs`. The busy probe counts them, as it counts takeovers:
 * someone in the middle of a sign-in in the Browser tab has no run going,
 * and scaling to zero under them would lose it. A watch nobody touches counts
 * for nothing, so a tab left open on a page never keeps the computer awake.
 */
export function browsersInPersonsHands(now: number = Date.now()): number {
  let count = 0;
  for (const [agentSlug, at] of handsUsedAt) {
    if (now - at < TAKEOVER_LIMITS.watchHandsAwakeMs) count += 1;
    else handsUsedAt.delete(agentSlug);
  }
  return count;
}

export function isBrowserTakeoverActive(agentSlug: string): boolean {
  return active.has(agentSlug);
}

/**
 * Serve one takeover socket end to end: refuse a second controller for the
 * same agent, acquire the browser (launching it if the agent has none open),
 * run the session, and release on the way out whatever happened.
 */
export async function attachBrowserTakeover(
  ws: WebSocket,
  input: {
    agentSlug: string;
    acquire: () => Promise<TakeoverBrowserHold>;
    /** How long an incumbent has to answer the eviction probe; defaults to TAKEOVER_LIMITS.probeTimeoutMs. */
    probeMs?: number;
    /** Liveness ping cadence for the session this opens; defaults to TAKEOVER_LIMITS.heartbeatMs. */
    heartbeatMs?: number;
    /** How the page is drawn for this client; defaults to DEFAULT_TAKEOVER_PICTURE. */
    picture?: TakeoverPicture;
    log?: (message: string) => void;
  },
): Promise<void> {
  const log = input.log ?? ((message: string) => console.log(`[browser-takeover:${input.agentSlug}] ${message}`));
  const refuse = (error: string) => {
    try {
      ws.send(JSON.stringify({ type: "error", error }));
    } catch {
      /* gone */
    }
    try {
      ws.close(1008, "refused");
    } catch {
      /* gone */
    }
  };
  // A takeover already registered for this agent is usually the SAME person
  // reconnecting after their connection died — a slept laptop, a closed lid, a
  // dropped network — and the old socket sends no close frame to say so. Ask it
  // whether it is still there before deciding which case this is: a peer that
  // answers is someone genuinely at the controls (refuse, and don't yank the
  // page out from under them); one that does not is gone (evict, so coming back
  // just works instead of waiting out the heartbeat). The token already proved
  // run access to this agent, so evicting grants no reach a fresh session
  // wouldn't have had anyway — it only decides who wins.
  const existing = active.get(input.agentSlug);
  if (existing) {
    const previous = existing.session;
    if (!previous || (await previous.isAlive(input.probeMs ?? TAKEOVER_LIMITS.probeTimeoutMs))) {
      refuse("Someone else is controlling this browser right now. Try again once they hand it back.");
      return;
    }
    log("the previous controller's connection is gone; taking it over");
    await previous.end("superseded").catch(() => undefined);
  }
  const entry: ActiveTakeover = { startedAt: Date.now(), session: null };
  active.set(input.agentSlug, entry);
  // Only ever clear OUR entry: an evicted session's release can land late, and
  // it must not delete the registration of the controller that replaced it.
  const deregister = () => {
    if (active.get(input.agentSlug) === entry) active.delete(input.agentSlug);
  };
  let hold: TakeoverBrowserHold;
  try {
    hold = await input.acquire();
  } catch (err) {
    deregister();
    const message = err instanceof Error ? err.message : String(err);
    log(`could not acquire the browser: ${message}`);
    refuse(`The agent's browser could not be opened: ${message}`);
    return;
  }
  const release = hold.release;
  hold.release = () => {
    deregister();
    release();
  };
  try {
    entry.session = await runBrowserTakeover(ws as unknown as TakeoverSocketLike, {
      hold,
      log,
      heartbeatMs: input.heartbeatMs,
      picture: input.picture,
    });
    log("takeover started");
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log(`takeover failed to start: ${message}`);
    refuse(`Could not start streaming the browser: ${message}`);
    hold.release();
  }
}

/**
 * Serve one watch socket end to end. Any number of views may watch one
 * agent's browser, beside a takeover or not: a watch holds nothing, with
 * hands or without, so there is nobody to refuse and nothing to release.
 */
export async function attachBrowserWatch(
  ws: WebSocket,
  input: {
    agentSlug: string;
    watch: BrowserWatch;
    picture?: TakeoverPicture;
    heartbeatMs?: number;
    lookMs?: number;
    log?: (message: string) => void;
  },
): Promise<void> {
  const log = input.log ?? ((message: string) => console.log(`[browser-watch:${input.agentSlug}] ${message}`));
  try {
    await runBrowserWatch(ws as unknown as TakeoverSocketLike, {
      watch: input.watch,
      picture: input.picture,
      heartbeatMs: input.heartbeatMs,
      lookMs: input.lookMs,
      onPersonInput: () => notePersonUsedBrowser(input.agentSlug),
      log,
    });
    log("watch started");
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log(`watch failed to start: ${message}`);
    try {
      ws.send(JSON.stringify({ type: "error", error: `Could not start streaming the browser: ${message}` }));
    } catch {
      /* gone */
    }
    try {
      ws.close(1011, "failed");
    } catch {
      /* gone */
    }
  }
}
