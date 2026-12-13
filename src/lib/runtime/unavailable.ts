/**
 * Telling "the runtime isn't serving YET" apart from "something is broken".
 *
 * A per-tenant runtime is a container that scales to zero and is redeployed on
 * every image rollout, so there is a routine window — usually well under two
 * minutes — where the control plane can reach the provider's router but no
 * instance is behind it. The cloud host answers those requests with `503 no healthy
 * upstream`; a container that is up but still booting refuses the connection.
 *
 * That window is a NORMAL state with a known end, not a fault, and the UI owes
 * the user the truth about it: "starting, this will load in a moment" rather
 * than a raw status code, a JSON blob, or an internal tenant id. Everything
 * here is client-safe (no `server-only`) so both the fleet page and the chat
 * transcript can share one definition instead of each inventing its own.
 */

/**
 * The provider's exec API refusing to attach because the service has no live
 * container: `No running instance found for service <id>`.
 *
 * Same underlying state as `no healthy upstream` — scaled to zero, or a
 * container that hasn't finished starting — but reported by the management API
 * rather than the router, so it never carries a status code for the patterns
 * below to match on.
 */
const NO_RUNNING_INSTANCE = /no running instance found/i;

/**
 * True when the provider says there is no live container to exec into.
 *
 * Narrower than {@link isRuntimeBootingMessage}: the exec path retries on this
 * and only this, so it must not widen to every gateway-level 5xx.
 */
export function isNoRunningInstanceMessage(message: string | null | undefined): boolean {
  if (!message) return false;
  return NO_RUNNING_INSTANCE.test(message);
}

/**
 * Errors that mean "no instance is serving right now". Deliberately narrow:
 * anything outside this set is a real failure the user should still see.
 *
 * - `no healthy upstream` — the provider's router has no backend (redeploy).
 * - 502 / 503 / 504 — gateway-level "upstream isn't there", including the
 *   asleep 503 the wake banner handles separately.
 * - connection-level refusals — the container is up but the port isn't open yet.
 * - `no running instance found` — see {@link isNoRunningInstanceMessage}.
 */
const BOOTING_PATTERNS: readonly RegExp[] = [
  /no healthy upstream/i,
  /\b50[234]\b/,
  /ECONNREFUSED/i,
  /ECONNRESET/i,
  /socket hang up/i,
  /fetch failed/i,
  NO_RUNNING_INSTANCE,
];

/**
 * True when an error string means the runtime is not serving requests yet.
 *
 * Callers should prefer the live `starting` flag from `useRuntimeSleeping()`
 * when they have it — the provider's own status is authoritative. This is the
 * fallback for the gap between a redeploy beginning and the next status poll
 * observing it, which is exactly when these errors appear.
 */
export function isRuntimeBootingMessage(message: string | null | undefined): boolean {
  if (!message) return false;
  return BOOTING_PATTERNS.some((re) => re.test(message));
}

/** A tenant id in an error string — internal, never meaningful to a user. */
const TENANT_PREFIX =
  /^Tenant\s+[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\s+/i;

/**
 * Strip internal identifiers from a runtime error before showing it.
 *
 * `tenantRuntimeApi` prefixes its errors with the tenant UUID so logs can be
 * correlated; that prefix is noise at best and a leaked internal id at worst
 * once the same string reaches a banner. The rest of the message (method, path,
 * status) is kept — it is what makes a real error reportable.
 */
export function sanitizeRuntimeError(message: string | null | undefined): string {
  if (!message) return "";
  return message.replace(TENANT_PREFIX, "").trim();
}
