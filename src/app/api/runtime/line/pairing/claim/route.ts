import { NextResponse, type NextRequest } from "next/server";

import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";
import { resolveMemberLabels } from "@/lib/drive/member-labels";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 15;

const NO_STORE = { "Cache-Control": "no-store" } as const;

const CODE_RE = /^\d{6}$/;

/**
 * POST /api/runtime/line/pairing/claim
 *
 * Runtime → control plane. The LINE channel's pairing gate calls this when an
 * unlinked LINE user DMs a 6-digit code to an agent's bot. A valid, unexpired,
 * unclaimed code (minted by a signed-in member for themselves via
 * /api/agents/[agentId]/channels/line/pairing) links that member to the LINE
 * userId for this (tenant, agent) connection.
 *
 * Auth: bearer + X-Mastra-Auth = the runtime gateway secret, same shape as
 * /api/runtime/email/send.
 *
 * Body: { tenantId, agentSlug, code, lineUserId, displayName? }
 *   displayName — the LINE profile name, stored on the link for the UI.
 *
 * Response: { ok: true, displayName } — displayName is the linked MEMBER's
 * label, echoed back so the bot can confirm who the LINE account now speaks
 * for. Invalid/expired/foreign codes → 404 { ok: false, error: "invalid_code" }
 * (deliberately uniform: don't leak whether a code exists for another agent).
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as {
    tenantId?: unknown;
    agentSlug?: unknown;
    code?: unknown;
    lineUserId?: unknown;
    displayName?: unknown;
  } | null;

  const tenantId = stringValue(body?.tenantId);
  const agentSlug = stringValue(body?.agentSlug);
  const code = stringValue(body?.code);
  const lineUserId = stringValue(body?.lineUserId);
  const lineDisplayName = stringValue(body?.displayName);

  if (!tenantId || !agentSlug || !lineUserId || !code || !CODE_RE.test(code)) {
    return NextResponse.json(
      { ok: false, error: "tenantId, agentSlug, lineUserId and a 6-digit code are required" },
      { status: 400, headers: NO_STORE },
    );
  }
  if (!(await isRuntimeRequestAuthorized(request, tenantId))) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }

  const admin = supabaseAdmin();
  const { data: pending, error: codeError } = await admin
    .from("line_pairing_codes")
    .select("id, user_id")
    .eq("tenant_id", tenantId)
    .eq("agent_slug", agentSlug)
    .eq("code", code)
    .is("claimed_at", null)
    .gt("expires_at", new Date().toISOString())
    .maybeSingle();
  if (codeError) {
    return NextResponse.json({ ok: false, error: codeError.message }, { status: 500, headers: NO_STORE });
  }
  if (!pending) {
    return NextResponse.json({ ok: false, error: "invalid_code" }, { status: 404, headers: NO_STORE });
  }

  // A LINE account or a member can each hold at most one link per (tenant,
  // agent). Re-pairing takes over: clear any row that would collide on either
  // unique index (same member re-pairing a new LINE account, or the same LINE
  // account moving to a different member), then insert fresh. Two eq-deletes
  // rather than one .or() — the PostgREST or-string would embed raw input.
  const base = () =>
    admin.from("line_user_links").delete().eq("tenant_id", tenantId).eq("agent_slug", agentSlug);
  const clearByLine = await base().eq("line_user_id", lineUserId);
  const clearByUser = clearByLine.error ? clearByLine : await base().eq("user_id", pending.user_id);
  if (clearByLine.error || clearByUser.error) {
    const message = (clearByLine.error ?? clearByUser.error)?.message ?? "delete failed";
    return NextResponse.json({ ok: false, error: message }, { status: 500, headers: NO_STORE });
  }
  const { error: linkError } = await admin.from("line_user_links").insert({
    tenant_id: tenantId,
    agent_slug: agentSlug,
    user_id: pending.user_id,
    line_user_id: lineUserId,
    line_display_name: lineDisplayName,
  });
  if (linkError) {
    return NextResponse.json({ ok: false, error: linkError.message }, { status: 500, headers: NO_STORE });
  }

  // Stamp the code claimed. Best-effort: the link row above is the source of
  // truth; a failure here only leaves a spent code that expires on its own.
  const { error: claimError } = await admin
    .from("line_pairing_codes")
    .update({ claimed_at: new Date().toISOString(), claimed_line_user_id: lineUserId })
    .eq("id", pending.id);
  if (claimError) {
    console.error(
      `[/api/runtime/line/pairing/claim] tenant=${tenantId} agent=${agentSlug} link created but code stamp failed: ${claimError.message}`,
    );
  }

  const labels = await resolveMemberLabels(admin, [pending.user_id]);
  const label = labels[pending.user_id];
  return NextResponse.json(
    { ok: true, displayName: label?.name ?? label?.email ?? null },
    { headers: NO_STORE },
  );
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}
