import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/types";

const PAGE_SIZE = 200;

/** Mark the caller's owned/shared threads, including ones not loaded in the UI. */
export async function markAgentThreadsRead(
  admin: SupabaseClient<Database>,
  input: { tenantId: string; userId: string; agentSlug: string },
) {
  // One cutoff for every page: replies arriving during this request stay unread.
  const lastReadAt = new Date().toISOString();
  const sessionIds: string[] = [];
  let after: string | null = null;

  for (;;) {
    let query = admin
      .from("chat_sessions")
      .select("id, user_id, agents!inner(slug)")
      .eq("tenant_id", input.tenantId)
      .eq("agents.slug", input.agentSlug)
      .is("channel_platform", null)
      .lte("last_reply_at", lastReadAt)
      .order("id", { ascending: true })
      .limit(PAGE_SIZE);
    if (after) query = query.gt("id", after);
    const { data: sessions, error } = await query;
    if (error) throw new Error(error.message);
    if (!sessions?.length) break;

    // Resolve shares per page so neither a long history nor a long share list
    // is silently truncated by the database's response limit.
    const otherIds = sessions
      .filter((session) => session.user_id && session.user_id !== input.userId)
      .map((session) => session.id);
    const sharedIds = new Set<string>();
    if (otherIds.length) {
      const shares = await admin
        .from("chat_session_shares")
        .select("session_id")
        .eq("user_id", input.userId)
        .in("session_id", otherIds);
      if (shares.error) throw new Error(shares.error.message);
      for (const share of shares.data ?? []) sharedIds.add(share.session_id);
    }
    const readableIds = sessions
      .filter((session) => session.user_id === input.userId || sharedIds.has(session.id))
      .map((session) => session.id);
    if (readableIds.length) {
      const result = await admin.from("chat_session_read_state").upsert(
        readableIds.map((sessionId) => ({
          session_id: sessionId,
          tenant_id: input.tenantId,
          user_id: input.userId,
          last_read_at: lastReadAt,
        })),
        { onConflict: "session_id,user_id" },
      );
      if (result.error) throw new Error(result.error.message);
      sessionIds.push(...readableIds);
    }
    if (sessions.length < PAGE_SIZE) break;
    after = sessions[sessions.length - 1].id;
  }

  return { session_ids: sessionIds, last_read_at: lastReadAt };
}
