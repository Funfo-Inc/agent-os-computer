import { NextResponse, type NextRequest } from "next/server";

import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";
import { agentSafeDisplayName } from "@/lib/api/user-display-name";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * POST /api/runtime/members/list
 *
 * Runtime-only callback behind the `member_list` agent tool: the workspace
 * member roster (id, display name, role, joined-at) so admin agents can
 * resolve "share this with Aki" to a user id and answer "who is in this
 * workspace?". Same visibility as the UI's Members page — any member may
 * read — but deliberately WITHOUT email addresses: display names fall back
 * to the email's local part, never the full address, so the model has
 * nothing to reprint.
 *
 * Auth: per-tenant gateway secret; the acting user must be a member.
 * Body: { tenantId, actingUserId }
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as {
    tenantId?: unknown;
    actingUserId?: unknown;
  } | null;
  const tenantId = stringValue(body?.tenantId);
  const actingUserId = stringValue(body?.actingUserId);

  if (!tenantId) {
    return NextResponse.json({ error: "tenantId is required" }, { status: 400, headers: NO_STORE });
  }
  if (!(await isRuntimeRequestAuthorized(request, tenantId))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }
  if (!actingUserId) {
    return NextResponse.json({ error: "actingUserId is required" }, { status: 400, headers: NO_STORE });
  }

  const admin = supabaseAdmin();
  const { data: rows, error } = await admin
    .from("tenant_members")
    .select("user_id, role, created_at")
    .eq("tenant_id", tenantId)
    .order("created_at", { ascending: true });
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
  }
  if (!(rows ?? []).some((row) => row.user_id === actingUserId)) {
    return NextResponse.json(
      { error: "actingUserId is not a member of this agent computer" },
      { status: 403, headers: NO_STORE },
    );
  }

  const members = await Promise.all(
    (rows ?? []).map(async (row) => ({
      userId: row.user_id as string,
      name: await agentSafeDisplayName(row.user_id as string),
      role: (row.role as string) ?? "member",
      joinedAt: (row.created_at as string) ?? null,
    })),
  );

  return NextResponse.json({ members }, { headers: NO_STORE });
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}
