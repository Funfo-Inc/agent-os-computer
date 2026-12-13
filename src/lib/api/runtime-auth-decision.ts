import { createHash, timingSafeEqual } from "node:crypto";

/**
 * The authorization decision for a runtime-initiated request, split out from
 * `runtime-route-auth.ts` so it is testable without `server-only` / Supabase.
 *
 * Background: every `/api/runtime/*` route authorizes through one helper, and
 * that helper used to accept the PLATFORM-WIDE `RUNTIME_GATEWAY_SECRET` for
 * *any* tenant, checked BEFORE the per-tenant secret. Nine of those routes mint
 * live third-party credentials (`gws`, `github`, `freee`, `gbp`, `llm-oauth`,
 * `claude-code`, `mcp-oauth`), so that single string was a skeleton key to
 * every tenant's Gmail/Drive/repos/accounting — and any OAuth provider added
 * later inherits the same guard automatically.
 *
 * The short-circuit existed for runtimes on a retired provider, which shared
 * the platform secret. Every runtime now has its own per-tenant
 * secret in `workspace_runtime_secrets` (audited with
 * `scripts/_gateway-secret-audit.mts`: 10/10, none on the shared secret), so nothing
 * legitimate depends on it.
 *
 * `observe` mode exists for the rollout only: it keeps the old behavior while
 * logging every request that would newly be denied, so an unknown caller
 * surfaces as a log line instead of an outage. Deploy once with
 * `RUNTIME_GLOBAL_SECRET_MODE=observe`, confirm the log stays quiet, then drop
 * the variable. `enforce` is the default precisely so that forgetting to flip
 * it fails closed.
 */

export type GlobalSecretMode = "enforce" | "observe";

export type RuntimeAuthDecision =
  /** Presented secret is this tenant's own — the only durable way in. */
  | "tenant"
  /** Platform-wide secret, allowed because the rollout is in observe mode. */
  | "global-observed"
  /** Platform-wide secret, refused because enforcement is on. */
  | "global-denied"
  /** No match. */
  | "deny";

export function parseGlobalSecretMode(raw: string | undefined): GlobalSecretMode {
  return raw?.trim().toLowerCase() === "observe" ? "observe" : "enforce";
}

/**
 * Constant-time secret comparison. Both sides are hashed to a fixed width
 * first so `timingSafeEqual` cannot throw on a length mismatch — and so the
 * comparison itself does not leak the expected secret's length.
 */
export function secretsMatch(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

export function decideRuntimeAuth(input: {
  presented: string | null;
  /** The claimed tenant's own gateway secret, or null when unknown/absent. */
  expectedTenantSecret: string | null;
  /** The platform-wide `RUNTIME_GATEWAY_SECRET`. */
  globalSecret: string | null;
  mode: GlobalSecretMode;
}): RuntimeAuthDecision {
  const { presented, expectedTenantSecret, globalSecret, mode } = input;
  if (!presented) return "deny";

  // Tenant-scoped check FIRST. Order matters beyond style: when the two
  // values happen to be equal, the request is attributed to the tenant that
  // legitimately holds it rather than logged as a skeleton-key use.
  if (secretsMatch(expectedTenantSecret, presented)) return "tenant";

  if (secretsMatch(globalSecret, presented)) {
    return mode === "observe" ? "global-observed" : "global-denied";
  }
  return "deny";
}

export function decisionAuthorizes(decision: RuntimeAuthDecision): boolean {
  return decision === "tenant" || decision === "global-observed";
}
