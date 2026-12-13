/**
 * The sidebar's "there's a reply you haven't seen" dot for chat threads.
 *
 * Pure so both planes can share it: `GET /api/chat/sessions` decides
 * `has_unread` with {@link hasUnreadReply}, and the client folds that answer
 * into a row it may have already marked read locally with
 * {@link resolveSidebarUnread}. Keep this module free of server-only imports.
 *
 * Two stamps, both on the control plane (the transcript itself lives in the
 * agent computer's memory and is never scanned for this):
 *
 *   - `chat_sessions.last_reply_at` — when an agent run for the thread last
 *     reached a terminal status (kept by a trigger on `background_agent_runs`).
 *   - `chat_session_read_state.last_read_at` — when this user last viewed
 *     the thread. Per user, because a thread has several readers.
 */

/** Run statuses during which the sidebar shows the streaming dot instead. */
export const CHAT_ACTIVE_RUN_STATUSES = ["queued", "running", "waiting_approval"] as const;

export function isActiveChatRunStatus(status: string | null | undefined): boolean {
  return (
    typeof status === "string" &&
    (CHAT_ACTIVE_RUN_STATUSES as readonly string[]).includes(status)
  );
}

/**
 * The dot, not a count: a thread is unread when a run finished after the
 * caller last viewed it (or ever, if they never have), and nothing is running
 * now — while a run is active the row shows the streaming dot, and the reply
 * that ends it will flip this on if the viewer is gone by then.
 *
 * Channel-mirror threads (Slack / Lark / LINE) never flag: the conversation
 * is answered on the platform, and most people never open those rows here,
 * so a dot on them would accumulate and never clear (decided 2026-09-11).
 */
export function hasUnreadReply(input: {
  lastReplyAt: string | null | undefined;
  lastReadAt: string | null | undefined;
  activeRunStatus: string | null | undefined;
  channelPlatform: string | null | undefined;
}): boolean {
  if (input.channelPlatform) return false;
  if (!input.lastReplyAt) return false;
  if (isActiveChatRunStatus(input.activeRunStatus)) return false;
  if (!input.lastReadAt) return true;
  return input.lastReplyAt > input.lastReadAt;
}

/**
 * Fold the server's `has_unread` into a row the client may have marked read
 * since that answer was computed.
 *
 * The sidebar polls every ~10s, so a response that was already in flight when
 * the user opened the thread can land after the local mark-read and would
 * flip the dot back on for a poll cycle. `locallyReadAt` is the `last_read_at`
 * the mark-read call returned (server clock, so it compares cleanly against
 * `last_reply_at`): a server "unread" whose reply predates it is stale and
 * loses; a newer reply still wins.
 */
export function resolveSidebarUnread(input: {
  serverHasUnread: boolean;
  lastReplyAt: string | null | undefined;
  locallyReadAt: string | null | undefined;
}): boolean {
  if (!input.serverHasUnread) return false;
  if (!input.locallyReadAt) return true;
  if (!input.lastReplyAt) return false;
  return input.lastReplyAt > input.locallyReadAt;
}

/**
 * Unread threads per agent — the agent list's badge, from the same rule as
 * the thread rows ({@link hasUnreadReply}) so the two can never disagree: a
 * count on an agent is exactly the number of that agent's rows that would
 * carry the dot. Sessions without an agent (or a slug) count for nobody.
 */
export function unreadThreadsByAgent(
  sessions: ReadonlyArray<{
    id: string;
    agentSlug: string | null | undefined;
    lastReplyAt: string | null | undefined;
    channelPlatform: string | null | undefined;
  }>,
  lastReadBySession: ReadonlyMap<string, string>,
  activeRunStatusBySession: ReadonlyMap<string, string>,
): Record<string, string[]> {
  const out = new Map<string, string[]>();
  for (const session of sessions) {
    if (!session.agentSlug) continue;
    const unread = hasUnreadReply({
      lastReplyAt: session.lastReplyAt,
      lastReadAt: lastReadBySession.get(session.id) ?? null,
      activeRunStatus: activeRunStatusBySession.get(session.id) ?? null,
      channelPlatform: session.channelPlatform,
    });
    if (!unread) continue;
    const ids = out.get(session.agentSlug);
    if (ids) ids.push(session.id);
    else out.set(session.agentSlug, [session.id]);
  }
  return Object.fromEntries(out);
}
