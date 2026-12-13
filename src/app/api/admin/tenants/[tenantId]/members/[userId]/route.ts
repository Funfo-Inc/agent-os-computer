import { NextResponse, type NextRequest } from "next/server";

import {
  NO_STORE_HEADERS,
  jsonError,
  requireTenantMember,
} from "@/lib/api/tenant-route-guard";
import { clearActiveWorkspaceCookie } from "@/lib/api/current-tenant";
import {
  offboardMemberAgents,
  type MemberAgentOffboarding,
} from "@/lib/api/member-offboarding";
import { offboardEmbedMember } from "@/lib/embed/session";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
// Off-boarding deletes private agents on the tenant runtime, which may need a
// cold wake first.
export const maxDuration = 300;

type Role = "owner" | "admin" | "member";
const ROLE_RANK: Record<Role, number> = { member: 0, admin: 1, owner: 2 };

function isRole(value: unknown): value is Role {
  return value === "owner" || value === "admin" || value === "member";
}

/**
 * PATCH /api/admin/tenants/[tenantId]/members/[userId]
 *
 * Body: `{ role: "owner" | "admin" | "member" }`
 *
 * Rules:
 *   - Caller must be admin+.
 *   - Only an owner may *promote to* or *demote from* the `owner` role.
 *   - Demoting the last owner is refused (the workspace would lose its
 *     destroy-capable role).
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ tenantId: string; userId: string }> },
) {
  const { tenantId, userId } = await params;
  const guard = await requireTenantMember(tenantId, "admin");
  if (!guard.ok) return guard.response;

  let payload: { role?: unknown };
  try {
    payload = await request.json();
  } catch {
    return jsonError("invalid JSON body", 400);
  }
  if (!isRole(payload.role)) {
    return jsonError(
      "role must be one of: owner, admin, member",
      400,
    );
  }
  const newRole = payload.role;

  const admin = supabaseAdmin();

  const { data: callerRow } = await admin
    .from("tenant_members")
    .select("role")
    .eq("tenant_id", tenantId)
    .eq("user_id", guard.userId)
    .maybeSingle();
  const callerRole = (callerRow?.role ?? "member") as Role;

  const { data: targetRow, error: targetError } = await admin
    .from("tenant_members")
    .select("role")
    .eq("tenant_id", tenantId)
    .eq("user_id", userId)
    .maybeSingle();
  if (targetError) {
    console.error(
      `[/api/admin/tenants/${tenantId}/members/${userId} PATCH] target lookup`,
      targetError,
    );
    return jsonError(targetError.message, 500);
  }
  if (!targetRow) {
    return jsonError("member not found", 404);
  }
  const currentRole = targetRow.role as Role;

  // Only owners may touch the owner role on either side.
  const ownerInvolved = newRole === "owner" || currentRole === "owner";
  if (ownerInvolved && callerRole !== "owner") {
    return jsonError(
      "only an owner can grant or revoke the owner role",
      403,
    );
  }

  // No-op short-circuit.
  if (currentRole === newRole) {
    return NextResponse.json(
      { ok: true, userId, role: newRole, unchanged: true },
      { headers: NO_STORE_HEADERS },
    );
  }

  // Last-owner guard: prevent the workspace from losing its only owner.
  if (currentRole === "owner" && newRole !== "owner") {
    const { count, error: countError } = await admin
      .from("tenant_members")
      .select("user_id", { count: "exact", head: true })
      .eq("tenant_id", tenantId)
      .eq("role", "owner");
    if (countError) {
      return jsonError(countError.message, 500);
    }
    if ((count ?? 0) <= 1) {
      return jsonError(
        "refused: cannot demote the last owner. Promote another member to owner first.",
        409,
      );
    }
  }

  const { error: updateError } = await admin
    .from("tenant_members")
    .update({ role: newRole })
    .eq("tenant_id", tenantId)
    .eq("user_id", userId);
  if (updateError) {
    console.error(
      `[/api/admin/tenants/${tenantId}/members/${userId} PATCH] update`,
      updateError,
    );
    return jsonError(updateError.message, 500);
  }

  // Touch caller for the unused-var lint: rank intentionally not used
  // here — owner promote/demote is the only place rank ordering would
  // matter and that's checked above.
  void ROLE_RANK;

  return NextResponse.json(
    { ok: true, userId, role: newRole },
    { headers: NO_STORE_HEADERS },
  );
}

/**
 * DELETE /api/admin/tenants/[tenantId]/members/[userId]
 *
 * Removes the member from the workspace. Self-leave is allowed for any
 * non-owner role. Removing the last owner is refused (transfer ownership
 * first via PATCH). Admins can remove members and other admins; only
 * owners can remove other owners.
 *
 * After the membership row is gone the member's agents are off-boarded
 * (see `offboardMemberAgents`): private agents are hard-deleted, public
 * agents transfer to the workspace owner, collaborator grants are revoked.
 * The response reports what happened under `agents`.
 */
export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ tenantId: string; userId: string }> },
) {
  const { tenantId, userId } = await params;
  const admin = supabaseAdmin();

  // Self-leave path: allow any member to remove themselves (with the
  // last-owner guard below). Otherwise require admin+.
  const isSelf = false; // determined after guard

  const guard = await requireTenantMember(tenantId, "member");
  if (!guard.ok) return guard.response;

  const selfLeave = guard.userId === userId;

  if (!selfLeave) {
    // Removing someone else requires admin+.
    const { data: callerRow } = await admin
      .from("tenant_members")
      .select("role")
      .eq("tenant_id", tenantId)
      .eq("user_id", guard.userId)
      .maybeSingle();
    const callerRole = (callerRow?.role ?? "member") as Role;
    if (callerRole !== "owner" && callerRole !== "admin") {
      return jsonError(
        "forbidden: admin role required to remove other members",
        403,
      );
    }

    // Only an owner can remove an owner.
    const { data: targetRow } = await admin
      .from("tenant_members")
      .select("role")
      .eq("tenant_id", tenantId)
      .eq("user_id", userId)
      .maybeSingle();
    if (!targetRow) return jsonError("member not found", 404);
    if (targetRow.role === "owner" && callerRole !== "owner") {
      return jsonError("forbidden: only an owner can remove an owner", 403);
    }
  }

  // Last-owner guard regardless of self/not-self.
  const { data: targetRow2, error: tErr } = await admin
    .from("tenant_members")
    .select("role")
    .eq("tenant_id", tenantId)
    .eq("user_id", userId)
    .maybeSingle();
  if (tErr) return jsonError(tErr.message, 500);
  if (!targetRow2) return jsonError("member not found", 404);

  if (targetRow2.role === "owner") {
    const { count, error: cErr } = await admin
      .from("tenant_members")
      .select("user_id", { count: "exact", head: true })
      .eq("tenant_id", tenantId)
      .eq("role", "owner");
    if (cErr) return jsonError(cErr.message, 500);
    if ((count ?? 0) <= 1) {
      return jsonError(
        "refused: cannot remove the last owner. Transfer ownership first.",
        409,
      );
    }
  }

  const { error: delError } = await admin
    .from("tenant_members")
    .delete()
    .eq("tenant_id", tenantId)
    .eq("user_id", userId);
  if (delError) {
    console.error(
      `[/api/admin/tenants/${tenantId}/members/${userId} DELETE]`,
      delError,
    );
    return jsonError(delError.message, 500);
  }

  // Off-board the removed member's agents. Best-effort: the membership row
  // is already gone, so a partial failure here must not fail the removal —
  // per-agent problems come back in `agents.failed` for the UI to surface.
  let agents: MemberAgentOffboarding | null = null;
  try {
    agents = await offboardMemberAgents(tenantId, userId);
    if (agents.failed.length > 0) {
      console.warn(
        `[/api/admin/tenants/${tenantId}/members/${userId} DELETE] offboarding failures`,
        agents.failed,
      );
    }
  } catch (err) {
    console.error(
      `[/api/admin/tenants/${tenantId}/members/${userId} DELETE] offboarding`,
      err,
    );
  }

  // Embed members additionally carry embed state (the chain mapping + consent
  // stamp). Left behind, it would resurrect on their next signed visit as a
  // half-broken session — tear it down so a still-signed visitor re-provisions
  // from scratch instead. Best-effort, same as agent offboarding above.
  let embedOffboarded = false;
  try {
    embedOffboarded = await offboardEmbedMember(tenantId, userId);
  } catch (err) {
    console.error(
      `[/api/admin/tenants/${tenantId}/members/${userId} DELETE] embed offboarding`,
      err,
    );
  }

  // If the caller just left their currently-active workspace, clear the
  // cookie so the next request re-picks a default. We don't need to do
  // this for non-self deletes — a removed user will hit the cookie-stale
  // fallback in `currentTenant()` on their next request.
  if (selfLeave) {
    try {
      await clearActiveWorkspaceCookie();
    } catch (err) {
      console.warn(
        `[/api/admin/tenants/${tenantId}/members/${userId} DELETE] clear cookie`,
        err,
      );
    }
  }

  // Suppress the unused boolean (kept for clarity above).
  void isSelf;

  return NextResponse.json(
    { ok: true, userId, selfLeave, agents, embed: embedOffboarded },
    { headers: NO_STORE_HEADERS },
  );
}
