import { NextResponse } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { isEmbedVisitor } from "@/lib/embed/visitor-server";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

export type TaskAssigneeMember = {
  userId: string;
  email: string | null;
  name: string | null;
  avatarUrl: string | null;
  role: "owner" | "admin" | "member";
};

/**
 * GET /api/tasks/options
 *
 * Light-weight tenant lookup used by the task create/detail UI to
 * populate the assignee picker. Returns the active workspace's members
 * (id + display fields) and the caller's user id so the client can
 * default-select "me".
 *
 * Reuses the same `auth.users` hydration pattern as
 * `/api/admin/tenants/[tenantId]/members` but is scoped to the active
 * workspace cookie so the client doesn't need to know its tenant id.
 */
export async function GET() {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }

  const admin = supabaseAdmin();

  // Embed-provisioned members of this agent computer (src/lib/embed/visitor.ts)
  // are external visitors; this member listing would hand them every member's
  // email. Same refusal as /api/admin/tenants/[tenantId]/members.
  const { data: callerData } = await admin.auth.admin.getUserById(
    tenant.userId,
  );
  const callerMeta = (callerData?.user?.user_metadata ?? {}) as Record<
    string,
    unknown
  >;
  // The mapping row decides; the stamp in the account's own metadata is only
  // a second signal, because the account can edit it.
  if (
    await isEmbedVisitor({
      tenantId: tenant.tenantId,
      tenantSlug: tenant.tenantSlug,
      userId: tenant.userId,
      userMetadata: callerMeta,
    })
  ) {
    return NextResponse.json(
      { error: "forbidden: not available to embed members" },
      { status: 403, headers: NO_STORE },
    );
  }

  const { data: rows, error } = await admin
    .from("tenant_members")
    .select("user_id, role, created_at")
    .eq("tenant_id", tenant.tenantId)
    .order("created_at", { ascending: true });
  if (error) {
    return NextResponse.json(
      { error: error.message },
      { status: 500, headers: NO_STORE },
    );
  }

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
          role: (row.role ?? "member") as TaskAssigneeMember["role"],
        } satisfies TaskAssigneeMember;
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
        avatarUrl: typeof meta.avatar_url === "string" ? meta.avatar_url : null,
        role: (row.role ?? "member") as TaskAssigneeMember["role"],
      } satisfies TaskAssigneeMember;
    }),
  );

  return NextResponse.json(
    { members, callerUserId: tenant.userId },
    { headers: NO_STORE },
  );
}
