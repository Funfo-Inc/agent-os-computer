import { NextResponse } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { getSessionAccess } from "@/lib/chat/session-access";
import { createInboxNotifications } from "@/lib/inbox/notify";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Per-thread share management.
 *
 *   GET  /api/chat/sessions/:id/shares  — owner-only; list current grants.
 *   POST /api/chat/sessions/:id/shares  — owner-only; { userIds: string[] }
 *                                          adds new viewers.
 *
 * Adds are idempotent (upsert on the composite PK). Members not in the
 * session's tenant are silently dropped — we never grant cross-tenant
 * access even if the client asks for it.
 */

type ShareRow = {
  user_id: string;
  shared_by: string | null;
  shared_at: string;
};

type SharePayload = {
  userId: string;
  email: string | null;
  name: string | null;
  avatarUrl: string | null;
  sharedBy: string | null;
  sharedAt: string;
};

export async function GET(
  _request: Request,
  ctx: { params: Promise<{ sessionId: string }> },
) {
  const { sessionId } = await ctx.params;
  if (!sessionId || !UUID_RE.test(sessionId)) {
    return NextResponse.json(
      { error: "invalid sessionId" },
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
  if (accessResult.access.role !== "owner") {
    return NextResponse.json(
      { error: "only the thread owner can view shares" },
      { status: 403, headers: NO_STORE },
    );
  }

  const shares = await loadShares(admin, sessionId);
  return NextResponse.json(
    { shares, ownerUserId: accessResult.access.ownerUserId },
    { headers: NO_STORE },
  );
}

export async function POST(
  request: Request,
  ctx: { params: Promise<{ sessionId: string }> },
) {
  const { sessionId } = await ctx.params;
  if (!sessionId || !UUID_RE.test(sessionId)) {
    return NextResponse.json(
      { error: "invalid sessionId" },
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

  let body: { userIds?: unknown };
  try {
    body = (await request.json()) as { userIds?: unknown };
  } catch {
    return NextResponse.json(
      { error: "invalid JSON body" },
      { status: 400, headers: NO_STORE },
    );
  }

  if (!Array.isArray(body.userIds)) {
    return NextResponse.json(
      { error: "userIds must be an array of UUIDs" },
      { status: 400, headers: NO_STORE },
    );
  }
  const requestedUserIds = Array.from(
    new Set(
      body.userIds.filter(
        (value): value is string =>
          typeof value === "string" && UUID_RE.test(value),
      ),
    ),
  );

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
  if (accessResult.access.role !== "owner") {
    return NextResponse.json(
      { error: "only the thread owner can add shares" },
      { status: 403, headers: NO_STORE },
    );
  }

  // Filter to tenant members so we never grant cross-tenant access
  // (and never share a thread with the owner themselves — the row
  // would be a no-op but it'd show up in the viewer's "Shared" list
  // confusingly). Both filters happen as a single query.
  let validUserIds: string[] = [];
  if (requestedUserIds.length > 0) {
    const { data, error } = await admin
      .from("tenant_members")
      .select("user_id")
      .eq("tenant_id", tenant.tenantId)
      .in("user_id", requestedUserIds);
    if (error) {
      return NextResponse.json(
        { error: error.message },
        { status: 500, headers: NO_STORE },
      );
    }
    validUserIds = (data ?? [])
      .map((row) => (row as { user_id: string }).user_id)
      .filter((id) => id !== accessResult.access.ownerUserId);
  }

  let addedUserIds: string[] = [];
  if (validUserIds.length > 0) {
    const existingShares = await admin
      .from("chat_session_shares")
      .select("user_id")
      .eq("session_id", sessionId)
      .in("user_id", validUserIds);
    if (existingShares.error) {
      return NextResponse.json(
        { error: existingShares.error.message },
        { status: 500, headers: NO_STORE },
      );
    }
    const existingUserIds = new Set(
      (existingShares.data ?? []).map((row) => (row as { user_id: string }).user_id),
    );
    addedUserIds = validUserIds.filter((userId) => !existingUserIds.has(userId));

    const rows = validUserIds.map((userId) => ({
      session_id: sessionId,
      user_id: userId,
      shared_by: tenant.userId,
    }));
    const { error } = await admin
      .from("chat_session_shares")
      .upsert(rows, { onConflict: "session_id,user_id" });
    if (error) {
      return NextResponse.json(
        { error: error.message },
        { status: 500, headers: NO_STORE },
      );
    }

    if (addedUserIds.length > 0) {
      const notificationRows = addedUserIds.map((userId) => ({
        tenant_id: tenant.tenantId,
        user_id: userId,
        kind: "chat_session_shared",
        payload: {
          sessionId,
          title: accessResult.access.title,
          agentId: accessResult.access.agentId,
          agentSlug: accessResult.access.agentSlug,
          ownerUserId: accessResult.access.ownerUserId,
          sharedBy: tenant.userId,
        },
      }));
      const { error: notifyError } = await createInboxNotifications(admin, notificationRows);
      if (notifyError) {
        return NextResponse.json(
          { error: notifyError.message },
          { status: 500, headers: NO_STORE },
        );
      }
    }
  }

  const shares = await loadShares(admin, sessionId);
  return NextResponse.json(
    { shares, addedUserIds },
    { headers: NO_STORE },
  );
}

async function loadShares(
  admin: ReturnType<typeof supabaseAdmin>,
  sessionId: string,
): Promise<SharePayload[]> {
  const { data, error } = await admin
    .from("chat_session_shares")
    .select("user_id, shared_by, shared_at")
    .eq("session_id", sessionId)
    .order("shared_at", { ascending: false });
  if (error || !data) return [];
  const rows = data as ShareRow[];
  return Promise.all(rows.map((row) => hydrateShare(admin, row)));
}

async function hydrateShare(
  admin: ReturnType<typeof supabaseAdmin>,
  row: ShareRow,
): Promise<SharePayload> {
  // Mirror the hydration shape used in
  // /api/admin/tenants/[tenantId]/members so the share dialog can render
  // the same avatar/name treatment.
  const { data, error } = await admin.auth.admin.getUserById(row.user_id);
  if (error || !data?.user) {
    return {
      userId: row.user_id,
      email: null,
      name: null,
      avatarUrl: null,
      sharedBy: row.shared_by,
      sharedAt: row.shared_at,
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
    avatarUrl: typeof meta.avatar_url === "string" ? meta.avatar_url : null,
    sharedBy: row.shared_by,
    sharedAt: row.shared_at,
  };
}
