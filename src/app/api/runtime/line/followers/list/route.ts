import { NextResponse, type NextRequest } from "next/server";

import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";
import { resolveMemberLabels } from "@/lib/drive/member-labels";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 30;

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * Roster page size. Matches the recipient cap in the resolve route (and LINE's
 * own 500-id multicast limit) so an agent can never see more followers than it
 * could address in one send.
 */
const MAX_ROSTER = 500;

/**
 * POST /api/runtime/line/followers/list
 *
 * Read side of the follower roster, behind the `line_followers` agent tool:
 * "who can this agent's Official Account reach?".
 *
 * Returns an opaque `ref` (the `line_followers` row id) per follower rather
 * than the raw LINE userId — same reasoning as `line_notify`, which resolves
 * recipients control-plane side and never hands a `U…` id to the model. The
 * ref is what `…/resolve` takes back.
 *
 * Followers who ALSO paired as workspace members are flagged with their email,
 * so an agent can tell the two audiences apart (and prefer `line_notify`,
 * which addresses members by email, where that is the clearer call).
 *
 * Auth: bearer + X-Mastra-Auth = the runtime gateway secret.
 *
 * Body: { tenantId, agentSlug, includeBlocked? }
 * Response: { followers: [...], total, truncated }
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as {
    tenantId?: unknown;
    agentSlug?: unknown;
    includeBlocked?: unknown;
  } | null;

  const tenantId = stringValue(body?.tenantId);
  const agentSlug = stringValue(body?.agentSlug);
  const includeBlocked = body?.includeBlocked === true;

  if (!tenantId || !agentSlug) {
    return NextResponse.json(
      { error: "tenantId and agentSlug are required" },
      { status: 400, headers: NO_STORE },
    );
  }
  if (!(await isRuntimeRequestAuthorized(request, tenantId))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }

  const admin = supabaseAdmin();
  let query = admin
    .from("line_followers")
    .select("id, line_user_id, display_name, status, followed_at, last_seen_at", {
      count: "exact",
    })
    .eq("tenant_id", tenantId)
    .eq("agent_slug", agentSlug);
  if (!includeBlocked) query = query.eq("status", "active");

  const { data, error, count } = await query
    // Most recently active first: the people an agent is most likely to mean.
    .order("last_seen_at", { ascending: false, nullsFirst: false })
    .order("followed_at", { ascending: false })
    .limit(MAX_ROSTER);
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
  }

  const rows = data ?? [];
  const { data: links, error: linksError } = await admin
    .from("line_user_links")
    .select("line_user_id, user_id")
    .eq("tenant_id", tenantId)
    .eq("agent_slug", agentSlug)
    .in(
      "line_user_id",
      rows.map((row) => row.line_user_id),
    );
  if (linksError) {
    return NextResponse.json({ error: linksError.message }, { status: 500, headers: NO_STORE });
  }

  const memberByLineId = new Map<string, string>(
    (links ?? []).map((link) => [link.line_user_id as string, link.user_id as string]),
  );
  const labels = await resolveMemberLabels(admin, [...new Set(memberByLineId.values())]);

  const followers = rows.map((row) => {
    const memberId = memberByLineId.get(row.line_user_id) ?? null;
    const label = memberId ? labels[memberId] : null;
    return {
      ref: row.id,
      name: row.display_name ?? null,
      status: row.status,
      member: label?.email ?? null,
      followedAt: row.followed_at,
      lastSeenAt: row.last_seen_at,
    };
  });

  const total = typeof count === "number" ? count : followers.length;
  return NextResponse.json(
    { followers, total, truncated: total > followers.length },
    { headers: NO_STORE },
  );
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}
