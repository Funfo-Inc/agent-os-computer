import { NextResponse } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { getSessionAccess } from "@/lib/chat/session-access";
import { tenantRuntimeFetch } from "@/lib/runtime/client";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TITLE_MAX_LENGTH = 200;

// Update mutable chat session fields. Two mutually-optional knobs:
//   - `pinned` (boolean) — toggles `pinned_at`. Pin status drives the
//     sidebar's "pinned to the top" ordering; we keep the timestamp so we
//     can sort pinned rows by most-recently-pinned.
//   - `title` (string) — user-renamed thread title. Defaults to the
//     first-message slice on creation (see api/chat/route.ts) but the
//     sidebar's thread menu can override it. We trim + cap so a runaway
//     paste can't push a 10KB string into `chat_sessions.title`.
// Both fields live on the control plane (not the runtime); the sidebar
// reads them back via GET /api/chat/sessions.
export async function PATCH(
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

  let body: { pinned?: unknown; title?: unknown };
  try {
    body = (await request.json()) as { pinned?: unknown; title?: unknown };
  } catch {
    return NextResponse.json(
      { error: "invalid JSON body" },
      { status: 400, headers: NO_STORE },
    );
  }

  const updates: { pinned_at?: string | null; title?: string } = {};
  if (body.pinned !== undefined) {
    if (typeof body.pinned !== "boolean") {
      return NextResponse.json(
        { error: "pinned must be boolean" },
        { status: 400, headers: NO_STORE },
      );
    }
    updates.pinned_at = body.pinned ? new Date().toISOString() : null;
  }
  if (body.title !== undefined) {
    if (typeof body.title !== "string") {
      return NextResponse.json(
        { error: "title must be string" },
        { status: 400, headers: NO_STORE },
      );
    }
    const trimmed = body.title.trim();
    if (!trimmed) {
      return NextResponse.json(
        { error: "title must not be empty" },
        { status: 400, headers: NO_STORE },
      );
    }
    updates.title = trimmed.slice(0, TITLE_MAX_LENGTH);
  }
  if (Object.keys(updates).length === 0) {
    return NextResponse.json(
      { error: "no fields to update" },
      { status: 400, headers: NO_STORE },
    );
  }

  const admin = supabaseAdmin();
  // Pin / rename / delete are all owner-only operations. Even when a
  // session has been shared with the caller, viewers cannot mutate
  // these fields. Surface a 404 for non-owners (matching the existing
  // "you don't have a row to update" semantics).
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
      { error: "only the thread owner can modify this session" },
      { status: 403, headers: NO_STORE },
    );
  }
  const update = await admin
    .from("chat_sessions")
    .update(updates)
    .eq("id", sessionId)
    .eq("tenant_id", tenant.tenantId)
    .eq("user_id", tenant.userId)
    .select("id, pinned_at, title")
    .maybeSingle();
  if (update.error) {
    return NextResponse.json(
      { error: update.error.message },
      { status: 500, headers: NO_STORE },
    );
  }
  if (!update.data) {
    return NextResponse.json(
      { error: "session not found" },
      { status: 404, headers: NO_STORE },
    );
  }
  return NextResponse.json(
    {
      ok: true,
      pinned_at: update.data.pinned_at,
      title: update.data.title,
    },
    { headers: NO_STORE },
  );
}

export async function DELETE(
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

  // Owner-only delete. Viewers see a 403 instead of being silently
  // routed through cleanup that would orphan the owner's session row.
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
      { error: "only the thread owner can delete this session" },
      { status: 403, headers: NO_STORE },
    );
  }
  // Purge the Mastra memory thread (and its messages) from the runtime's
  // shared LibSQL store via the batch endpoint. We deliberately avoid Mastra's
  // built-in `DELETE /api/memory/threads/:id`: it resolves Memory through the
  // editor-hydrated agent and 400s with "Memory is not initialized" even when
  // the storage is healthy (the same Mastra quirk the runtime's write-handler
  // overrides exist to dodge). The batch route writes straight to the store,
  // so it is unaffected, and it is best-effort — a no-op for a thread that was
  // never persisted (session created but never sent into), so a 2xx means the
  // thread is gone either way. Ownership is already enforced above
  // (owner-only). We only abort — leaving the Supabase row intact — if the
  // purge request itself failed, so the index never points at a thread we
  // couldn't clean up.
  const { response: upstream } = await tenantRuntimeFetch(
    tenant.tenantId,
    "/admin/memory/threads/delete",
    { method: "POST", body: JSON.stringify({ threadIds: [sessionId] }) },
  );
  if (!upstream.ok) {
    const text = await upstream.text().catch(() => "");
    return NextResponse.json(
      {
        error: `runtime returned ${upstream.status}`,
        body: text.slice(0, 500),
      },
      { status: 502, headers: NO_STORE },
    );
  }

  // Expire still-pending approvals before dropping the session row.
  // The FK is `ON DELETE SET NULL`, so if we let the cascade fire while
  // those rows are still `status='pending'` they'd remain orphaned in the
  // inbox with `session_id=NULL`, and the approvals route would then try
  // to "infer" a sessionId — landing the user on a completely unrelated
  // thread when they hit "Open chat".
  //
  // Marking them expired here keeps the audit trail intact (the row stays,
  // with status/decided_at set) while removing the stale card from the
  // "Needs your OK" inbox. The runtime side of the tool call is already
  // dead — we just deleted the memory thread above — so there's nothing
  // to resume.
  const expireApprovals = await admin
    .from("pending_approvals")
    .update({
      status: "expired",
      decided_at: new Date().toISOString(),
      decider: null,
    })
    .eq("tenant_id", tenant.tenantId)
    .eq("session_id", sessionId)
    .eq("status", "pending");
  if (expireApprovals.error) {
    return NextResponse.json(
      { error: expireApprovals.error.message },
      { status: 500, headers: NO_STORE },
    );
  }

  const drop = await admin
    .from("chat_sessions")
    .delete()
    .eq("id", sessionId)
    .eq("tenant_id", tenant.tenantId);
  if (drop.error) {
    return NextResponse.json(
      { error: drop.error.message },
      { status: 500, headers: NO_STORE },
    );
  }

  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}

