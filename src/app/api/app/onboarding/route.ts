import { NextResponse, type NextRequest } from "next/server";

import { supabaseServer } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * Records that the signed-in user has seen the welcome tour for a given
 * workspace, by appending the tenant id to `user_metadata.onboarded_workspaces`.
 * The workspace page reads that list to decide whether to auto-show the tour, so
 * marking it here prevents the tour from re-appearing on the next load.
 *
 * Uses the user-scoped client (`sb.auth.updateUser`) — the user editing their
 * own metadata, same trust model as `/api/account/profile`; no admin client,
 * no RLS surface. Idempotent.
 */
export async function POST(request: NextRequest) {
  const sb = await supabaseServer();
  const {
    data: { user },
    error: userError,
  } = await sb.auth.getUser();
  if (userError || !user) {
    return NextResponse.json(
      { error: userError?.message ?? "unauthorized" },
      { status: 401, headers: NO_STORE },
    );
  }

  const body = (await request.json().catch(() => null)) as { tenantId?: unknown } | null;
  const tenantId = typeof body?.tenantId === "string" ? body.tenantId.trim() : "";
  if (!tenantId) {
    return NextResponse.json(
      { error: "tenantId is required" },
      { status: 400, headers: NO_STORE },
    );
  }

  const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
  const current = Array.isArray(meta.onboarded_workspaces)
    ? meta.onboarded_workspaces.filter((v): v is string => typeof v === "string")
    : [];

  if (current.includes(tenantId)) {
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  }

  const { error } = await sb.auth.updateUser({
    data: { onboarded_workspaces: [...current, tenantId] },
  });
  if (error) {
    return NextResponse.json(
      { error: error.message },
      { status: 502, headers: NO_STORE },
    );
  }

  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}
