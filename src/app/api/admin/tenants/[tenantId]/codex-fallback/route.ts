import { NextResponse } from "next/server";

import {
  NO_STORE_HEADERS,
  jsonError,
  requireTenantMember,
  requireTenantRuntime,
} from "@/lib/api/tenant-route-guard";
import { normalizeCodexFallbackModel } from "@/lib/models/codex-fallback";
import { RuntimeHttpError, tenantRuntimeApi } from "@/lib/runtime/client";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 60;

const CODEX_FALLBACK_ENV_KEY = "CODEX_FALLBACK_MODEL";

type Params = { params: Promise<{ tenantId: string }> };

/**
 * Workspace-wide fallback model for `codex/*` agents. When the connected ChatGPT
 * subscription hits its usage limit, codex calls fail (429); with a fallback set
 * those agents fail over to the named API-key model instead of failing the run.
 *
 *   GET -> current setting ({ model }) from the tenants source-of-truth column
 *   PUT -> set/clear: pushes CODEX_FALLBACK_MODEL to the runtime, then persists
 */
export async function GET(_req: Request, { params }: Params) {
  const { tenantId } = await params;
  // Members may read the setting (it's just a model id) so the subscription
  // page renders for them; the PUT below stays admin-only. Embed viewers are
  // external visitors — refuse like the other workspace-config reads.
  const guard = await requireTenantMember(tenantId, "member");
  if (!guard.ok) return guard.response;
  if (guard.isEmbedViewer) return jsonError("forbidden", 403);

  const admin = supabaseAdmin();
  const { data, error } = await admin
    .from("tenants")
    .select("codex_fallback_model")
    .eq("id", tenantId)
    .maybeSingle();
  if (error) return jsonError(error.message, 500);
  return NextResponse.json(
    { model: data?.codex_fallback_model ?? null },
    { headers: NO_STORE_HEADERS },
  );
}

export async function PUT(req: Request, { params }: Params) {
  const { tenantId } = await params;
  // Setting the fallback pushes to the runtime, so it needs a provisioned one.
  const guard = await requireTenantRuntime(tenantId, "admin");
  if (!guard.ok) return guard.response;

  let body: { model?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return jsonError("invalid JSON body", 400);
  }

  const normalized = normalizeCodexFallbackModel(body.model);
  if (!normalized.ok) return jsonError(normalized.error, 400);
  const model = normalized.model;

  // Push the runtime first: if it fails, nothing is persisted and the admin sees
  // the error, so the UI and the runtime never disagree about the setting.
  try {
    await tenantRuntimeApi<unknown>(tenantId, "/admin/secrets/runtime", {
      method: "PUT",
      body: JSON.stringify({
        namespace: "catalog",
        patch: { [CODEX_FALLBACK_ENV_KEY]: model },
        source: "codex-fallback",
      }),
    });
  } catch (err) {
    console.error(
      `[/api/admin/tenants/${tenantId}/codex-fallback PUT]`,
      err instanceof Error ? err.message : err,
    );
    const message =
      err instanceof RuntimeHttpError
        ? `Runtime request failed (${err.status}): ${err.message}`
        : err instanceof Error
          ? err.message
          : String(err);
    return jsonError(message, 502);
  }

  const admin = supabaseAdmin();
  const { error } = await admin
    .from("tenants")
    .update({ codex_fallback_model: model })
    .eq("id", tenantId);
  if (error) return jsonError(error.message, 500);

  return NextResponse.json({ ok: true, model }, { headers: NO_STORE_HEADERS });
}
