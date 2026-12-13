import { NextResponse, type NextRequest } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { canRunAgent } from "@/lib/agents/run-access";
import { supabaseAdmin } from "@/lib/supabase/server";
import { agentRefFilter } from "@/lib/agents/agent-ref";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Params = { params: Promise<{ agentId: string }> };

type ChannelThreadRow = {
  id: string;
  title: string | null;
  channel_platform: string | null;
  channel_resource_id: string | null;
  last_message_at: string | null;
  created_at: string | null;
};

type ChannelThreadView = {
  id: string;
  title: string | null;
  platform: string;
  /**
   * Who the agent is talking to: the platform resource id, e.g.
   * `lark:ou_<openId>`. The only stable sender identity we have for an
   * ownerless channel thread — surfaced so the Logs UI can show "with whom".
   */
  resourceId: string | null;
  lastMessageAt: string | null;
  createdAt: string | null;
};

/**
 * Resolve the agent's DB id from the `:agentId` route param, which the
 * agent-detail UI passes as the agent slug. We accept a raw UUID too (so a DB
 * id works directly), but only widen the filter to the id column when the
 * value parses as one — `id.eq.<non-uuid>` errors in PostgREST.
 */
type ResolvedAgent = {
  id: string;
  run_visibility: string | null;
  owner_user_id: string | null;
};

async function resolveAgentId(
  tenantId: string,
  value: string,
): Promise<ResolvedAgent | null> {
  const admin = supabaseAdmin();
  const filter = agentRefFilter(value);
  const { data } = await admin
    .from("agents")
    .select("id, run_visibility, owner_user_id")
    .eq("tenant_id", tenantId)
    .or(filter)
    .maybeSingle<ResolvedAgent>();
  return data ?? null;
}

/**
 * GET → the channel-mirror conversations (Lark etc.) threaded through this
 * agent. These are the platform transcripts that used to clutter the main chat
 * sidebar; they live on the agent's Logs tab now. The transcript itself is
 * fetched per-thread through the normal messages route by thread id.
 */
export async function GET(_req: NextRequest, { params }: Params): Promise<Response> {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }

  const { agentId } = await params;
  const resolved = await resolveAgentId(tenant.tenantId, agentId);
  if (!resolved) {
    return NextResponse.json(
      { error: "agent not found" },
      { status: 404, headers: NO_STORE },
    );
  }

  // Run access gates the transcripts, not just chatting. Agent CONFIG is
  // workspace-readable on purpose (the clone gallery browses it), but these
  // are conversations: a private agent's LINE/Lark DMs listed here were
  // openable by any member from the Run history tab. Same rule as running the
  // agent — owner, an `agent_members` grantee, `public`, or the admins tier.
  const mayRead = await canRunAgent({
    agentId: resolved.id,
    runVisibility: resolved.run_visibility,
    ownerUserId: resolved.owner_user_id,
    userId: tenant.userId,
    tenantId: tenant.tenantId,
    callerRole: tenant.role,
  });
  if (!mayRead) {
    return NextResponse.json(
      { error: "you don't have access to this agent" },
      { status: 403, headers: NO_STORE },
    );
  }
  const resolvedAgentId = resolved.id;

  const { data, error } = await supabaseAdmin()
    .from("chat_sessions")
    .select("id, title, channel_platform, channel_resource_id, last_message_at, created_at")
    .eq("tenant_id", tenant.tenantId)
    .eq("agent_id", resolvedAgentId)
    .not("channel_platform", "is", null)
    .order("last_message_at", { ascending: false, nullsFirst: false })
    .order("created_at", { ascending: false })
    .limit(200);

  if (error) {
    return NextResponse.json(
      { error: error.message },
      { status: 500, headers: NO_STORE },
    );
  }

  const threads: ChannelThreadView[] = ((data ?? []) as ChannelThreadRow[])
    .filter((row) => Boolean(row.channel_platform))
    .map((row) => ({
      id: row.id,
      title: row.title,
      platform: row.channel_platform as string,
      resourceId: row.channel_resource_id,
      lastMessageAt: row.last_message_at,
      createdAt: row.created_at,
    }));

  return NextResponse.json({ threads }, { headers: NO_STORE });
}
