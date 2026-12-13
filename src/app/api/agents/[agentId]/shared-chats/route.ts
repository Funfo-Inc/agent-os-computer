import { NextResponse, type NextRequest } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { listAgentChats, type AgentChatHistoryAgent } from "@/lib/chat/agent-chat-history";
import { supabaseAdmin } from "@/lib/supabase/server";
import { agentRefFilter } from "@/lib/agents/agent-ref";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The param lands in a PostgREST `or()`; nothing but a slug or an id goes in. */
const SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,127}$/i;

/** One page of the Run history's chat rows; older ones are reached by date through the agent. */
const CHAT_LIMIT = 100;

type Params = { params: Promise<{ agentId: string }> };

/**
 * GET → other people's chats with this agent that its owner may read under
 * "Share chat history" (docs/agent-sharing.md): chats started after the
 * owner switched it on. The agent page's Run history merges them into its
 * log; each transcript is then read through the normal messages route with
 * `history=1`, where `getSessionAccess` decides again.
 *
 * Everyone but the owner — an admin included — gets an empty list, and so
 * does the owner while the switch is off. Empty rather than 403 because the
 * Run history asks for every viewer and has nothing to say about a list that
 * was never theirs.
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
  if (!SLUG_RE.test(agentId)) {
    return NextResponse.json({ error: "agent not found" }, { status: 404, headers: NO_STORE });
  }
  const admin = supabaseAdmin();
  const filter = agentRefFilter(agentId);
  const { data: agent, error: agentError } = await admin
    .from("agents")
    .select("id, owner_user_id, run_visibility, chat_history_shared_at")
    .eq("tenant_id", tenant.tenantId)
    .or(filter)
    .maybeSingle<AgentChatHistoryAgent>();
  if (agentError) {
    return NextResponse.json({ error: agentError.message }, { status: 500, headers: NO_STORE });
  }
  if (!agent) {
    return NextResponse.json({ error: "agent not found" }, { status: 404, headers: NO_STORE });
  }

  try {
    const { chats, hasMore } = await listAgentChats(admin, {
      tenantId: tenant.tenantId,
      userId: tenant.userId,
      tenantRole: tenant.role,
      agent,
      kinds: ["member"],
      limit: CHAT_LIMIT,
    });
    return NextResponse.json(
      {
        chats: chats.map((chat) => ({
          id: chat.id,
          title: chat.title,
          userId: chat.userId,
          userName: chat.userName,
          createdAt: chat.createdAt,
          lastMessageAt: chat.lastMessageAt,
        })),
        hasMore,
      },
      { headers: NO_STORE },
    );
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500, headers: NO_STORE },
    );
  }
}
