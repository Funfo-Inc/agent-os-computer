import { NextResponse, type NextRequest } from "next/server";

import {
  destroyWorkspaceRuntime,
  purgeTenantData,
} from "@/lib/api/runtime-provisioning";
import { cancelDeletionJob, enqueueTenantStorageDeletion, runDeletionNow } from "@/lib/data-deletion";
import {
  NO_STORE_HEADERS,
  jsonError,
  requireTenantMember,
} from "@/lib/api/tenant-route-guard";
import {
  DISPLAY_STATUS_MAX_AGE_MS,
  isRuntimeProviderBusy,
  loadTenantRuntime,
  probeRuntimeStatus,
} from "@/lib/runtime/client";
import { defaultRuntimeProvider } from "@/lib/runtime/driver-registry";
import { PROVIDER_BUSY_READ_ERROR } from "@/lib/runtime/provider-busy";
import { supabaseAdmin, supabaseServer } from "@/lib/supabase/server";
import type { TenantHealthRow, TenantRow } from "@/lib/supabase/types";

type WorkspaceRuntime = {
  provider_runtime_id: string | null;
  runtime_provider: string;
  runtime_url: string | null;
  baseline_checkpoint: string | null;
  desired_state: string;
  status: string;
  region: string | null;
  burn_cap_cents: number | null;
  created_at: string;
  updated_at: string;
};

type TenantWithHealth = TenantRow & Partial<WorkspaceRuntime> & {
  tenant_health: TenantHealthRow | TenantHealthRow[] | null;
};

export const dynamic = "force-dynamic";
export const revalidate = 0;

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * GET /api/admin/tenants/[tenantId]
 *
 * Returns the tenant + tenant_health row, plus the agent computer's live status
 * from its provider. The probe asks the provider and does not route traffic
 * through the computer's own address.
 *
 * If the probe fails we still return the Supabase data with `live` set to
 * null and `liveError` populated, so the UI can render the tenant row even
 * when the provider's API is flaky.
 */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ tenantId: string }> },
) {
  const { tenantId } = await params;

  try {
    const sb = await supabaseServer();
    const {
      data: { user },
    } = await sb.auth.getUser();
    if (!user) {
      return NextResponse.json(
        { error: "unauthenticated" },
        { status: 401, headers: NO_STORE },
      );
    }

    const { data, error } = await sb
      .from("tenants")
      .select(
        `id, slug, name, created_at, updated_at,
         workspace_runtimes (
           provider_runtime_id, runtime_provider, runtime_url, baseline_checkpoint,
           desired_state, status, region, burn_cap_cents, created_at, updated_at
         ),
         tenant_health (
           tenant_id, runtime_state, gateway_health, last_checked_at,
           last_runtime_heartbeat_at, last_awake_at,
           resume_latency_ms, storage_usage_bytes, last_error
         )`,
      )
      .eq("id", tenantId)
      .maybeSingle();
    if (error) {
      console.error(`[/api/admin/tenants/${tenantId}] supabase error`, error);
      return NextResponse.json(
        {
          error: error.message,
          code: error.code,
          details: error.details,
          hint: error.hint,
        },
        { status: 500, headers: NO_STORE },
      );
    }
    if (!data) {
      return NextResponse.json(
        { error: `Tenant ${tenantId} not found` },
        { status: 404, headers: NO_STORE },
      );
    }
    const typedData = data as typeof data & {
      workspace_runtimes:
        | WorkspaceRuntime
        | WorkspaceRuntime[]
        | null;
    };
    const runtime = Array.isArray(typedData.workspace_runtimes)
      ? typedData.workspace_runtimes[0] ?? null
      : typedData.workspace_runtimes;
    const { workspace_runtimes: _workspaceRuntimes, ...workspace } = typedData;
    void _workspaceRuntimes;
    const tenant = {
      ...workspace,
      ...(runtime ?? {
        status: "failed",
        region: null,
        provider_runtime_id: null,
        runtime_provider: defaultRuntimeProvider(),
        runtime_url: null,
        desired_state: "killed",
        baseline_checkpoint: null,
        burn_cap_cents: null,
      }),
    } as unknown as TenantWithHealth;

    const probe = runtime
      ? await probeRuntimeStatus_(tenantId)
      : { live: null, error: "agent computer is not provisioned" };

    return NextResponse.json(
      { tenant, live: probe.live, liveError: probe.error },
      { headers: NO_STORE },
    );
  } catch (err) {
    console.error(`[/api/admin/tenants/${tenantId}] unhandled`, err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500, headers: NO_STORE },
    );
  }
}

/**
 * PATCH /api/admin/tenants/[tenantId]
 *
 * Body: `{ name?: string }`
 *
 * Admin+ rename. The slug stays immutable (it's tied to the runtime hostname
 * and a pile of tenant-scoped row keys); only the display name is editable.
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ tenantId: string }> },
) {
  const { tenantId } = await params;
  const guard = await requireTenantMember(tenantId, "admin");
  if (!guard.ok) return guard.response;

  let payload: { name?: unknown };
  try {
    payload = await request.json();
  } catch {
    return jsonError("invalid JSON body", 400);
  }

  const updates: { name?: string } = {};
  if (payload.name !== undefined) {
    if (typeof payload.name !== "string") {
      return jsonError("name must be a string", 400);
    }
    const trimmed = payload.name.trim();
    if (trimmed.length === 0) {
      return jsonError("name must not be empty", 400);
    }
    if (trimmed.length > 64) {
      return jsonError("name must be 64 characters or fewer", 400);
    }
    updates.name = trimmed;
  }

  if (Object.keys(updates).length === 0) {
    return jsonError("no updatable fields supplied", 400);
  }

  const admin = supabaseAdmin();
  const { data, error } = await admin
    .from("tenants")
    .update(updates)
    .eq("id", tenantId)
    .select("id, slug, name")
    .maybeSingle();
  if (error) {
    console.error(`[/api/admin/tenants/${tenantId} PATCH]`, error);
    return jsonError(error.message, 500);
  }
  if (!data) {
    return jsonError("tenant not found", 404);
  }

  return NextResponse.json(
    { tenant: data },
    { headers: NO_STORE_HEADERS },
  );
}

/**
 * DELETE /api/admin/tenants/[tenantId]
 *
 * Owner-only workspace destroy. Destroys the agent computer (idempotent on 404)
 * when present, purges tenant-scoped data that needs explicit
 * cleanup (notably R2 objects behind Drive files), then deletes the tenant row
 * — `on delete cascade` on tenant_members / tenant_health / agents covers any
 * remaining tenant-scoped rows.
 *
 * Destroying the computer is irreversible: its volume, packages and
 * everything on it go with it. We do NOT take
 * a final R2 snapshot here yet — that lives with the destroy-job branch
 * once provisioning is durable.
 */
export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ tenantId: string }> },
) {
  const { tenantId } = await params;

  try {
    const sb = await supabaseServer();
    const {
      data: { user },
    } = await sb.auth.getUser();
    if (!user) {
      return NextResponse.json(
        { error: "unauthenticated" },
        { status: 401, headers: NO_STORE },
      );
    }

    const admin = supabaseAdmin();

    // Authorize: caller must be the tenant's owner. We don't rely on
    // RLS for this check because `supabaseAdmin()` bypasses RLS, and
    // we want to emit a precise 403 instead of a silent empty result.
    const { data: membership, error: membershipError } = await admin
      .from("tenant_members")
      .select("role")
      .eq("tenant_id", tenantId)
      .eq("user_id", user.id)
      .maybeSingle();
    if (membershipError) {
      console.error(
        `[/api/admin/tenants/${tenantId} DELETE] membership check failed`,
        membershipError,
      );
      return NextResponse.json(
        { error: membershipError.message },
        { status: 500, headers: NO_STORE },
      );
    }
    if (!membership || membership.role !== "owner") {
      return NextResponse.json(
        { error: "forbidden: only the tenant owner can destroy" },
        { status: 403, headers: NO_STORE },
      );
    }

    const { data: tenant, error: tenantError } = await admin
      .from("tenants")
      .select("id, slug")
      .eq("id", tenantId)
      .maybeSingle();
    if (tenantError) {
      console.error(
        `[/api/admin/tenants/${tenantId} DELETE] tenant fetch failed`,
        tenantError,
      );
      return NextResponse.json(
        { error: tenantError.message },
        { status: 500, headers: NO_STORE },
      );
    }
    if (!tenant) {
      return NextResponse.json(
        { error: "tenant not found" },
        { status: 404, headers: NO_STORE },
      );
    }

    try {
      await destroyWorkspaceRuntime(tenant.id);
    } catch (err) {
      console.error(
        `[/api/admin/tenants/${tenantId} DELETE] destroyWorkspaceRuntime failed`,
        err,
      );
      const message = err instanceof Error ? err.message : String(err);
      return NextResponse.json(
        { error: message, stage: "destroyRuntime" },
        { status: 502, headers: NO_STORE },
      );
    }

    try {
      const summary = await purgeTenantData(tenant.id);
      console.info(
        `[/api/admin/tenants/${tenantId} DELETE] purged tenant data`,
        summary,
      );
    } catch (err) {
      console.error(
        `[/api/admin/tenants/${tenantId} DELETE] purgeTenantData failed`,
        err,
      );
      const message = err instanceof Error ? err.message : String(err);
      return NextResponse.json(
        { error: message, stage: "purgeTenantData" },
        { status: 500, headers: NO_STORE },
      );
    }

    // Cloud storage deletes are counted, not guaranteed. Record that this
    // agent computer's storage must end up empty before the row that names
    // it is gone; the job re-lists, deletes what is left and verifies
    // (docs/data-deletion.md). Recording it must not block the delete.
    const storageJob = await enqueueTenantStorageDeletion({
      tenantId: tenant.id,
      tenantSlug: tenant.slug ?? null,
      requestedBy: user.id,
    }).catch((err) => {
      console.error(`[/api/admin/tenants/${tenantId} DELETE] could not record the storage check`, err);
      return null;
    });

    const { error: deleteError } = await admin
      .from("tenants")
      .delete()
      .eq("id", tenantId);
    if (deleteError) {
      // The agent computer still exists: its storage is not owed empty yet.
      if (storageJob) await cancelDeletionJob(storageJob.id, "the agent computer was not deleted").catch(() => undefined);
      console.error(
        `[/api/admin/tenants/${tenantId} DELETE] tenant delete failed`,
        deleteError,
      );
      return NextResponse.json(
        { error: deleteError.message },
        { status: 500, headers: NO_STORE },
      );
    }

    if (storageJob) await runDeletionNow(storageJob, 20_000);

    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  } catch (err) {
    console.error(`[/api/admin/tenants/${tenantId} DELETE] unhandled`, err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500, headers: NO_STORE },
    );
  }
}

// Provider-agnostic live status for the admin tenant detail page. Routes through
// the runtime seam so this file never imports a provider client directly.
async function probeRuntimeStatus_(tenantId: string): Promise<{
  live: {
    status: string;
    last_active_at: string | null;
    region?: string;
    /** Running instance count (0 = scaled to zero); null when the provider doesn't report it. */
    instances: number | null;
  } | null;
  error: string | null;
}> {
  try {
    const record = await loadTenantRuntime(tenantId);
    // Display read: shares the page load's provider read with the other routes.
    const { status, region, instances } = await probeRuntimeStatus(record, {
      maxAgeMs: DISPLAY_STATUS_MAX_AGE_MS,
    });
    return {
      live: { status, last_active_at: null, region: region ?? undefined, instances },
      error: null,
    };
  } catch (err) {
    if (isRuntimeProviderBusy(err)) return { live: null, error: PROVIDER_BUSY_READ_ERROR };
    return { live: null, error: err instanceof Error ? err.message : String(err) };
  }
}
