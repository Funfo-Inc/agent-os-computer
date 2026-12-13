/**
 * Browser side of a takeover: one WebSocket to the runtime's `/browser/takeover`
 * (opened with the short-lived token the takeover-token route minted), JPEG
 * frames coming down, mouse / keyboard input going up.
 *
 * The wire protocol is owned by apps/mastra-runtime/src/browser-takeover.ts;
 * this class only speaks it. It knows nothing about React — the dialog wraps
 * it — so the socket lifecycle can be reasoned about in one place.
 */

import { browserSocketUrl } from "@/lib/runtime/browser-socket-url";

export type TakeoverStatus = "connecting" | "live" | "ended";

/**
 * What an address bar does with whatever someone typed into it.
 *
 * Three cases, in the order every browser resolves them: an absolute URL is
 * taken as written; something that parses as a host gets `https://` (so
 * `mercari.com` works), or `http://` when the host is this computer, because
 * what answers at `localhost:3000` is a dev server an agent started and none
 * of those speak https; anything else is a search, because a dead end is the
 * one thing an address bar must never be. Returns null for empty input.
 *
 * DuckDuckGo for the search: it is the engine the agent computer's browser
 * already uses, because Google serves automated browsers a verification page
 * instead of results.
 *
 * Pure — the unit test and the dialog both import it. Note that an absolute
 * URL is returned VERBATIM, including a `file:` one: refusing it is the
 * runtime's job, since it is the authoritative gate and a hand-rolled client
 * could skip this function entirely.
 */
export function normalizeAddressInput(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) return value;
  if (!/\s/.test(value)) {
    try {
      const candidate = new URL(`https://${value}`);
      const host = candidate.hostname;
      const here = host === "localhost" || host.endsWith(".localhost") || host === "[::1]" || /^127(\.\d{1,3}){3}$/.test(host);
      if (here) return new URL(`http://${value}`).toString();
      // A bare word is a search, not a host.
      if (host.includes(".")) return candidate.toString();
    } catch {
      /* not a host; fall through to search */
    }
  }
  return `https://duckduckgo.com/?q=${encodeURIComponent(value)}`;
}

export type TakeoverPageInfo = { url: string; title: string };

/**
 * `control` is a takeover: the person drives, the agent's browser tools wait.
 * `watch` is the same picture with nobody shut out: the agent goes on
 * working, and what the person does here reaches the page too (`hands`). A
 * watch exists only where the agent computer is a local edition (the Mac app).
 */
export type TakeoverMode = "control" | "watch";

/** How many frame addresses stay usable: the one shown, and the two a slow decode may still hold. */
const KEPT_FRAMES = 3;

export type TakeoverClientEvents = {
  onStatus?: (status: TakeoverStatus) => void;
  /** A frame, as an address the view can paint straight into an <img>. */
  onFrame?: (url: string) => void;
  /**
   * A watch only: whether the agent's browser has a tab for this chat to
   * show. False while the browser is closed; the watch stays and says true
   * when the agent opens one.
   */
  onOpen?: (open: boolean) => void;
  onPage?: (info: TakeoverPageInfo) => void;
  onViewport?: (viewport: { width: number; height: number }) => void;
  /** Something asked for could not be done: before the stream is ready, or after (a browser that would not open). */
  onError?: (message: string) => void;
  /** The runtime ended the session (hand-back, cap, page closed, socket lost). */
  onEnded?: (reason: string) => void;
};

export type TakeoverMouseAction = "move" | "down" | "up" | "wheel";

export class BrowserTakeoverClient {
  private ws: WebSocket | null = null;
  private status: TakeoverStatus = "connecting";
  private endedReason: string | null = null;
  page: TakeoverPageInfo = { url: "", title: "" };
  viewport = { width: 1280, height: 800 };
  /**
   * A watch whose input reaches the page: the person clicks and types in the
   * agent's browser while the agent works. False on a takeover (which always
   * does, and says so by being one) and on an agent computer from before
   * 0.351.0, whose watch only shows.
   */
  hands = false;
  /** Addresses of the newest frames that arrived as pictures, oldest first. */
  private frames: string[] = [];
  /** Where the picture is drawn, said again once the stream is ready. */
  private drawn: { width: number; height: number; fill: boolean } | null = null;

  constructor(private readonly events: TakeoverClientEvents) {}

  /**
   * Open the socket; resolves once the runtime says the stream is ready.
   *
   * `startUrl` is the page the agent asked about. It matters only when the
   * runtime has to LAUNCH the browser for this takeover — a fresh Chromium
   * opens blank, and this view has no address bar — so the runtime navigates
   * there in that case and ignores it otherwise.
   */
  connect(input: {
    wsUrl: string;
    token: string;
    startUrl?: string | null;
    /** Defaults to `control`, the only kind there was. */
    mode?: TakeoverMode;
    /** The chat this is opened from: its tab is the one shown, or handed over. */
    thread?: string | null;
  }): Promise<void> {
    return new Promise((resolve, reject) => {
      // The token rides in the query string because a browser WebSocket cannot
      // set headers. It is short-lived and single-agent scoped for that reason.
      const start = input.startUrl?.trim()
        ? `&url=${encodeURIComponent(input.startUrl.trim())}`
        : "";
      const mode = input.mode === "watch" ? "&mode=watch" : "";
      const thread = input.thread?.trim() ? `&thread=${encodeURIComponent(input.thread.trim())}` : "";
      // Frames as pictures, not as text: a third less to send, and nothing to
      // parse. An agent computer from before this ignores it and sends text.
      const ws = new WebSocket(
        `${browserSocketUrl(input.wsUrl, globalThis.location)}?token=${encodeURIComponent(input.token)}${start}${mode}${thread}&frames=binary`,
      );
      ws.binaryType = "arraybuffer";
      this.ws = ws;
      let settled = false;
      const fail = (message: string) => {
        if (settled) return;
        settled = true;
        reject(new Error(message));
      };
      ws.addEventListener("open", () => {
        // Nothing to say: the token already names the agent.
      });
      ws.addEventListener("error", () => fail("Could not reach the agent computer."));
      ws.addEventListener("close", (event) => {
        if (!settled) {
          fail(
            `The connection closed before the browser appeared (code ${event.code}${
              event.reason ? `: ${event.reason}` : ""
            }).`,
          );
        }
        this.finish(this.endedReason ?? "socket-closed");
      });
      ws.addEventListener("message", (event) => {
        if (typeof event.data !== "string") {
          this.picture(event.data as ArrayBuffer);
          return;
        }
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(event.data) as Record<string, unknown>;
        } catch {
          return;
        }
        switch (msg.type) {
          case "ready": {
            const viewport = msg.viewport as { width?: unknown; height?: unknown } | undefined;
            if (
              viewport &&
              typeof viewport.width === "number" &&
              typeof viewport.height === "number"
            ) {
              this.viewport = { width: viewport.width, height: viewport.height };
              this.events.onViewport?.(this.viewport);
            }
            this.hands = msg.hands === true;
            this.setPage(msg);
            this.setStatus("live");
            // Said before the stream was ready, so not sent then.
            if (this.drawn) this.send({ type: "size", ...this.drawn });
            if (!settled) {
              settled = true;
              resolve();
            }
            return;
          }
          case "page":
            this.setPage(msg);
            this.events.onOpen?.(msg.open === true);
            return;
          case "viewport": {
            // The page changed size: it took the shape of the place it is
            // drawn in, or the agent moved to a tab of another size. Clicks
            // are mapped through this.
            const viewport = msg.viewport as { width?: unknown; height?: unknown } | undefined;
            if (viewport && typeof viewport.width === "number" && typeof viewport.height === "number") {
              this.viewport = { width: viewport.width, height: viewport.height };
              this.events.onViewport?.(this.viewport);
            }
            return;
          }
          case "frame":
            if (typeof msg.data === "string") {
              this.events.onFrame?.(`data:image/jpeg;base64,${msg.data}`);
            }
            return;
          case "url":
            this.setPage(msg);
            return;
          case "error":
            if (typeof msg.error === "string") {
              this.events.onError?.(msg.error);
              fail(msg.error);
            }
            return;
          case "ended":
            this.endedReason = typeof msg.reason === "string" ? msg.reason : "ended";
            return;
          default:
            return;
        }
      });
    });
  }

  /**
   * A frame that arrived as a picture. Its address stays usable for a few
   * frames, so an <img> still decoding an older one is never left pointing at
   * nothing.
   */
  private picture(data: ArrayBuffer): void {
    const url = URL.createObjectURL(new Blob([data], { type: "image/jpeg" }));
    this.frames.push(url);
    while (this.frames.length > KEPT_FRAMES) URL.revokeObjectURL(this.frames.shift()!);
    this.events.onFrame?.(url);
  }

  private setPage(msg: Record<string, unknown>): void {
    const url = typeof msg.url === "string" ? msg.url : this.page.url;
    const title = typeof msg.title === "string" ? msg.title : this.page.title;
    this.page = { url, title };
    this.events.onPage?.(this.page);
  }

  private setStatus(status: TakeoverStatus): void {
    if (this.status === status) return;
    this.status = status;
    this.events.onStatus?.(status);
  }

  private finish(reason: string): void {
    if (this.status === "ended") return;
    this.setStatus("ended");
    this.events.onEnded?.(reason);
  }

  private send(payload: Record<string, unknown>): void {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN || this.status !== "live") return;
    try {
      ws.send(JSON.stringify(payload));
    } catch {
      /* socket gone; close handler finishes */
    }
  }

  mouse(
    action: TakeoverMouseAction,
    x: number,
    y: number,
    extra: { button?: "left" | "right" | "middle"; clickCount?: number; deltaX?: number; deltaY?: number } = {},
  ): void {
    this.send({ type: "mouse", action, x, y, ...extra });
  }

  key(key: string, mods: { shift?: boolean; ctrl?: boolean; alt?: boolean; meta?: boolean }): void {
    this.send({ type: "key", key, ...mods });
  }

  text(text: string): void {
    if (text) this.send({ type: "text", text });
  }

  /** Toolbar history + reload. A no-op at the ends of the history. */
  navigate(action: "back" | "forward" | "reload"): void {
    this.send({ type: "nav", action });
  }

  /**
   * Go to a URL from the address bar. The runtime validates the scheme and
   * silently drops anything that is not http(s), so pass what the person typed
   * through `normalizeAddressInput` first.
   */
  goto(url: string): void {
    if (url) this.send({ type: "goto", url });
  }

  /**
   * A watch with hands only: open the agent's browser for this chat when it
   * has none, at `url` or blank. With a tab already there it does nothing. A
   * browser that would not open is said through `onError`.
   */
  open(url: string | null): void {
    this.send({ type: "open", url });
  }

  /**
   * Where the picture is drawn, in device pixels. The agent computer sends
   * frames that large and no larger (and never more than its browser has), so
   * a narrow panel is not sent a picture four times its size.
   *
   * `fill`: the place can be any shape, and the page should take it. Where
   * the agent computer allows that (a person's own computer), the agent's
   * page becomes as tall as the place, at the width it had, and the picture
   * fills it; anywhere else the picture is fitted inside, as without it.
   */
  size(width: number, height: number, fill = false): void {
    if (!(width >= 1 && height >= 1)) return;
    const drawn = { width: Math.round(width), height: Math.round(height), fill };
    if (this.drawn?.width === drawn.width && this.drawn.height === drawn.height && this.drawn.fill === fill) return;
    this.drawn = drawn;
    this.send({ type: "size", ...drawn });
  }

  /** Hand the browser back to the agent. The runtime closes the socket. */
  handBack(): void {
    this.endedReason = "handed-back";
    this.send({ type: "end" });
    // Belt: if the runtime never answers (a dead link), don't leave the view hanging.
    setTimeout(() => this.close(), 1500);
  }

  close(): void {
    const ws = this.ws;
    this.ws = null;
    if (ws && ws.readyState !== WebSocket.CLOSED) {
      try {
        ws.close(1000, "closed");
      } catch {
        /* already gone */
      }
    }
    this.finish(this.endedReason ?? "closed");
    // The last frame stays on screen (an <img> keeps what it decoded); the
    // older ones are let go now.
    while (this.frames.length > 1) URL.revokeObjectURL(this.frames.shift()!);
  }
}
