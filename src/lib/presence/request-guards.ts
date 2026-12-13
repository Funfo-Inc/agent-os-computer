/**
 * Request-level guards for `/api/member-presence` that don't need a database:
 * the same-origin check for the cookie-authenticated POST, and a best-effort
 * per-caller rate limit. Pure so they can be unit-tested.
 */

/**
 * True when a state-changing request plausibly came from our own pages.
 *
 * Presence is cookie-authenticated, so a cross-site page could otherwise make a
 * signed-in visitor's browser publish a heartbeat. Browsers that send Fetch
 * Metadata are judged by `Sec-Fetch-Site`; older ones by `Origin` against the
 * host the request arrived on. A request carrying neither is refused — every
 * browser that can run the app sends at least `Origin` on a POST.
 */
export function isSameOriginRequest(headers: Headers): boolean {
  const site = headers.get("sec-fetch-site");
  if (site) return site === "same-origin";
  const origin = headers.get("origin");
  if (!origin) return false;
  const host = headers.get("x-forwarded-host") ?? headers.get("host");
  if (!host) return false;
  try {
    return new URL(origin).host === host.split(",")[0]!.trim();
  } catch {
    return false;
  }
}

/**
 * Per-caller ceilings, per minute. One visible tab sends ~2 heartbeats and a
 * chart ~4 reads a minute, plus a burst on each visibility / reconnect wake,
 * so these leave headroom for several tabs and devices at once.
 */
export const PRESENCE_RATE_LIMITS = { POST: 20, GET: 30 } as const;
const WINDOW_MS = 60_000;
const MAX_BUCKETS = 5_000;

/**
 * Fixed-window counter keyed by caller. In-memory, so per serverless instance:
 * it caps a runaway client's bursts rather than enforcing a global quota — the
 * same trade the embed provisioning route makes.
 */
export function createRateLimiter(limitPerWindow: number, windowMs = WINDOW_MS) {
  const buckets = new Map<string, { count: number; resetAt: number }>();
  return (key: string, now: number): { limited: false } | { limited: true; retryAfterSeconds: number } => {
    const bucket = buckets.get(key);
    if (!bucket || now >= bucket.resetAt) {
      if (buckets.size >= MAX_BUCKETS) {
        for (const [k, v] of buckets) if (now >= v.resetAt) buckets.delete(k);
      }
      buckets.set(key, { count: 1, resetAt: now + windowMs });
      return { limited: false };
    }
    bucket.count += 1;
    if (bucket.count <= limitPerWindow) return { limited: false };
    return { limited: true, retryAfterSeconds: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)) };
  };
}
