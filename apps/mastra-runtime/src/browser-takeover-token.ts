// Runtime-side verification of the browser TAKEOVER token — what lets a user's
// browser open `/browser/takeover` and drive an agent's Chromium by hand.
//
// MUST stay byte-for-byte compatible with the control plane's mint in
// src/lib/browser/takeover-token.ts (parity test lives next to the mint). Same
// scheme as the voice token (HMAC over a canonical string, no JWT library), but
// with the purpose baked into the canonical string: a voice token and a takeover
// token for the same agent must never verify as each other, because they open
// very different doors.

import { createHmac, timingSafeEqual } from "node:crypto";

export const BROWSER_TAKEOVER_TOKEN_PURPOSE = "browser-takeover";

export type BrowserTakeoverTokenPayload = {
  tenantId: string;
  agentSlug: string;
  /** Unix seconds. */
  exp: number;
};

export type BrowserTakeoverTokenVerdict =
  | { ok: true; payload: BrowserTakeoverTokenPayload }
  | { ok: false; reason: "malformed" | "bad-signature" | "expired" };

function canonical(payload: BrowserTakeoverTokenPayload): string {
  return `${BROWSER_TAKEOVER_TOKEN_PURPOSE}\n${payload.tenantId}\n${payload.agentSlug}\n${payload.exp}`;
}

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

  const expected = createHmac("sha256", secret)
    .update(canonical({ tenantId, agentSlug, exp }))
    .digest("base64url");
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  // Signature before expiry: do not leak whether a forged token was in range.
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return { ok: false, reason: "bad-signature" };
  }
  if (exp <= nowSeconds) return { ok: false, reason: "expired" };
  return { ok: true, payload: { tenantId, agentSlug, exp } };
}

// --- The watch token ----------------------------------------------------------
//
// What opens a WATCH of an agent's browser (browser-takeover.ts,
// `runBrowserWatch`): the Browser tab of one chat, showing the tabs the agent
// has open in that chat, with the person's clicks and keys reaching them.
//
// It differs from the takeover token in one field, and that field is the
// reason it exists: the conversation. An agent's other conversations can be
// other people's (a shared agent), so the chat a watch shows must not be the
// client's word. The control plane checks that the person may open this chat
// before it signs it in here, and the runtime takes the chat from the token
// and from nowhere else. Its own purpose keeps a watch token and a takeover
// token from verifying as each other.

export const BROWSER_WATCH_TOKEN_PURPOSE = "browser-watch";

export type BrowserWatchTokenPayload = {
  tenantId: string;
  agentSlug: string;
  /** The conversation the watch shows: the agent's memory thread id, the chat's id. */
  thread: string;
  /** Unix seconds. */
  exp: number;
};

export type BrowserWatchTokenVerdict =
  | { ok: true; payload: BrowserWatchTokenPayload }
  | { ok: false; reason: "malformed" | "bad-signature" | "expired" };

function watchCanonical(payload: BrowserWatchTokenPayload): string {
  return `${BROWSER_WATCH_TOKEN_PURPOSE}\n${payload.tenantId}\n${payload.agentSlug}\n${payload.thread}\n${payload.exp}`;
}

/**
 * `tenant.agent.thread.exp.signature`, the thread base64url-encoded so that
 * whatever an id holds cannot add a dot.
 */
export function verifyBrowserWatchToken(
  secret: string,
  token: string,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): BrowserWatchTokenVerdict {
  const parts = token.split(".");
  if (parts.length !== 5) return { ok: false, reason: "malformed" };
  const [tenantId, agentSlug, threadText, expText, signature] = parts as [string, string, string, string, string];
  const exp = Number(expText);
  const thread = Buffer.from(threadText, "base64url").toString("utf8");
  if (!tenantId || !agentSlug || !thread || !Number.isFinite(exp)) return { ok: false, reason: "malformed" };
  // The thread must be what was encoded, byte for byte: a lenient decode must not let two spellings sign as one.
  if (Buffer.from(thread, "utf8").toString("base64url") !== threadText) return { ok: false, reason: "malformed" };

  const expected = createHmac("sha256", secret)
    .update(watchCanonical({ tenantId, agentSlug, thread, exp }))
    .digest("base64url");
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return { ok: false, reason: "bad-signature" };
  }
  if (exp <= nowSeconds) return { ok: false, reason: "expired" };
  return { ok: true, payload: { tenantId, agentSlug, thread, exp } };
}
