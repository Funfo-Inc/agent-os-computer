import "server-only";

import { serverEnv } from "@/env";
import {
  deriveLlmProxyToken,
  parseLlmProxyToken,
  verifyLlmProxyToken,
} from "@/lib/api/llm-proxy-token-codec";
import { supabaseAdmin } from "@/lib/supabase/server";

/**
 * DB-aware wrappers around the pure codec in `llm-proxy-token-codec.ts`.
 * The per-tenant `generation` lives in
 * `workspace_runtime_secrets.llm_proxy_token_generation` (default 0 — a
 * missing row verifies against generation 0, which is safe because a valid
 * MAC still requires the platform signing key).
 */

async function loadGeneration(tenantId: string): Promise<number> {
  const admin = supabaseAdmin();
  const { data } = await admin
    .from("workspace_runtime_secrets")
    .select("llm_proxy_token_generation")
    .eq("tenant_id", tenantId)
    .maybeSingle();
  return data?.llm_proxy_token_generation ?? 0;
}

/**
 * Mint the tenant's current proxy token. Called at provisioning (and by the
 * runtime env update path) when `LLM_PROXY_TENANT_TOKENS=1`.
 */
export async function mintTenantLlmProxyToken(tenantId: string): Promise<string> {
  const signingKey = serverEnv().llmProxyToken;
  if (!signingKey) {
    throw new Error("mintTenantLlmProxyToken: LLM_PROXY_TOKEN is not configured");
  }
  const generation = await loadGeneration(tenantId);
  return deriveLlmProxyToken({ signingKey, tenantId, generation });
}

export type LlmProxyIntrospection =
  | { active: false }
  | { active: true; tenantId: string };

/**
 * Validate a presented token for the proxy's introspection endpoint. A parse
 * failure, MAC mismatch, or generation mismatch (revoked) all return
 * `{ active: false }` — the proxy needs no distinction.
 */
export async function introspectLlmProxyToken(token: string): Promise<LlmProxyIntrospection> {
  const signingKey = serverEnv().llmProxyToken;
  if (!signingKey) return { active: false };
  const parsed = parseLlmProxyToken(token);
  if (!parsed) return { active: false };
  const generation = await loadGeneration(parsed.tenantId);
  const verified = verifyLlmProxyToken({ signingKey, token, generation });
  return verified ? { active: true, tenantId: verified.tenantId } : { active: false };
}

/**
 * Revoke every previously minted token for one tenant by bumping its
 * generation. The runtime keeps its (now-dead) token until its env is
 * refreshed — pair a revocation with a runtime env update/redeploy.
 * Returns the new generation.
 */
export async function revokeTenantLlmProxyTokens(tenantId: string): Promise<number> {
  const admin = supabaseAdmin();
  const next = (await loadGeneration(tenantId)) + 1;
  const { error } = await admin.from("workspace_runtime_secrets").upsert({
    tenant_id: tenantId,
    llm_proxy_token_generation: next,
    updated_at: new Date().toISOString(),
  });
  if (error) throw error;
  return next;
}
