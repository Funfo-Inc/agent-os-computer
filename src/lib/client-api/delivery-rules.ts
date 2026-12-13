/**
 * The rules for sending a client its events (docs/client-api.md): where an
 * event may go, how long a receiver has, and when a failed one is tried
 * again. Pure, so they are testable without a network.
 */

/** A receiver answers 2xx within this, or the event is tried again. */
export const EVENT_SEND_TIMEOUT_MS = 5_000;

/** How long one sender holds an event while it posts it. */
export const EVENT_CLAIM_SECONDS = 30;

/** Events one pass sends at a time (one per conversation). */
export const EVENT_BATCH = 20;

/** An event nobody accepted for this long is given up on, and the conversation's later events go ahead. */
export const EVENT_GIVE_UP_MS = 24 * 60 * 60 * 1000;

/** Events and the messages behind them are kept this long for catch-up. */
export const CLIENT_EVENT_RETENTION_DAYS = 7;

const RETRY_SECONDS = [10, 30, 120, 600, 1800] as const;
const RETRY_CEILING_SECONDS = 3600;

/**
 * Seconds until the next try after a failed one, or null to give up.
 * `failedAttempts` counts this failure. Backs off from ten seconds to an hour,
 * then hourly until the event is a day old.
 */
export function eventRetrySeconds(failedAttempts: number, createdAt: string, now: number = Date.now()): number | null {
  const born = Date.parse(createdAt);
  if (Number.isFinite(born) && now - born >= EVENT_GIVE_UP_MS) return null;
  return RETRY_SECONDS[Math.max(failedAttempts, 1) - 1] ?? RETRY_CEILING_SECONDS;
}

function isPrivateIpv4(host: string): boolean {
  const parts = host.split(".").map((part) => Number(part));
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  const [a, b] = parts as [number, number, number, number];
  return (
    a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224
  );
}

/**
 * Whether an IP address (as a resolver returns it) is one of ours or nobody's:
 * loopback, a private or link-local range, or unspecified. The sender checks
 * what a receiver's name resolves to with this, since a public-looking name
 * can point anywhere.
 */
export function isPrivateAddress(address: string): boolean {
  const value = address.toLowerCase();
  if (!value.includes(":")) return isPrivateIpv4(value) || !/^[0-9.]+$/.test(value);
  if (value === "::" || value === "::1") return true;
  const mapped = /^::ffff:([0-9.]+)$/.exec(value);
  if (mapped) return isPrivateIpv4(mapped[1]!);
  // Unique local (fc00::/7), link-local (fe80::/10), multicast (ff00::/8).
  return /^f[cd]/.test(value) || /^fe[89ab]/.test(value) || value.startsWith("ff");
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Whether the target is this machine, which only local development sends to. */
export function isLoopbackTarget(url: URL): boolean {
  return LOOPBACK.has(url.hostname.toLowerCase().replace(/\.+$/, ""));
}

/**
 * The address events are posted to, or null when it is not one we send to:
 * HTTPS only, and never a name or number that points inside a private
 * network. `allowLoopback` (local development) lets a receiver on this
 * machine through, over plain HTTP too.
 *
 * This reads the name only. What the name resolves to is checked when the
 * event is sent (events.ts).
 */
export function webhookTarget(
  value: string | null | undefined,
  options: { allowLoopback?: boolean; maxLength?: number } = {},
): URL | null {
  if (typeof value !== "string" || value.length === 0 || value.length > (options.maxLength ?? 2000)) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.username || url.password) return null;
  // A trailing dot names the same host, and must not slip past the checks below.
  const host = url.hostname.toLowerCase().replace(/\.+$/, "");
  if (LOOPBACK.has(host)) {
    return options.allowLoopback && (url.protocol === "http:" || url.protocol === "https:") ? url : null;
  }
  if (url.protocol !== "https:") return null;
  if (host.startsWith("[")) return null; // an IPv6 literal: receivers are named hosts
  if (/^[0-9.]+$/.test(host)) return isPrivateIpv4(host) ? null : url;
  if (!host.includes(".") || host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".localhost")) {
    return null;
  }
  return url;
}
