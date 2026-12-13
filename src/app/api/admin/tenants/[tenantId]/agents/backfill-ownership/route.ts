import { NextResponse } from "next/server";

import { workspaceOwnerUserId } from "@/lib/agents/ownership";
import {
  NO_STORE_HEADERS,
  jsonError,
  requireTenantMember,
} from "@/lib/api/tenant-route-guard";
import { ADMIN_AGENT_SLUGS } from "@/lib/mastra/default-agents";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

/**
 * POST /api/admin/tenants/[tenantId]/agents/backfill-ownership
 *
 * Stamp `owner_user_id = workspaceOwnerUserId(tenant)` on every agent row that
 * is still ownerless, so "every agent belongs to a human" holds for workspaces
 * provisioned before per-agent ownership existed (the legacy leader + Newbie
 * workers + any pre-ownership specialists).
 *
 * `run_visibility` is left as-is (these workspace-shared agents stay `public` →
 * runnable by every member; the backfill never makes an existing agent
 * unrunnable). Owner/admin only. Idempotent: re-running stamps nothing once all
 * rows have an owner.
 */
export async function POST(
  _req: Request,
  { params }: { params: Promise<{ tenantId: string }> },
) {
  const { tenantId } = await params;
  const guard = await requireTenantMember(tenantId, "admin");
  if (!guard.ok) return guard.response;

  const ownerUserId = await workspaceOwnerUserId(tenantId);
  if (!ownerUserId) {
    return jsonError("agent computer has no members to own its agents", 409);
  }

  const admin = supabaseAdmin();

  // Pin the workspace admin agent (管理者, slug administrator|leader) to the
  // 'admins' run tier so its workspace-wide admin tools aren't member-runnable.
  // Idempotent: only touches admin-slug rows not already on the tier.
  const { error: adminTierError } = await admin
    .from("agents")
    .update({ run_visibility: "admins" })
    .eq("tenant_id", tenantId)
    .in("slug", [...ADMIN_AGENT_SLUGS])
    .neq("run_visibility", "admins");
  if (adminTierError) {
    console.error(
      `[/api/admin/tenants/${tenantId}/agents/backfill-ownership] admin-tier`,
      adminTierError,
    );
    return jsonError(adminTierError.message, 500);
  }

  const { data: orphans, error: loadError } = await admin
    .from("agents")
    .select("id, slug")
    .eq("tenant_id", tenantId)
    .is("owner_user_id", null);
  if (loadError) {
    console.error(
      `[/api/admin/tenants/${tenantId}/agents/backfill-ownership] load`,
      loadError,
    );
    return jsonError(loadError.message, 500);
  }

  if (!orphans || orphans.length === 0) {
    return NextResponse.json(
      { ownerUserId, backfilled: 0, slugs: [] },
      { headers: NO_STORE_HEADERS },
    );
  }

  const { error: updateError } = await admin
    .from("agents")
    .update({ owner_user_id: ownerUserId })
    .eq("tenant_id", tenantId)
    .is("owner_user_id", null);
  if (updateError) {
    console.error(
      `[/api/admin/tenants/${tenantId}/agents/backfill-ownership] update`,
      updateError,
    );
    return jsonError(updateError.message, 500);
  }

  return NextResponse.json(
    {
      ownerUserId,
      backfilled: orphans.length,
      slugs: orphans.map((row) => row.slug),
    },
    { headers: NO_STORE_HEADERS },
  );
}
