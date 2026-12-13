import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { canRunAgent, type TenantRole } from "@/lib/agents/run-access";
import { agentSafeDisplayName } from "@/lib/api/user-display-name";
import { chatCoveredByHistorySharing } from "@/lib/chat/history-sharing";
import type { Database } from "@/lib/supabase/types";

/**
 * The chats with ONE agent that a person may read, newest first.
 *
 * Two readers share this: the agent page's Run history (the owner's list of
 * other people's chats under "Share chat history") and the runtime's
 * `agent_chat_list` tool ("summarize the chats with this agent on <date>").
 * One function so the list an agent gets on your behalf can't drift from the
 * list you see in the browser — the same reason `/api/runtime/thread-access`
 * is `getSessionAccess` and not a copy of it.
 *
 * Three kinds, each with the audience its transcript already has
 * (`getSessionAccess` decides again when one is opened — this only lists):
 *
 *   - `own`     — the caller's own chats with the agent;
 *   - `member`  — other people's chats, for the agent's owner only, and only
 *                 those the agent's "Share chat history" switch covers
 *                 (history-sharing.ts: started after it went on);
 *   - `channel` — the agent's channel conversations (Lark, LINE, Slack, …),
 *                 for anyone who may run the agent.
 *
 * Never listed: group / project / ticket discussions (ownerless threads that
 * follow their own audience and already have their own lists).
 */

export type AgentChatKind = "own" | "member" | "channel";

export type AgentChatEntry = {
  /** `chat_sessions.id`, which is also the memory thread id. */
  id: string;
  kind: AgentChatKind;
  title: string | null;
  /** Who started it. Null for a channel conversation. */
  userId: string | null;
  /** A name without an address (`agentSafeDisplayName`). Null for a channel conversation. */
  userName: string | null;
  channelPlatform: string | null;
  createdAt: string | null;
  lastMessageAt: string | null;
};

export type AgentChatHistoryAgent = {
  id: string;
  owner_user_id: string | null;
  run_visibility: string | null;
  chat_history_shared_at: string | null;
};

type ChatRow = {
  id: string;
  title: string | null;
  user_id: string | null;
  channel_platform: string | null;
  created_at: string | null;
  last_message_at: string | null;
};

const ROW_SELECT = "id, title, user_id, channel_platform, created_at, last_message_at";

export const AGENT_CHAT_LIST_MAX = 200;

/** An ISO instant PostgREST can take inside an `or()` (no `+`, no spaces), or null. */
export function parseInstant(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const ms = Date.parse(value.trim());
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

export async function listAgentChats(
  admin: SupabaseClient<Database>,
  input: {
    tenantId: string;
    userId: string;
    tenantRole?: TenantRole | null;
    agent: AgentChatHistoryAgent;
    kinds: readonly AgentChatKind[];
    /**
     * Only chats active in this window: started at or before `to`, with a
     * message at or after `from`. A chat that began on Monday and continued
     * on Tuesday belongs to both days.
     */
    from?: string | null;
    to?: string | null;
    limit: number;
  },
): Promise<{ chats: AgentChatEntry[]; hasMore: boolean }> {
  const { agent } = input;
  const limit = Math.max(1, Math.min(AGENT_CHAT_LIST_MAX, Math.floor(input.limit)));
  const wants = new Set(input.kinds);
  const isOwner = Boolean(agent.owner_user_id) && agent.owner_user_id === input.userId;

  const windowed = <Q extends { lte: (c: string, v: string) => Q; or: (f: string) => Q }>(query: Q): Q => {
    let next = query;
    if (input.to) next = next.lte("created_at", input.to);
    if (input.from) {
      next = next.or(
        `last_message_at.gte.${input.from},and(last_message_at.is.null,created_at.gte.${input.from})`,
      );
    }
    return next;
  };
  const base = () =>
    admin
      .from("chat_sessions")
      .select(ROW_SELECT)
      .eq("tenant_id", input.tenantId)
      .eq("agent_id", agent.id);
  // One over the limit per kind tells us whether anything was cut off.
  const page = <Q extends { order: (c: string, o: { ascending: boolean; nullsFirst?: boolean }) => Q; limit: (n: number) => Q }>(query: Q): Q =>
    query
      .order("last_message_at", { ascending: false, nullsFirst: false })
      .order("created_at", { ascending: false })
      .limit(limit + 1);

  const queries: Array<PromiseLike<{ data: unknown; error: { message: string } | null }>> = [];
  const kindsQueried: AgentChatKind[] = [];

  if (wants.has("own")) {
    kindsQueried.push("own");
    queries.push(page(windowed(base().eq("user_id", input.userId).is("channel_platform", null))));
  }
  // The database narrows to "after the switch went on"; `chatCoveredByHistorySharing`
  // below is still the rule, applied row by row.
  if (wants.has("member") && isOwner && agent.chat_history_shared_at) {
    kindsQueried.push("member");
    queries.push(
      page(
        windowed(
          base()
            .not("user_id", "is", null)
            .neq("user_id", input.userId)
            .is("channel_platform", null)
            .gte("created_at", agent.chat_history_shared_at),
        ),
      ),
    );
  }
  if (wants.has("channel")) {
    const mayRun = await canRunAgent({
      agentId: agent.id,
      runVisibility: agent.run_visibility,
      ownerUserId: agent.owner_user_id,
      userId: input.userId,
      tenantId: input.tenantId,
      callerRole: input.tenantRole ?? undefined,
    });
    if (mayRun) {
      kindsQueried.push("channel");
      queries.push(page(windowed(base().not("channel_platform", "is", null))));
    }
  }

  const results = await Promise.all(queries);
  const entries: AgentChatEntry[] = [];
  let hasMore = false;
  results.forEach((result, index) => {
    if (result.error) throw new Error(result.error.message);
    const kind = kindsQueried[index];
    const rows = (result.data ?? []) as ChatRow[];
    if (rows.length > limit) hasMore = true;
    for (const row of rows.slice(0, limit)) {
      if (kind === "member" && !chatCoveredByHistorySharing(agent, row)) continue;
      entries.push({
        id: row.id,
        kind,
        title: row.title,
        userId: kind === "channel" ? null : row.user_id,
        userName: null,
        channelPlatform: row.channel_platform,
        createdAt: row.created_at,
        lastMessageAt: row.last_message_at,
      });
    }
  });

  entries.sort((a, b) =>
    (b.lastMessageAt ?? b.createdAt ?? "").localeCompare(a.lastMessageAt ?? a.createdAt ?? ""),
  );
  if (entries.length > limit) hasMore = true;
  const chats = entries.slice(0, limit);

  const names = new Map<string, string | null>();
  const userIds = [...new Set(chats.flatMap((chat) => (chat.userId ? [chat.userId] : [])))];
  await Promise.all(
    userIds.map(async (userId) => {
      names.set(userId, await agentSafeDisplayName(userId));
    }),
  );
  for (const chat of chats) {
    if (chat.userId) chat.userName = names.get(chat.userId) ?? null;
  }
  return { chats, hasMore };
}
