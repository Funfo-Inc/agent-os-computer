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
 * GET /api/admin/tenants/[tenantId]/members
 *
 * Lists every member of the workspace plus their email and role. Members
 * (any rank) can read; only admins/owners can mutate via the [userId]
 * sub-route. We use service-role to read auth.users since the public
 * Supabase API doesn't expose `auth.users` selects to row-level callers.
 */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ tenantId: string }> },
) {
  const { tenantId } = await params;
  const guard = await requireTenantMember(tenantId, "member");
  if (!guard.ok) return guard.response;
  // Embed viewers hold a real member row, but they are external visitors —
  // this listing would hand them every member's email. Their embed UI never
  // calls this route (the thread-sharing tab is hidden there), so refuse it
  // outright rather than trusting the client.
  if (guard.isEmbedViewer) {
    return jsonError("forbidden: not available to embed members", 403);
  }

  const admin = supabaseAdmin();

  const { data: rows, error } = await admin
    .from("tenant_members")
    .select("user_id, role, created_at")
    .eq("tenant_id", tenantId)
    .order("created_at", { ascending: true });
  if (error) {
    console.error(
      `[/api/admin/tenants/${tenantId}/members GET] supabase error`,
      error,
    );
    return jsonError(error.message, 500);
  }

  // Hydrate each member with their auth.users email + display fields.
  // n+1 here is fine for the small member counts we expect; if a workspace
  // ever crosses ~100 members swap to listUsers() with a page cursor.
  const members = await Promise.all(
    (rows ?? []).map(async (row) => {
      const { data, error: userError } = await admin.auth.admin.getUserById(
        row.user_id,
      );
      if (userError || !data?.user) {
        return {
          userId: row.user_id,
          email: null,
          name: null,
          avatarUrl: null,
          role: row.role,
          joinedAt: row.created_at,
        };
      }
      const u = data.user;
      const meta = (u.user_metadata ?? {}) as Record<string, unknown>;
      return {
        userId: u.id,
        email: u.email ?? null,
        name:
          (typeof meta.username === "string" ? meta.username : null) ??
          (typeof meta.full_name === "string" ? meta.full_name : null) ??
          (typeof meta.name === "string" ? meta.name : null) ??
          null,
        avatarUrl:
          typeof meta.avatar_url === "string" ? meta.avatar_url : null,
        role: row.role,
        joinedAt: row.created_at,
      };
    }),
  );

  return NextResponse.json(
    { members, callerUserId: guard.userId },
    { headers: NO_STORE_HEADERS },
  );
}
