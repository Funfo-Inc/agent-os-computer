/**
 * "Share chat history": the owner of a shared agent may choose to read the
 * chats other people have with it (docs/agent-sharing.md).
 *
 * The rule, in one place so the server's access check, the owner's list and
 * the notice the other person sees can never disagree:
 *
 *   - the agent's switch is on (`agents.chat_history_shared_at` is set);
 *   - the chat is a person's own conversation with the agent — it has an
 *     owner, and it isn't a channel conversation (those follow the agent's
 *     run access already) nor a group / project discussion (those follow
 *     their audience);
 *   - the chat STARTED at or after the moment the switch went on. Never
 *     retroactive: earlier chats were written when nothing said the owner
 *     could read them;
 *   - the chat isn't the owner's own (that one is simply theirs).
 *
 * Only the agent's CURRENT owner reads under this rule — not editors, and
 * not an agent computer owner or admin, whose role opens no member content.
 *
 * Pure on purpose: the chat view imports it to decide whether to show the
 * notice, with the same inputs the server uses to decide access.
 */

export type HistorySharingAgent = {
  owner_user_id: string | null;
  chat_history_shared_at: string | null;
};

export type HistorySharingChat = {
  /** `chat_sessions.user_id`: who started the chat. Null = not a person's chat. */
  user_id: string | null;
  created_at: string | null;
  channel_platform?: string | null;
};

/**
 * Is this chat one the agent's owner can read under the switch? This is also
 * exactly when the person chatting must see the notice.
 */
export function chatCoveredByHistorySharing(
  agent: HistorySharingAgent,
  chat: HistorySharingChat,
): boolean {
  if (!agent.owner_user_id || !agent.chat_history_shared_at) return false;
  if (!chat.user_id || chat.channel_platform) return false;
  if (chat.user_id === agent.owner_user_id) return false;
  const sharedAt = Date.parse(agent.chat_history_shared_at);
  const createdAt = chat.created_at ? Date.parse(chat.created_at) : Number.NaN;
  // An unreadable timestamp on either side fails closed.
  if (!Number.isFinite(sharedAt) || !Number.isFinite(createdAt)) return false;
  return createdAt >= sharedAt;
}

/** May `userId` read this chat because they own the agent and its switch is on? */
export function mayReadSharedChatHistory(
  agent: HistorySharingAgent,
  chat: HistorySharingChat,
  userId: string,
): boolean {
  return agent.owner_user_id === userId && chatCoveredByHistorySharing(agent, chat);
}

/**
 * Would a chat started with the agent right now be covered? Drives the notice
 * on a not-yet-sent chat, where there is no `created_at` to test. The caller
 * says whether the person starting it is the agent's owner (the browser knows
 * that as the roster row's `is_owner`, not as a user id).
 */
export function newChatCoveredByHistorySharing(
  agent: HistorySharingAgent,
  startedByAgentOwner: boolean,
): boolean {
  return Boolean(agent.owner_user_id && agent.chat_history_shared_at && !startedByAgentOwner);
}
