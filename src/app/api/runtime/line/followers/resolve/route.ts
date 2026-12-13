import { NextResponse, type NextRequest } from "next/server";

import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 30;

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * Hard ceiling on recipients per send. LINE's multicast endpoint takes 500 ids
 * per call, and one tool call resolving to more than that is far more likely
 * to be a mistake than an intent — the tool reports the shortfall rather than
 * quietly sending to a subset.
 */
const MAX_RECIPIENTS = 500;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * POST /api/runtime/line/followers/resolve
 *
 * Send side of the follower roster, behind the `line_push` agent tool. Does
 * the two things only the control plane can — exactly like
 * /api/runtime/line/notify, whose reasoning applies here verbatim:
 *   1. turn opaque follower refs (or "everyone") into the LINE userIds the
 *      runtime will push to, and
 *   2. write the audit rows attributing who was targeted by which agent.
 * The push itself happens on the runtime, which holds the channel token.
 *
 * Audit-on-resolve, again deliberately: a delivery that fails after a
 * successful resolve still leaves the attribution trail. Rows carry the
 * workspace member id when the follower also paired one, and null when the
 * recipient is a follower with no workspace account.
 *
 * Auth: bearer + X-Mastra-Auth = the runtime gateway secret.
 *
 * Body: { tenantId, agentSlug, refs?: string[], all?: boolean, textLength? }
 * Response: { recipients: [{ ref, lineUserId, name }], skipped: [{ ref, reason }], truncated }
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as {
    tenantId?: unknown;
    agentSlug?: unknown;
    refs?: unknown;
    all?: unknown;
    textLength?: unknown;
  } | null;

  const tenantId = stringValue(body?.tenantId);
  const agentSlug = stringValue(body?.agentSlug);
  const all = body?.all === true;
  const refs = Array.isArray(body?.refs)
    ? [...new Set(body.refs.filter((ref): ref is string => typeof ref === "string"))]
    : [];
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
  if (!all && refs.length === 0) {
    return NextResponse.json(
      { error: "pass refs (from line_followers) or all: true" },
      { status: 400, headers: NO_STORE },
    );
  }
  if (!(await isRuntimeRequestAuthorized(request, tenantId))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }

  const admin = supabaseAdmin();
  let query = admin
    .from("line_followers")
    .select("id, line_user_id, display_name, status")
    .eq("tenant_id", tenantId)
    .eq("agent_slug", agentSlug);
  if (all) {
    query = query
      .eq("status", "active")
      .order("last_seen_at", { ascending: false, nullsFirst: false })
      .limit(MAX_RECIPIENTS + 1);
  } else {
    // Malformed refs would make Postgres reject the whole `in` on a uuid
    // column; drop them here and report them as skipped alongside real misses.
    query = query.in("id", refs.filter(isUuid));
  }

  const { data, error } = await query;
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
  }

  const rows = data ?? [];
  const skipped: Array<{ ref: string; reason: string }> = [];
  let eligible = rows.filter((row) => {
    if (row.status === "active") return true;
    skipped.push({ ref: row.id, reason: "removed or blocked this Official Account" });
    return false;
  });

  if (!all) {
    const found = new Set(rows.map((row) => row.id as string));
    for (const ref of refs) {
      if (!found.has(ref)) {
        skipped.push({ ref, reason: "not a follower of this agent's Official Account" });
      }
    }
  }

  const truncated = eligible.length > MAX_RECIPIENTS;
  if (truncated) eligible = eligible.slice(0, MAX_RECIPIENTS);

  if (eligible.length > 0) {
    // Attribute to the workspace member behind a follower where one exists, so
    // member-directed pushes read the same in the audit log whichever tool
    // sent them.
    const { data: links, error: linksError } = await admin
      .from("line_user_links")
      .select("line_user_id, user_id")
      .eq("tenant_id", tenantId)
      .eq("agent_slug", agentSlug)
      .in(
        "line_user_id",
        eligible.map((row) => row.line_user_id),
      );
    if (linksError) {
      return NextResponse.json({ error: linksError.message }, { status: 500, headers: NO_STORE });
    }
    const memberByLineId = new Map<string, string>(
      (links ?? []).map((link) => [link.line_user_id as string, link.user_id as string]),
    );

    // Insert BEFORE returning the userIds — if auditing fails, fail the tool
    // call rather than allowing unaudited sends.
    const { error: logError } = await admin.from("runtime_line_notifies").insert(
      eligible.map((row) => ({
        tenant_id: tenantId,
        agent_slug: agentSlug,
        recipient_user_id: memberByLineId.get(row.line_user_id) ?? null,
        recipient_line_user_id: row.line_user_id,
        text_length: textLength,
      })),
    );
    if (logError) {
      return NextResponse.json({ error: logError.message }, { status: 500, headers: NO_STORE });
    }
  }

  return NextResponse.json(
    {
      recipients: eligible.map((row) => ({
        ref: row.id,
        lineUserId: row.line_user_id,
        name: row.display_name ?? null,
      })),
      skipped,
      truncated,
      maxRecipients: MAX_RECIPIENTS,
    },
    { headers: NO_STORE },
  );
}

function isUuid(value: string): boolean {
  return UUID_RE.test(value);
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}
