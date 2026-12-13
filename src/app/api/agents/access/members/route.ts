import { NextResponse } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { supabaseAdmin } from "@/lib/supabase/server";
import { hasEmbedMapping } from "@/lib/embed/visitor-server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * GET /api/agents/access/members
 *
 * Workspace-scoped member list for the agent run-access "share with specific
 * people" picker. Resolves the workspace from the caller's active tenant (no
 * tenantId in the path, unlike the admin members route), so client components
 * that only know the workspace slug can populate the picker. Any member can read.
 */
export async function GET() {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });
  }

  // An embed visitor is an outside person holding a member account. This list
  // would hand them the name and email of every member and every other
  // visitor, so they don't get it (as on the members and task-options routes).
  if (await hasEmbedMapping(tenant.tenantId, tenant.userId)) {
    return NextResponse.json({ error: "forbidden: not available to embed members" }, { status: 403, headers: NO_STORE });
  }

  const admin = supabaseAdmin();
  const { data: rows, error } = await admin
    .from("tenant_members")
    .select("user_id, role, created_at")
    .eq("tenant_id", tenant.tenantId)
    .order("created_at", { ascending: true });
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
  }

  const members = await Promise.all(
    (rows ?? []).map(async (row) => {
      const { data } = await admin.auth.admin.getUserById(row.user_id);
      const u = data?.user;
      const meta = (u?.user_metadata ?? {}) as Record<string, unknown>;
      const name =
        (typeof meta.username === "string" ? meta.username : null) ??
        (typeof meta.full_name === "string" ? meta.full_name : null) ??
        (typeof meta.name === "string" ? meta.name : null) ??
        null;
      // OAuth providers populate `avatar_url` (GitHub/Supabase) or `picture`
      // (Google); fall back to null so the UI shows a generic icon.
      const avatarUrl =
        (typeof meta.avatar_url === "string" ? meta.avatar_url : null) ??
        (typeof meta.picture === "string" ? meta.picture : null) ??
        null;
      return {
        userId: row.user_id,
        email: u?.email ?? null,
        name,
        avatarUrl,
        role: row.role,
      };
    }),
  );

  return NextResponse.json(
    { members, callerUserId: tenant.userId },
    { headers: NO_STORE },
  );
}
