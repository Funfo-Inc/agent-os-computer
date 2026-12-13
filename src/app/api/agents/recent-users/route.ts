import { NextResponse } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * How far back a chat session counts as "recent use". Seven days keeps the
 * org chart's adoption signal fresh (last week's activity) without a
 * timestamp cliff mid-demo.
 */
const WINDOW_DAYS = 7;

/**
 * Cap on scanned session rows. The aggregation is per-request and in-memory;
 * a workspace producing more than this many active sessions in a week gets a
 * (recency-biased, since we sort desc) sample rather than an unbounded scan.
 */
const MAX_ROWS = 5_000;

/**
 * GET /api/agents/recent-users
 *
 * Who actually used each agent recently: distinct member user ids per agent
 * slug, from `chat_sessions` activity in the last {@link WINDOW_DAYS} days.
 * Powers the adoption avatar stack on the org chart — the "shared" signal is
 * teammates gathered around the card, not a badge.
 *
 * Channel-mirror threads (`channel_platform` non-null) are excluded: those
 * are platform transcripts (Lark/Slack), not a workspace member choosing to
 * run the agent.
 *
 * Response: `{ windowDays, agents: { [slug]: { userIds: string[] } } }`,
 * `userIds` ordered most-recently-active first.
 */
export async function GET() {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }

  const since = new Date(Date.now() - WINDOW_DAYS * 86_400_000).toISOString();
  const admin = supabaseAdmin();
  const { data, error } = await admin
    .from("chat_sessions")
    .select("user_id, last_message_at, agents!inner ( slug )")
    .eq("tenant_id", tenant.tenantId)
    .is("channel_platform", null)
    .gte("last_message_at", since)
    .order("last_message_at", { ascending: false })
    .limit(MAX_ROWS);

  if (error) {
    return NextResponse.json(
      { error: error.message },
      { status: 500, headers: NO_STORE },
    );
  }

  const bySlug = new Map<string, Set<string>>();
  for (const row of data ?? []) {
    const agent = Array.isArray(row.agents) ? row.agents[0] : row.agents;
    const slug = agent?.slug;
    if (!slug || !row.user_id) continue;
    const users = bySlug.get(slug) ?? new Set<string>();
    users.add(row.user_id);
    bySlug.set(slug, users);
  }

  const agents: Record<string, { userIds: string[] }> = {};
  for (const [slug, users] of bySlug) {
    agents[slug] = { userIds: [...users] };
  }

  return NextResponse.json(
    { windowDays: WINDOW_DAYS, agents },
    { headers: NO_STORE },
  );
}
