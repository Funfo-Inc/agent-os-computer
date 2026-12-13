import { NextResponse } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { getSessionAccess } from "@/lib/chat/session-access";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Revoke a single share. Allowed callers:
 *   - The session owner (anyone they previously shared with).
 *   - The viewer themselves (self-removal — "leave thread"). Cheap and
 *     friendly: a viewer who no longer cares about a thread someone else
 *     shared with them shouldn't need to ask the owner to clean it up.
 *
 * Idempotent: deleting a non-existent grant returns 200 with `{ ok: true }`
 * so the UI can retry safely.
 */
export async function DELETE(
  _request: Request,
  ctx: { params: Promise<{ sessionId: string; userId: string }> },
) {
  const { sessionId, userId } = await ctx.params;
  if (!sessionId || !UUID_RE.test(sessionId)) {
    return NextResponse.json(
      { error: "invalid sessionId" },
      { status: 400, headers: NO_STORE },
    );
  }
  // `me` is a convenience alias the UI uses for self-removal so we
  // don't have to thread the caller's user id through every component.
  // It's resolved to `tenant.userId` once we authenticate below.
  const isSelfAlias = userId === "me";
  if (!isSelfAlias && (!userId || !UUID_RE.test(userId))) {
    return NextResponse.json(
      { error: "invalid userId" },
      { status: 400, headers: NO_STORE },
    );
  }

  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }
  const targetUserId = isSelfAlias ? tenant.userId : userId;

  const admin = supabaseAdmin();
  const accessResult = await getSessionAccess(admin, {
    sessionId,
    tenantId: tenant.tenantId,
    userId: tenant.userId,
  });
  if (!accessResult.ok) {
    return NextResponse.json(
      { error: accessResult.error },
      { status: accessResult.status, headers: NO_STORE },
    );
  }
  const isOwner = accessResult.access.role === "owner";
  const isSelfRemoval = targetUserId === tenant.userId;
  if (!isOwner && !isSelfRemoval) {
    return NextResponse.json(
      { error: "only the thread owner can revoke other members" },
      { status: 403, headers: NO_STORE },
    );
  }

  const { error } = await admin
    .from("chat_session_shares")
    .delete()
    .eq("session_id", sessionId)
    .eq("user_id", targetUserId);
  if (error) {
    return NextResponse.json(
      { error: error.message },
      { status: 500, headers: NO_STORE },
    );
  }

  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}
