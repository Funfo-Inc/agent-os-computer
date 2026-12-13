import { formatChatRelative } from "@/components/chat/chat-relative-time";
import type { ChatConversation, RuntimeAgentRow } from "@/components/shell/types";

/**
 * One row of `GET /api/agents/<agent>/shared-chats`: another person's chat
 * with an agent the caller owns, readable under the agent's "Share chat
 * history" switch (src/lib/chat/history-sharing.ts).
 */
export type SharedAgentChat = {
  id: string;
  title: string | null;
  userId: string | null;
  userName: string | null;
  createdAt: string | null;
  lastMessageAt: string | null;
};

type MergeAgent = Pick<RuntimeAgentRow, "slug" | "name" | "model">;

type MergeCopy = {
  /** "A member": who started it, when the server has no name for them. */
  someone: string;
  /** "{name}'s chat": the title of a chat that has none yet. */
  chatOf: (name: string) => string;
};

function agentSlugOf(conversation: ChatConversation): string | undefined {
  return conversation.threadAgentSlug ?? conversation.runtimeAgentSlug;
}

/**
 * Put the chats other people have with one agent into the chat page's thread
 * list, beside the caller's own, as read-only `historyReader` rows.
 *
 * `chats === null` says the caller may read none for this agent right now
 * (they don't own it, or its switch is off): every reader row of the agent
 * leaves the list, so a switched-off chat doesn't linger as a link to a 403.
 *
 * A thread the caller already holds as their own or as shared-with-me is left
 * alone: there they may write, which says more than reading does. A URL-only
 * placeholder for one of these chats (a reload of `?thread=<id>`, or its
 * "not shared with you" result) becomes the reader row, which loads it again.
 *
 * Returns `prev` itself when nothing changed, so the caller's state setter
 * doesn't re-render the page every poll.
 */
export function mergeSharedAgentChats(
  prev: ChatConversation[],
  agent: MergeAgent,
  chats: SharedAgentChat[] | null,
  copy: MergeCopy,
): ChatConversation[] {
  if (chats === null) {
    const next = prev.filter(
      (conversation) => !(conversation.historyReader && agentSlugOf(conversation) === agent.slug),
    );
    return next.length === prev.length ? prev : next;
  }

  const indexById = new Map(prev.map((conversation, index) => [conversation.id, index] as const));
  let next: ChatConversation[] | null = null;
  const write = (index: number, row: ChatConversation) => {
    next ??= [...prev];
    next[index] = row;
  };
  const append = (row: ChatConversation) => {
    next ??= [...prev];
    next.push(row);
  };

  for (const chat of chats) {
    if (!chat?.id) continue;
    const name = chat.userName?.trim() || copy.someone;
    const lastMessageAt = chat.lastMessageAt ?? chat.createdAt;
    const fields = {
      title: chat.title?.trim() || copy.chatOf(name),
      persisted: true,
      fromDeepLink: false,
      accessDenied: false,
      historyReader: true,
      historyStartedByName: name,
      isOwner: false,
      isShared: false,
      ownerUserId: chat.userId,
      // The person's thread folder isn't part of what the switch opens.
      ownerEmail: null,
      sharedByUserId: null,
      sharedByEmail: null,
      sharedByName: null,
      sharedAt: null,
      saved: false,
      unread: false,
      updatedAt: formatChatRelative(lastMessageAt),
      lastMessageAt,
      createdAt: chat.createdAt,
      runtimeAgentSlug: agent.slug,
      threadAgentSlug: agent.slug,
    } satisfies Partial<ChatConversation>;

    const index = indexById.get(chat.id);
    if (index === undefined) {
      append({
        id: chat.id,
        kind: "dm",
        origin: "native",
        preview: "No messages yet.",
        participants: [agent.name],
        agents: [agent.name],
        runtimeAgentModel: agent.model ?? undefined,
        mention: false,
        needsApproval: false,
        priority: "normal",
        messages: [],
        ...fields,
      });
      continue;
    }

    const existing = prev[index];
    const placeholder =
      !existing.persisted && (existing.fromDeepLink || existing.accessDenied);
    if (!existing.historyReader && !placeholder) continue;
    const unchanged = (Object.keys(fields) as Array<keyof typeof fields>).every(
      (key) => existing[key] === fields[key],
    );
    if (unchanged) continue;
    // A "not shared with you" placeholder carries that notice as its preview.
    write(index, placeholder ? { ...existing, ...fields, preview: "No messages yet." } : { ...existing, ...fields });
  }

  return next ?? prev;
}
