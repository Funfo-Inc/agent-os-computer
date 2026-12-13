import { NextResponse, type NextRequest } from "next/server";

import {
  ACTIVE_WORKSPACE_COOKIE,
  rememberActiveWorkspaceForUser,
  setActiveWorkspaceCookie,
} from "@/lib/api/current-tenant";
import { supabaseAdmin, supabaseServer } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * GET /api/me/active-workspace
 *
 * Cheap read-side endpoint for the workspace switcher: returns the cookie
 * value plus the resolved tenant row (name/slug) so the dropdown can show
 * the active workspace's name without a second roundtrip. Falls back to a
 * 204 when there is no active membership yet.
 */
export async function GET(request: NextRequest) {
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

  const cookieTenantId = request.cookies.get(ACTIVE_WORKSPACE_COOKIE)?.value ?? null;
  const admin = supabaseAdmin();

  // Validate the cookie still points at a workspace the user is in.
  if (cookieTenantId) {
    const { data, error } = await admin
      .from("tenant_members")
      .select(
        `tenant_id, role,
         tenants:tenant_id (
           id, slug, name,
           workspace_runtimes (status)
         )`,
      )
      .eq("user_id", user.id)
      .eq("tenant_id", cookieTenantId)
      .maybeSingle();
    if (error) {
      console.error("[/api/me/active-workspace GET] cookie lookup failed", error);
      return NextResponse.json(
        { error: error.message },
        { status: 500, headers: NO_STORE },
      );
    }
    if (data) {
      const tenant = Array.isArray(data.tenants) ? data.tenants[0] : data.tenants;
      await rememberActiveWorkspaceForUser(
        user.id,
        data.tenant_id,
        user.user_metadata,
      );
      return NextResponse.json(
        {
          tenantId: data.tenant_id,
          role: data.role,
          tenant: tenant ?? null,
        },
        { headers: NO_STORE },
      );
    }
  }

  const preferredTenantId = lastActiveWorkspaceId(user.user_metadata);
  if (preferredTenantId) {
    const { data, error } = await admin
      .from("tenant_members")
      .select(
        `tenant_id, role,
         tenants:tenant_id (
           id, slug, name,
           workspace_runtimes (status)
         )`,
      )
      .eq("user_id", user.id)
      .eq("tenant_id", preferredTenantId)
      .maybeSingle();
    if (error) {
      console.error("[/api/me/active-workspace GET] preference lookup failed", error);
      return NextResponse.json(
        { error: error.message },
        { status: 500, headers: NO_STORE },
      );
    }
    if (data) {
      const tenant = Array.isArray(data.tenants) ? data.tenants[0] : data.tenants;
      await setActiveWorkspaceCookie(data.tenant_id);
      return NextResponse.json(
        {
          tenantId: data.tenant_id,
          role: data.role,
          tenant: tenant ?? null,
        },
        { headers: NO_STORE },
      );
    }
  }

  // No valid cookie or saved preference — surface the most recently joined membership.
  const { data: fallback, error: fallbackError } = await admin
    .from("tenant_members")
    .select(
        `tenant_id, role, created_at,
         tenants:tenant_id (
           id, slug, name,
           workspace_runtimes (status)
         )`,
    )
    .eq("user_id", user.id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (fallbackError) {
    console.error(
      "[/api/me/active-workspace GET] fallback lookup failed",
      fallbackError,
    );
    return NextResponse.json(
      { error: fallbackError.message },
      { status: 500, headers: NO_STORE },
    );
  }
  if (!fallback) {
    return NextResponse.json(
      { tenantId: null, role: null, tenant: null },
      { headers: NO_STORE },
    );
  }

  const fallbackTenant = Array.isArray(fallback.tenants)
    ? fallback.tenants[0]
    : fallback.tenants;
  await setActiveWorkspaceCookie(fallback.tenant_id);
  await rememberActiveWorkspaceForUser(
    user.id,
    fallback.tenant_id,
    user.user_metadata,
  );
  return NextResponse.json(
    {
      tenantId: fallback.tenant_id,
      role: fallback.role,
      tenant: fallbackTenant ?? null,
    },
    { headers: NO_STORE },
  );
}

/**
 * POST /api/me/active-workspace
 *
 * Body: `{ tenantId: string }`. Validates the caller is a member of the
 * target workspace, then sets the `agent-os.active_workspace_id` cookie so
 * subsequent route handlers (chat, agents, drive, ...) resolve via
 * `currentTenant()`.
 *
 * Returns the resolved tenant so the switcher can update its UI without
 * a follow-up GET.
 */
export async function POST(request: NextRequest) {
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

  let payload: { tenantId?: unknown };
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json(
      { error: "invalid JSON body" },
      { status: 400, headers: NO_STORE },
    );
  }

  const tenantId = typeof payload.tenantId === "string" ? payload.tenantId.trim() : "";
  if (!tenantId) {
    return NextResponse.json(
      { error: "tenantId is required" },
      { status: 400, headers: NO_STORE },
    );
  }

  const admin = supabaseAdmin();

  const { data: membership, error: memberError } = await admin
    .from("tenant_members")
    .select(
      `tenant_id, role,
       tenants:tenant_id (
         id, slug, name,
         workspace_runtimes (status)
       )`,
    )
    .eq("user_id", user.id)
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (memberError) {
    console.error(
      "[/api/me/active-workspace POST] membership check failed",
      memberError,
    );
    return NextResponse.json(
      { error: memberError.message },
      { status: 500, headers: NO_STORE },
    );
  }
  if (!membership) {
    return NextResponse.json(
      { error: "forbidden: not a member of that agent computer" },
      { status: 403, headers: NO_STORE },
    );
  }

  await setActiveWorkspaceCookie(tenantId);
  await rememberActiveWorkspaceForUser(user.id, tenantId, user.user_metadata);

  const tenant = Array.isArray(membership.tenants)
    ? membership.tenants[0]
    : membership.tenants;

  return NextResponse.json(
    {
      tenantId: membership.tenant_id,
      role: membership.role,
      tenant: tenant ?? null,
    },
    { headers: NO_STORE },
  );
}

function lastActiveWorkspaceId(metadata: unknown): string | null {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return null;
  const value = (metadata as Record<string, unknown>).last_active_workspace_id;
  return typeof value === "string" && value.trim() ? value.trim() : null;
}
