import { NextResponse } from "next/server";

import { NO_STORE_HEADERS } from "@/lib/api/tenant-route-guard";
import { supabaseAdmin, supabaseServer } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

type InvitationRow = {
  id: string;
  tenant_id: string;
  email: string;
  role: string;
  status: string;
  token: string;
  expires_at: string;
  created_at: string;
  tenants:
    | { id: string; slug: string; name: string | null }
    | { id: string; slug: string; name: string | null }[]
    | null;
};

/**
 * GET /api/inbox/invitations
 *
 * User-scoped notification source for workspace invitations.
 * Membership is still only created by the explicit invitation accept route.
 */
export async function GET() {
  const sb = await supabaseServer();
  const {
    data: { user },
  } = await sb.auth.getUser();
  if (!user?.email) {
    return NextResponse.json(
      { error: "unauthenticated" },
      { status: 401, headers: NO_STORE_HEADERS },
    );
  }

  const admin = supabaseAdmin();
  const normalizedEmail = user.email.toLowerCase();
  const { data, error } = await admin
    .from("tenant_invitations")
    .select(
      "id, tenant_id, email, role, status, token, expires_at, created_at, tenants:tenant_id (id, slug, name)",
    )
    .eq("email", normalizedEmail)
    .order("created_at", { ascending: false });

  if (error) {
    return NextResponse.json(
      { error: error.message },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }

  const rows = (data ?? []) as unknown as InvitationRow[];
  const tenantIds = Array.from(new Set(rows.map((row) => row.tenant_id)));
  const existingMemberships = new Set<string>();

  if (tenantIds.length > 0) {
    const { data: memberships, error: membershipError } = await admin
      .from("tenant_members")
      .select("tenant_id")
      .eq("user_id", user.id)
      .in("tenant_id", tenantIds);

    if (membershipError) {
      return NextResponse.json(
        { error: membershipError.message },
        { status: 500, headers: NO_STORE_HEADERS },
      );
    }

    for (const membership of memberships ?? []) {
      existingMemberships.add(membership.tenant_id);
    }
  }

  const now = Date.now();
  const invitations = rows
    .filter((row) => {
      if (row.status !== "pending") return true;
      if (new Date(row.expires_at).getTime() <= now) return true;
      return !existingMemberships.has(row.tenant_id);
    })
    .map((row) => {
      const tenant = Array.isArray(row.tenants) ? row.tenants[0] : row.tenants;
      const status =
        row.status === "pending" && new Date(row.expires_at).getTime() <= now
          ? "expired"
          : row.status;
      return {
        id: row.id,
        tenantId: row.tenant_id,
        email: row.email,
        role: row.role,
        status,
        expiresAt: row.expires_at,
        createdAt: row.created_at,
        href: status === "pending" ? `/invitations/${row.token}` : null,
        tenant: tenant
          ? {
              id: tenant.id,
              slug: tenant.slug,
              name: tenant.name,
            }
          : null,
      };
    });

  return NextResponse.json({ invitations }, { headers: NO_STORE_HEADERS });
}
