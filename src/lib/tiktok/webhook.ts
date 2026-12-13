import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * TikTok signs each webhook delivery: `TikTok-Signature: t=<unix seconds>,s=<hex>`,
 * where the signature is HMAC-SHA256 of `"<t>.<raw body>"` keyed with the
 * app's client secret (developers.tiktok.com/doc/webhooks-verification).
 * The timestamp tolerance is ours to choose; five minutes, so a captured
 * delivery can't be replayed later. TikTok delivers at least once and retries
 * for up to 72 hours, so handlers must be safe to run twice.
 */
export const TIKTOK_WEBHOOK_TOLERANCE_SECONDS = 300;

export function verifyTiktokSignature(input: {
  header: string | null;
  rawBody: string;
  clientSecret: string;
  nowSeconds?: number;
}): boolean {
  const parts = new Map(
    (input.header ?? "")
      .split(",")
      .map((part) => part.trim().split("="))
      .filter((pair): pair is [string, string] => pair.length === 2 && Boolean(pair[0]) && Boolean(pair[1])),
  );
  const t = parts.get("t");
  const s = parts.get("s");
  if (!t || !s || !/^\d+$/.test(t) || !/^[0-9a-f]+$/i.test(s)) return false;
  const now = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - Number(t)) > TIKTOK_WEBHOOK_TOLERANCE_SECONDS) return false;
  const expected = createHmac("sha256", input.clientSecret).update(`${t}.${input.rawBody}`).digest("hex");
  const a = Buffer.from(s.toLowerCase());
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export type TiktokWebhookEvent = {
  event: string;
  openId: string | null;
  /** `authorization.removed`: 1 the person disconnected, 2 account deleted, 3 age change, 4 banned, 5 we revoked. */
  reason: number | null;
  /** When TikTok made the event (unix seconds). A delivery can be days older than its arrival. */
  createdAt: number | null;
};

/** The parts of a delivery we act on. `content` is a JSON string inside the JSON. */
export function parseTiktokWebhook(rawBody: string): TiktokWebhookEvent | null {
  let body: Record<string, unknown>;
  try {
    const parsed = JSON.parse(rawBody) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    body = parsed as Record<string, unknown>;
  } catch {
    return null;
  }
  if (typeof body.event !== "string") return null;
  let reason: number | null = null;
  if (typeof body.content === "string") {
    try {
      const content = JSON.parse(body.content) as { reason?: unknown };
      if (typeof content.reason === "number") reason = content.reason;
    } catch {
      // No readable content: the event still names the account.
    }
  }
  return {
    event: body.event,
    openId: typeof body.user_openid === "string" ? body.user_openid : null,
    reason,
    createdAt: typeof body.create_time === "number" && Number.isFinite(body.create_time) ? body.create_time : null,
  };
}
