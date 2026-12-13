import { NextResponse } from "next/server";

import {
  NO_STORE_HEADERS,
  jsonError,
  requireTenantMember,
} from "@/lib/api/tenant-route-guard";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * DELETE /api/admin/tenants/[tenantId]/invitations/[invitationId]
 *
 * Revoke a pending invitation. The row stays for audit (status becomes
 * `revoked`) so the partial unique index unblocks re-invitation.
 */
export async function DELETE(
  _req: Request,
  {
    params,
  }: {
    params: Promise<{ tenantId: string; invitationId: string }>;
  },
) {
  const { tenantId, invitationId } = await params;
  const guard = await requireTenantMember(tenantId, "admin");
  if (!guard.ok) return guard.response;

  const admin = supabaseAdmin();

  const { data: existing, error: fetchError } = await admin
    .from("tenant_invitations")
    .select("id, status")
    .eq("id", invitationId)
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (fetchError) {
    console.error(
      `[/api/admin/tenants/${tenantId}/invitations/${invitationId} DELETE]`,
      fetchError,
    );
    return jsonError(fetchError.message, 500);
  }
  if (!existing) {
    return jsonError("invitation not found", 404);
  }
  if (existing.status !== "pending") {
    return jsonError(
      `cannot revoke invitation in '${existing.status}' state`,
      409,
    );
  }

  const { error: updateError } = await admin
    .from("tenant_invitations")
    .update({ status: "revoked" })
    .eq("id", invitationId)
    .eq("tenant_id", tenantId);
  if (updateError) {
    console.error(
      `[/api/admin/tenants/${tenantId}/invitations/${invitationId} DELETE] update`,
      updateError,
    );
    return jsonError(updateError.message, 500);
  }

  return NextResponse.json({ ok: true }, { headers: NO_STORE_HEADERS });
}
