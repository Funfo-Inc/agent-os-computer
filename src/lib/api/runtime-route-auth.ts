import "server-only";

import { serverEnv } from "@/env";
import {
  decideRuntimeAuth,
  decisionAuthorizes,
  parseGlobalSecretMode,
  type GlobalSecretMode,
  type RuntimeAuthDecision,
} from "@/lib/api/runtime-auth-decision";
import { supabaseAdmin } from "@/lib/supabase/server";

/** Bearer / X-Mastra-Auth value presented by a runtime-initiated request. */
export function presentedRuntimeSecret(request: Request): string | null {
  const xAuth = request.headers.get("x-mastra-auth");
  if (xAuth) return xAuth;
  const auth = request.headers.get("authorization");
  if (auth?.startsWith("Bearer ")) return auth.slice("Bearer ".length);
  return null;
}

/**
 * Authorize a runtime-initiated call to a control-plane `/api/runtime/*`-style
 * endpoint (drive upload, email send, audit ingest, approval push, channel
 * mirror).
 *
 * Cloud runtimes each hold a PER-TENANT gateway secret minted at
 * provision, so the caller is validated against its own tenant's stored
 * secret — that is the ONLY durable way in.
 *
 * The platform-wide `RUNTIME_GATEWAY_SECRET` is no longer accepted here. It
 * used to be, checked BEFORE the per-tenant secret and for any tenant, which
 * made one string a skeleton key to every tenant's connected accounts: nine
 * routes behind this helper mint live third-party credentials (`gws` —
 * Gmail/Drive/Calendar, `github`, `freee`, `gbp`, `llm-oauth`, `claude-code`,
 * and `mcp-oauth`, which every future OAuth provider flows through). It
 * existed for runtimes on a retired provider, which shared the platform
 * secret; all runtimes now hold their own. See
 * `runtime-auth-decision.ts` for the decision table and the observe-mode
 * rollout switch.
 *
 * Genuine platform-level callers are unaffected: they hit `/api/internal/*`
 * routes, which authorize the global secret themselves (e.g. the `"org"`
 * principal in `cron/tasks-run-due`) rather than going through this helper.
 *
 * Routes that only compared against the global value rejected every
 * cloud runtime (their per-tenant secret never matched), which is why
 * e.g. `agent_events` stayed empty — always authorize via this helper, after
 * parsing the body far enough to know the claimed tenant.
 *
 * The secret lives in `workspace_runtime_secrets` for tenants provisioned
 * since the legacy-provider cleanup (which nulls the legacy
 * `workspace_runtimes.runtime_auth_secret` column), with the legacy column as
 * fallback for older rows — the SAME order `loadTenantRuntime` resolves the
 * secret for control-plane→runtime calls. Checking only the legacy column
 * 401'd every freshly provisioned tenant's runtime→control-plane calls.
 */
export async function isRuntimeRequestAuthorized(
  request: Request,
  tenantId: string | null,
): Promise<boolean> {
  const presented = presentedRuntimeSecret(request);
  if (!presented) return false;

  const expected = tenantId ? await loadExpectedTenantSecret(tenantId) : null;
  const decision = decideRuntimeAuth({
    presented,
    expectedTenantSecret: expected,
    globalSecret: serverEnv().runtimeGatewaySecret,
    mode: globalSecretMode(),
  });
  if (decision === "global-observed" || decision === "global-denied") {
    logGlobalSecretUse(request, tenantId, decision);
  }
  return decisionAuthorizes(decision);
}

/**
 * Rollout switch — `enforce` unless explicitly set to `observe`, so a missing
 * or misspelled value fails closed.
 */
export function globalSecretMode(): GlobalSecretMode {
  return parseGlobalSecretMode(process.env.RUNTIME_GLOBAL_SECRET_MODE);
}

/**
 * A platform-wide secret reaching a tenant-scoped route is either a caller we
 * failed to migrate or someone using the skeleton key. Both are worth a loud
 * line; neither should print the secret.
 */
function logGlobalSecretUse(
  request: Request,
  tenantId: string | null,
  decision: RuntimeAuthDecision,
): void {
  let path = "(unparseable)";
  try {
    path = new URL(request.url).pathname;
  } catch {
    // A malformed URL must not turn an auth check into a throw.
  }
  console.warn("[runtime-auth] platform-wide gateway secret on a tenant-scoped route", {
    decision,
    outcome: decision === "global-observed" ? "allowed (observe mode)" : "denied",
    method: request.method,
    path,
    tenantId: tenantId ?? "(none claimed)",
  });
}

async function loadExpectedTenantSecret(tenantId: string): Promise<string | null> {
  const admin = supabaseAdmin();
  const { data } = await admin
    .from("workspace_runtime_secrets")
    .select("runtime_auth_secret")
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (data?.runtime_auth_secret) return data.runtime_auth_secret;
  const legacy = await admin
    .from("workspace_runtimes")
    .select("runtime_auth_secret")
    .eq("tenant_id", tenantId)
    .maybeSingle();
  return legacy.data?.runtime_auth_secret ?? null;
}
