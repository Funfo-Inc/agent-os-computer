import type { ChatConversation } from "@/components/shell/types";

/**
 * Newest-activity-first order for the thread rail.
 *
 * The conversations array can't be trusted for order: the sessions poll
 * updates known rows in place and appends sessions it hasn't seen before to
 * the end, so a thread created after page load (a scheduled task's run, a
 * send from another tab) would otherwise render below month-old ones.
 *
 * Unsent local threads stay on top in their incoming order, where "New
 * thread" puts them. Older session data can carry only a creation time.
 */
export function sortThreadsByRecency(
  threads: readonly ChatConversation[],
): ChatConversation[] {
  return threads
    .map((thread, index) => ({ thread, index, at: activityTime(thread) }))
    .sort((a, b) => {
      if (a.at === null || b.at === null) {
        if (a.at === b.at) return a.index - b.index;
        return a.at === null ? -1 : 1;
      }
      return b.at - a.at || a.index - b.index;
    })
    .map(({ thread }) => thread);
}

export function threadActivityDate(thread: ChatConversation): string | null {
  // A new local thread can still carry dates copied from its source row.
  if (thread.persisted === false) return null;
  return thread.lastMessageAt ?? thread.createdAt ?? null;
}

function activityTime(thread: ChatConversation): number | null {
  const iso = threadActivityDate(thread);
  if (!iso) return thread.persisted ? Number.NEGATIVE_INFINITY : null;
  const at = Date.parse(iso);
  // A persisted row with an unreadable timestamp sinks rather than
  // masquerading as a fresh local thread.
  return Number.isNaN(at) ? Number.NEGATIVE_INFINITY : at;
}
