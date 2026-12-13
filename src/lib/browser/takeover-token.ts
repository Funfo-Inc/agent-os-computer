// Short-lived tokens that let a BROWSER open the runtime's takeover socket and
// drive an agent's Chromium by hand (docs/plans/browser-takeover.md).
//
// Same scheme as the voice token (src/lib/voice/voice-token.ts): the control
// plane has authenticated the user and checked they may run this agent, so it
// mints an HMAC over a canonical string, scoped to one agent and a few minutes,
// that the runtime verifies with the gateway secret it already holds. The
// PURPOSE is part of the canonical string: a voice token and a takeover token
// for the same agent must never verify as each other.
//
// The runtime copy (apps/mastra-runtime/src/browser-takeover-token.ts) must
// agree byte for byte — the parity test next to this file imports it.

import { createHmac, timingSafeEqual } from "node:crypto";

/** Only needed to OPEN the socket; the session itself is capped runtime-side. */
export const BROWSER_TAKEOVER_TOKEN_TTL_SECONDS = 300;

export const BROWSER_TAKEOVER_TOKEN_PURPOSE = "browser-takeover";

export type BrowserTakeoverTokenPayload = {
  tenantId: string;
  agentSlug: string;
  /** Unix seconds. */
  exp: number;
};

function canonical(payload: BrowserTakeoverTokenPayload): string {
  // Fixed field order — never JSON.stringify over an object literal.
  return `${BROWSER_TAKEOVER_TOKEN_PURPOSE}\n${payload.tenantId}\n${payload.agentSlug}\n${payload.exp}`;
}

function sign(secret: string, payload: BrowserTakeoverTokenPayload): string {
  return createHmac("sha256", secret).update(canonical(payload)).digest("base64url");
}

export function mintBrowserTakeoverToken(
  secret: string,
  payload: BrowserTakeoverTokenPayload,
): string {
  return `${payload.tenantId}.${payload.agentSlug}.${payload.exp}.${sign(secret, payload)}`;
}

export type BrowserTakeoverTokenVerdict =
  | { ok: true; payload: BrowserTakeoverTokenPayload }
  | { ok: false; reason: "malformed" | "bad-signature" | "expired" };

export function verifyBrowserTakeoverToken(
  secret: string,
  token: string,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): BrowserTakeoverTokenVerdict {
  const parts = token.split(".");
  if (parts.length !== 4) return { ok: false, reason: "malformed" };
  const [tenantId, agentSlug, expText, signature] = parts as [string, string, string, string];
  const exp = Number(expText);
  if (!tenantId || !agentSlug || !Number.isFinite(exp)) return { ok: false, reason: "malformed" };

  const payload: BrowserTakeoverTokenPayload = { tenantId, agentSlug, exp };
  const expected = sign(secret, payload);
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  // Signature BEFORE expiry: a forged token must not learn whether its
  // timestamp was in range.
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return { ok: false, reason: "bad-signature" };
  }
  if (exp <= nowSeconds) return { ok: false, reason: "expired" };
  return { ok: true, payload };
}

// --- The watch token ----------------------------------------------------------
//
// What opens a WATCH of an agent's browser: the Browser tab of one chat. The
// takeover token above names an agent; this one names the agent AND the chat,
// signed in, because an agent's other chats can be other people's. Mint it
// only after checking the person may open that chat (the token route does).
// The runtime takes the chat from here and from nowhere else.
//
// Runtime copy: `verifyBrowserWatchToken` in
// apps/mastra-runtime/src/browser-takeover-token.ts (the parity test imports it).

export const BROWSER_WATCH_TOKEN_PURPOSE = "browser-watch";

export type BrowserWatchTokenPayload = {
  tenantId: string;
  agentSlug: string;
  /** The chat: the agent's memory thread id. */
  thread: string;
  /** Unix seconds. */
  exp: number;
};

function watchCanonical(payload: BrowserWatchTokenPayload): string {
  // Fixed field order — never JSON.stringify over an object literal.
  return `${BROWSER_WATCH_TOKEN_PURPOSE}\n${payload.tenantId}\n${payload.agentSlug}\n${payload.thread}\n${payload.exp}`;
}

/** `tenant.agent.thread.exp.signature`, the thread base64url-encoded so an id can never add a dot. */
export function mintBrowserWatchToken(secret: string, payload: BrowserWatchTokenPayload): string {
  const signature = createHmac("sha256", secret).update(watchCanonical(payload)).digest("base64url");
  const thread = Buffer.from(payload.thread, "utf8").toString("base64url");
  return `${payload.tenantId}.${payload.agentSlug}.${thread}.${payload.exp}.${signature}`;
}
