/**
 * Forking a chat: a new chat that starts as a copy of this one, up to the
 * reply the person picked (docs/chat-fork.md). Shared by the button under a
 * reply and the route it calls.
 */

/** The first agent computer version that can copy a conversation. */
export const CHAT_FORK_MIN_RUNTIME_VERSION = "0.306.0";

/** Longest title a fork is given, the same cap a rename has. */
export const CHAT_FORK_TITLE_MAX_LENGTH = 200;

/**
 * Why a fork was turned down, for the cases the button words differently.
 * Anything else is shown as the error text the route returned.
 */
export type ChatForkErrorCode =
  /** The agent computer is older than `CHAT_FORK_MIN_RUNTIME_VERSION`. */
  | "unsupported"
  /** The reply is on screen but its turn is not in the stored chat yet. */
  | "reply_not_saved";

/**
 * Rows this browser made itself and the stored chat does not hold yet: the
 * message just sent, and the reply as it streams in (`m_<time>_u`,
 * `m_<time>_a_text_2`, `agent_reconnect_<run>…`, `reconnect_pending_<chat>`,
 * `start_<chat>`). They are swapped for the stored rows when the transcript
 * reloads, a moment after the reply ends.
 */
const LOCAL_ROW_ID = /^(?:m_\d+_[ua](?:_|$)|agent_reconnect_|reconnect_pending_|start_)/;

/** Where the transcript route splits one stored reply into rows: `<id>:text:<n>`. */
const STORED_TEXT_ROW_SUFFIX = /:text:\d+$/;

/**
 * The stored message a reply on screen belongs to, or null while that reply
 * exists only in this browser. A fork copies the chat through the end of this
 * message's turn.
 */
export function forkAnchorMessageId(rowId: string | null | undefined): string | null {
  const id = (rowId ?? "").trim();
  if (!id || LOCAL_ROW_ID.test(id)) return null;
  return id.replace(STORED_TEXT_ROW_SUFFIX, "") || null;
}

/**
 * The title a fork is saved with: what the button sent, in the person's
 * language, or the source chat's own title when it sent none.
 */
export function forkTitle(requested: unknown, sourceTitle: string | null): string {
  const asked = typeof requested === "string" ? requested.trim() : "";
  const title = asked || sourceTitle?.trim() || "New chat";
  return title.slice(0, CHAT_FORK_TITLE_MAX_LENGTH);
}

/**
 * The title the button asks for: the source chat's title marked as a fork,
 * in the person's language (`format` is the translated "Fork: {title}"). A
 * fork of a fork keeps the one mark it already has.
 */
export function forkTitleFor(sourceTitle: string, format: (title: string) => string): string {
  const source = sourceTitle.trim();
  const mark = format("").trim();
  const title = mark && source.startsWith(mark) ? source : format(source);
  return title.slice(0, CHAT_FORK_TITLE_MAX_LENGTH);
}

/** What the fork route answers when the agent computer turned a fork down. */
export type ChatForkRefusal = { status: number; error: string; code?: ChatForkErrorCode };

/**
 * Turns the agent computer's answer to `/admin/memory/threads/fork` into the
 * route's own. The copy route says why it refused in `code`; a 404 without
 * one of its codes is no route at all, i.e. an agent computer from before
 * forking existed.
 */
export function forkRefusalFromRuntime(status: number, bodyText: string): ChatForkRefusal {
  let code: string | null = null;
  try {
    const parsed = JSON.parse(bodyText) as { code?: unknown } | null;
    code = typeof parsed?.code === "string" ? parsed.code : null;
  } catch {
    // Not the copy route's answer: decided by the status below.
  }
  switch (code) {
    case "message_not_found":
      // The reply is on screen, but its turn has not reached the stored chat.
      return { status: 409, error: "this reply is still being saved", code: "reply_not_saved" };
    case "source_not_found":
      return { status: 404, error: "this chat has no saved messages yet" };
    case "thread_exists":
      return { status: 409, error: "a chat with this id already exists" };
    case "wrong_resource":
      return { status: 403, error: "only the person who started this chat can fork it" };
  }
  if (status === 404) {
    return {
      status: 409,
      error: `forking a chat needs agent computer version ${CHAT_FORK_MIN_RUNTIME_VERSION} or later`,
      code: "unsupported",
    };
  }
  return { status: 502, error: `agent computer returned ${status}: ${bodyText.slice(0, 300)}` };
}

/** What a fork takes from the chat it was made from. */
export type ChatForkSource = {
  created_at: string;
  attachment_ids: string[] | null;
  delegation: unknown;
};

/**
 * The `chat_sessions` row of a fork.
 *
 * `created_at` is the SOURCE chat's, not now. A chat's start decides whether
 * the agent's owner may read it under "Share chat history" (history-sharing.ts:
 * only chats that started after the switch went on, never retroactive). A
 * fork carries the source's messages, so dated now, a fork of a chat from
 * before the switch would open those messages to the agent's owner. With the
 * source's start, the fork is covered exactly when the source is.
 *
 * `last_message_at` is now: the fork is the chat the person is about to carry
 * on in, so it belongs at the top of their list.
 */
export function forkSessionRow<Delegation>(input: {
  id: string;
  tenantId: string;
  agentId: string;
  userId: string;
  title: string;
  now: string;
  source: Omit<ChatForkSource, "delegation"> & { delegation: Delegation };
}) {
  return {
    id: input.id,
    tenant_id: input.tenantId,
    agent_id: input.agentId,
    user_id: input.userId,
    title: input.title,
    last_message_at: input.now,
    created_at: input.source.created_at,
    // The files of the copied messages are this chat's files too: a preview
    // opens for what the chat lists (attachment-preview rules).
    attachment_ids: input.source.attachment_ids ?? [],
    delegation: input.source.delegation,
  };
}
