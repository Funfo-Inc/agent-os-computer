import { NextResponse } from "next/server";

import {
  NO_STORE_HEADERS,
  jsonError,
  requireTenantRuntime,
} from "@/lib/api/tenant-route-guard";
import { memberVisibleRuntimeSecrets, runtimeSecretNamespaceForKey } from "@/lib/api/runtime-secret-keys";
import { RuntimeHttpError, tenantRuntimeApi } from "@/lib/runtime/client";
import { canManageAgentConnection } from "@/lib/agents/connection-scope";
import { agentSegmentOfSecretKey, secretKeySegmentOfAgent } from "@/lib/api/runtime-secret-keys";
import { providerKeyValueError } from "@/lib/models/provider-key-format";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 60;

const NAMESPACES = new Set(["llm", "catalog"]);
const KEY_RE = /^[A-Z_][A-Z0-9_]*$/;

type Params = { params: Promise<{ tenantId: string }> };

/**
 * GET /api/admin/tenants/[tenantId]/runtime-secrets?namespace=llm
 *
 * Proxies masked dynamic runtime secret status from the tenant's agent
 * computer. Values never leave the runtime, and this route does not touch the
 * service env that needs a restart.
 */
export async function GET(req: Request, { params }: Params) {
  const { tenantId } = await params;
  // Members may READ (masked status + set/unset only — values never leave the
  // runtime) so the Settings page is informative for the whole team; writes
  // below stay admin-only. Embed-provisioned viewers hold a real member row
  // but are external visitors — workspace config is not for them.
  const guard = await requireTenantRuntime(tenantId, "member");
  if (!guard.ok) return guard.response;
  if (guard.isEmbedViewer) return jsonError("forbidden", 403);

  const url = new URL(req.url);
  const namespace = url.searchParams.get("namespace");
  if (namespace && !NAMESPACES.has(namespace)) {
    return jsonError("invalid namespace", 400);
  }
  const path = namespace
    ? `/admin/secrets/runtime?namespace=${encodeURIComponent(namespace)}`
    : "/admin/secrets/runtime";

  try {
    const body = await tenantRuntimeApi<unknown>(tenantId, path);
    return NextResponse.json(memberVisibleRuntimeSecrets(body), { headers: NO_STORE_HEADERS });
  } catch (err) {
    return runtimeSecretError(tenantId, "GET", err);
  }
}

/**
 * PUT /api/admin/tenants/[tenantId]/runtime-secrets
 * Body: { namespace: "llm"|"catalog", patch: Record<string, string|null> }
 */
export async function PUT(req: Request, { params }: Params) {
  const { tenantId } = await params;
  const guard = await requireTenantRuntime(tenantId, "admin");
  if (!guard.ok) return guard.response;

  let body: { namespace?: unknown; patch?: unknown; source?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return jsonError("invalid JSON body", 400);
  }

  if (typeof body.namespace !== "string" || !NAMESPACES.has(body.namespace)) {
    return jsonError("namespace must be llm or catalog", 400);
  }
  const rawPatch = body.patch;
  if (!rawPatch || typeof rawPatch !== "object" || Array.isArray(rawPatch)) {
    return jsonError("patch must be an object", 400);
  }
  const patch: Record<string, string | null> = {};
  for (const [key, value] of Object.entries(rawPatch as Record<string, unknown>)) {
    if (!KEY_RE.test(key)) {
      return jsonError(`invalid secret key: ${JSON.stringify(key)}`, 400);
    }
    if (value !== null && typeof value !== "string") {
      return jsonError(`value for ${key} must be string or null`, 400);
    }
    const valueError = providerKeyValueError(key, value);
    if (valueError) return jsonError(valueError, 400);
    patch[key] = value;
  }
  if (body.source !== undefined && typeof body.source !== "string") {
    return jsonError("source must be a string when provided", 400);
  }

  // A name ending in `__<AGENT>` is that agent's OWN key (the form its page
  // saves). This route is for the shared keys, and it took any name, so an
  // admin could replace or remove a private agent's key by typing it: the
  // agent would then act on the admin's account, or lose its access. Such a
  // name now needs what the agent's own page needs.
  const agentSegments = [...new Set(Object.keys(patch).map(agentSegmentOfSecretKey).filter((s): s is string => Boolean(s)))];
  if (agentSegments.length > 0) {
    const { data: agents, error: agentsError } = await supabaseAdmin()
      .from("agents")
      .select("slug, owner_user_id, run_visibility, status")
      .eq("tenant_id", tenantId);
    if (agentsError) return jsonError(agentsError.message, 500);
    const blocked = (agents ?? []).find(
      (agent) =>
        agent.status !== "deleted" &&
        agentSegments.includes(secretKeySegmentOfAgent(agent.slug)) &&
        !canManageAgentConnection(guard.role, agent, guard.userId),
    );
    if (blocked) {
      return jsonError("That key belongs to one agent. Only the agent's owner can change it, from the agent's page.", 403);
    }
  }

  try {
    const response = await putRuntimeSecrets(tenantId, body.namespace, patch, body.source);
    // The runtime answers a save with the status of EVERY namespace, website
    // sign-ins included (each member's username and site, and a masked hint
    // of the password). An admin may save a shared key, but must not see
    // anyone's sign-ins (`canAccessAgentSignIns`), so the reply gets the same
    // filter as GET. No caller reads more than `ok` and `error` from it.
    return NextResponse.json(
      { ok: true, ...memberVisibleRuntimeSecrets(response) },
      { headers: NO_STORE_HEADERS },
    );
  } catch (err) {
    // Never log the patch body here; it contains plaintext secrets.
    return runtimeSecretError(tenantId, "PUT", err);
  }
}

async function putRuntimeSecrets(
  tenantId: string,
  namespace: string,
  patch: Record<string, string | null>,
  source: unknown,
): Promise<unknown> {
  try {
    return await tenantRuntimeApi<unknown>(tenantId, "/admin/secrets/runtime", {
      method: "PUT",
      body: JSON.stringify({ namespace, patch, source }),
    });
  } catch (err) {
    if (!(err instanceof RuntimeHttpError) || err.status !== 400 || namespace !== "llm") {
      throw err;
    }
    const message = err.message;
    const catalogPatch: Record<string, string | null> = {};
    for (const [key, value] of Object.entries(patch)) {
      if (
        runtimeSecretNamespaceForKey(key) === "catalog" &&
        message.includes(`${key} is not allowed in namespace llm`)
      ) {
        catalogPatch[key] = value;
      }
    }
    if (Object.keys(catalogPatch).length === 0) throw err;
    const remaining = Object.fromEntries(
      Object.entries(patch).filter(([key]) => !(key in catalogPatch)),
    );
    if (Object.keys(remaining).length > 0) {
      await tenantRuntimeApi<unknown>(tenantId, "/admin/secrets/runtime", {
        method: "PUT",
        body: JSON.stringify({ namespace: "llm", patch: remaining, source }),
      });
    }
    return await tenantRuntimeApi<unknown>(tenantId, "/admin/secrets/runtime", {
      method: "PUT",
      body: JSON.stringify({ namespace: "catalog", patch: catalogPatch, source }),
    });
  }
}

function runtimeSecretError(tenantId: string, method: "GET" | "PUT", err: unknown): Response {
  console.error(
    `[/api/admin/tenants/${tenantId}/runtime-secrets ${method}]`,
    err instanceof Error ? err.message : err,
  );
  // A 503 from the runtime layer is UNAVAILABILITY, not an application error:
  // the runtime is scaled to zero (asleep), or the runtime provider's own API
  // is degraded (a cloud host's API can serve 503s for short stretches) so
  // its status couldn't be read at all. Answer 503 with a plain-language
  // message — a 502 here misclassifies a self-healing upstream blip as an app
  // failure and pages on it.
  if (err instanceof RuntimeHttpError && err.status === 503) {
    const message = err.bodyText.includes("providerUnavailable")
      ? "The runtime provider is temporarily unavailable — try again in a minute."
      : "The agent computer is asleep — wake it to view or change its secrets.";
    return jsonError(message, 503);
  }
  const message =
    err instanceof RuntimeHttpError
      ? `Runtime request failed (${err.status}): ${sanitizeRuntimeSecretError(err.message)}`
      : err instanceof Error
        ? sanitizeRuntimeSecretError(err.message)
        : String(err);
  return jsonError(message, 502);
}

function sanitizeRuntimeSecretError(message: string): string {
  return message
    .replace(/\bTenant\s+[0-9a-f-]{36}\s+/gi, "")
    .trim();
}
