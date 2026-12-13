import type { ChatConversation } from "@/components/shell/types";

type Thread = Pick<ChatConversation,
  "id" | "runtimeAgentSlug" | "threadAgentSlug" | "messages" | "serverRunStatus" |
  "historyReader" | "accessDenied" | "fromDeepLink" | "channelPlatform"
>;

export type ThreadCategory = "background" | "active" | "unread";
export type AgentThreadGroups = Record<ThreadCategory, Set<string>>;

/** Counts and lists use the same thread IDs, including off-page owned and shared chats. */
export function groupAgentThreads(
  waitingSessions: Record<string, string> | undefined,
  activeSessions: Record<string, string> | undefined,
  conversations: readonly Thread[],
  streamingIds: ReadonlySet<string>,
  unread: Record<string, string[]>,
) {
  const active = new Map(Object.entries(activeSessions ?? {}));
  for (const thread of conversations) {
    const slug = thread.threadAgentSlug ?? thread.runtimeAgentSlug;
    if (
      !slug || active.has(thread.id) || thread.id === `cv_agent_${slug}` ||
      thread.historyReader || thread.accessDenied || thread.fromDeepLink || thread.channelPlatform
    ) continue;

    // The snapshot supersedes cached row statuses, including rows now off the
    // page. A local stream can start before the next snapshot arrives.
    const activeFromRow = !activeSessions &&
      (thread.serverRunStatus === "running" || thread.serverRunStatus === "queued");
    if (activeFromRow || streamingIds.has(thread.id) || thread.messages.some((m) => m.status === "streaming")) {
      active.set(thread.id, slug);
    }
  }

  const byAgent = new Map<string, AgentThreadGroups>();
  function add(slug: string, category: ThreadCategory, id: string) {
    let groups = byAgent.get(slug);
    if (!groups) {
      groups = { active: new Set(), background: new Set(), unread: new Set() };
      byAgent.set(slug, groups);
    }
    groups[category].add(id);
  }
  for (const [id, slug] of Object.entries(waitingSessions ?? {})) add(slug, "background", id);
  for (const [id, slug] of active) add(slug, "active", id);
  for (const [slug, ids] of Object.entries(unread)) {
    for (const id of ids) add(slug, "unread", id);
  }
  return byAgent;
}
