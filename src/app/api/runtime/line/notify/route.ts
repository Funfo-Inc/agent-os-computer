import { NextResponse, type NextRequest } from "next/server";

import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";
import { resolveMemberLabels } from "@/lib/drive/member-labels";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 30;

const NO_STORE = { "Cache-Control": "no-store" } as const;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * POST /api/runtime/line/notify
 *
 * Runtime-only endpoint behind the `line_notify` agent tool. Unlike
 * /api/runtime/email/send this does NOT deliver anything — the LINE channel
 * access token lives on the runtime (per-agent secret), so the push happens
 * there. This route does the two things only the control plane can:
 *   1. resolve "notify <member email>" to that member's paired LINE userId
 *      for this (tenant, agent) connection, and
 *   2. write the audit row (runtime_line_notifies) attributing who was
 *      targeted by which agent.
 * Audit-on-resolve is deliberate: a failed push after a successful resolve
 * still leaves the attribution trail, and one round trip beats two.
 *
 * Auth: bearer + X-Mastra-Auth = the runtime gateway secret, same shape as
 * /api/runtime/email/send.
 *
 * Body: { tenantId, agentSlug, toEmail, textLength }
 * Response: { lineUserId, displayName }
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as {
    tenantId?: unknown;
    agentSlug?: unknown;
    toEmail?: unknown;
    textLength?: unknown;
  } | null;

  const tenantId = stringValue(body?.tenantId);
  const agentSlug = stringValue(body?.agentSlug);
  const toEmail = stringValue(body?.toEmail)?.toLowerCase() ?? null;
  const textLength =
    typeof body?.textLength === "number" && Number.isFinite(body.textLength)
      ? Math.max(0, Math.floor(body.textLength))
      : 0;

  if (!tenantId || !agentSlug) {
    return NextResponse.json(
      { error: "tenantId and agentSlug are required" },
      { status: 400, headers: NO_STORE },
    );
  }
  if (!toEmail || !EMAIL_RE.test(toEmail)) {
    return NextResponse.json(
      { error: "toEmail must be a valid email address" },
      { status: 400, headers: NO_STORE },
    );
  }
  if (!(await isRuntimeRequestAuthorized(request, tenantId))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }

  // Resolve the email tenant-scoped: list this workspace's members and match
  // on their auth emails. Bounded by team size (no global user scan), and it
  // doubles as the membership check — a non-member email can never resolve.
  const admin = supabaseAdmin();
  const { data: members, error: membersError } = await admin
    .from("tenant_members")
    .select("user_id")
    .eq("tenant_id", tenantId);
  if (membersError) {
    return NextResponse.json({ error: membersError.message }, { status: 500, headers: NO_STORE });
  }
  const memberIds = (members ?? []).map((row) => (row as { user_id: string }).user_id);
  const labels = await resolveMemberLabels(admin, memberIds);
  const recipientId =
    memberIds.find((id) => (labels[id]?.email ?? "").toLowerCase() === toEmail) ?? null;
  if (!recipientId) {
    return NextResponse.json(
      { error: `${toEmail} is not a member of this agent computer` },
      { status: 404, headers: NO_STORE },
    );
  }

  const { data: link, error: linkError } = await admin
    .from("line_user_links")
    .select("line_user_id, line_display_name")
    .eq("tenant_id", tenantId)
    .eq("agent_slug", agentSlug)
    .eq("user_id", recipientId)
    .maybeSingle();
  if (linkError) {
    return NextResponse.json({ error: linkError.message }, { status: 500, headers: NO_STORE });
  }
  if (!link) {
    return NextResponse.json(
      {
        error: `${toEmail} hasn't linked their LINE account for this agent yet — ask them to pair from the agent's Channels tab`,
      },
      { status: 404, headers: NO_STORE },
    );
  }

  // Audit row: agent-initiated pushes must stay attributable per tenant/agent.
  // Insert BEFORE returning the userId — if this fails, fail the tool call
  // rather than allowing unaudited sends.
  const { error: logError } = await admin.from("runtime_line_notifies").insert({
    tenant_id: tenantId,
    agent_slug: agentSlug,
    recipient_user_id: recipientId,
    recipient_line_user_id: link.line_user_id,
    text_length: textLength,
  });
  if (logError) {
    return NextResponse.json({ error: logError.message }, { status: 500, headers: NO_STORE });
  }

  return NextResponse.json(
    {
      lineUserId: link.line_user_id,
      displayName: labels[recipientId]?.name ?? link.line_display_name ?? toEmail,
    },
    { headers: NO_STORE },
  );
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}
