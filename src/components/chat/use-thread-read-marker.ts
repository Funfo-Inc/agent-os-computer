import { useQueryClient } from "@tanstack/react-query";
import * as React from "react";

import { agentUnreadQueryKey } from "@/components/shell/use-agent-unread";
import { useWorkspaceSlug } from "@/lib/api/workspace-fetch";

import type { ChatConversation } from "@/components/shell/types";
import { isActiveChatRunStatus } from "@/lib/chat/unread";

type ApiFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

/** After a failed mark-read, hold off automatic retries for this long. */
const MARK_READ_FAILURE_COOLDOWN_MS = 60_000;

/**
 * Keeps the open thread's read stamp current so its sidebar dot stays honest.
 *
 * The dot (`ChatConversation.unread`) is the server's answer to "did a run
 * finish after you last looked?" — see `src/lib/chat/unread.ts`. This hook is
 * the "you looked" half. It POSTs `/api/chat/sessions/<id>/read` when:
 *
 *   1. the thread opens (a persisted, readable, non-channel row);
 *   2. a run this pane was watching ends — the reply landed in front of the
 *      user, so it must not come back as unread on the next sidebar poll;
 *   3. the sidebar poll flags the thread while it is on screen (a reply that
 *      landed while the tab was hidden, or a poll that was already in flight
 *      when the user opened it);
 *
 * and only while the document is visible: a thread left open in a background
 * tab was not read. Anything that would have fired while hidden is deferred
 * to the next `visibilitychange`, which mirrors how the sessions poll itself
 * suspends in hidden tabs.
 *
 * The send route stamps the sender's read state itself, so a reply to your
 * own message never starts out unread even if this hook is not mounted.
 */
export function useThreadReadMarker({
  apiFetch,
  conversation,
  setConversations,
  streamingConversationIds,
}: {
  apiFetch: ApiFetch;
  conversation: ChatConversation;
  setConversations: React.Dispatch<React.SetStateAction<ChatConversation[]>>;
  streamingConversationIds: ReadonlySet<string>;
}) {
  const sessionId = conversation.id;
  const queryClient = useQueryClient();
  const workspaceSlug = useWorkspaceSlug();
  // Drafts have no row to stamp; a 403'd deep link would just 403 again; and
  // channel-mirror threads never carry the dot (the conversation is answered
  // on the platform), so there is nothing to clear.
  const eligible =
    Boolean(conversation.persisted) &&
    !conversation.accessDenied &&
    !conversation.channelPlatform;
  // Same three signals the sidebar row ORs together for its streaming dot.
  const isActive =
    streamingConversationIds.has(sessionId) ||
    isActiveChatRunStatus(conversation.serverRunStatus) ||
    conversation.messages.some((message) => message.status === "streaming");
  const unread = conversation.unread;

  const inFlightRef = React.useRef<string | null>(null);
  const cooldownUntilRef = React.useRef(0);
  // A mark that should have fired while the tab was hidden.
  const pendingRef = React.useRef(false);
  const unreadRef = React.useRef(unread);
  unreadRef.current = unread;

  const markRead = React.useCallback(() => {
    if (!eligible) return;
    if (inFlightRef.current === sessionId) return;
    if (Date.now() < cooldownUntilRef.current) return;
    inFlightRef.current = sessionId;
    pendingRef.current = false;
    // The dot goes away now; the server stamp that guards it against a stale
    // poll (`locallyReadAt`) lands when the request answers.
    setConversations((prev) =>
      prev.some((c) => c.id === sessionId && c.unread)
        ? prev.map((c) => (c.id === sessionId ? { ...c, unread: false } : c))
        : prev,
    );
    void (async () => {
      try {
        const res = await apiFetch(
          `/api/chat/sessions/${encodeURIComponent(sessionId)}/read`,
          { method: "POST" },
        );
        if (!res.ok) {
          cooldownUntilRef.current = Date.now() + MARK_READ_FAILURE_COOLDOWN_MS;
          return;
        }
        const body = (await res.json().catch(() => null)) as {
          last_read_at?: unknown;
        } | null;
        const lastReadAt =
          typeof body?.last_read_at === "string"
            ? body.last_read_at
            : new Date().toISOString();
        setConversations((prev) =>
          prev.map((c) =>
            c.id === sessionId ? { ...c, unread: false, locallyReadAt: lastReadAt } : c,
          ),
        );
        // The agent's badge counts this thread too — refresh it now rather
        // than leaving a stale number for up to a poll tick.
        void queryClient.invalidateQueries({ queryKey: agentUnreadQueryKey(workspaceSlug) });
      } catch {
        cooldownUntilRef.current = Date.now() + MARK_READ_FAILURE_COOLDOWN_MS;
      } finally {
        if (inFlightRef.current === sessionId) inFlightRef.current = null;
      }
    })();
  }, [apiFetch, eligible, queryClient, sessionId, setConversations, workspaceSlug]);

  // 1. The thread opened.
  React.useEffect(() => {
    if (!eligible) return;
    if (document.visibilityState !== "visible") {
      pendingRef.current = true;
      return;
    }
    markRead();
  }, [eligible, sessionId, markRead]);

  // 2. A run this pane was watching ended. Tracked per session id so a pane
  //    that swaps conversations without remounting doesn't misread the
  //    previous thread's activity as this one's.
  const activityRef = React.useRef<{ id: string; active: boolean }>({
    id: sessionId,
    active: isActive,
  });
  React.useEffect(() => {
    const previous = activityRef.current;
    activityRef.current = { id: sessionId, active: isActive };
    if (!eligible) return;
    if (previous.id !== sessionId) return;
    if (!previous.active || isActive) return;
    if (document.visibilityState !== "visible") {
      pendingRef.current = true;
      return;
    }
    markRead();
  }, [eligible, sessionId, isActive, markRead]);

  // 3. The sidebar poll flagged the open thread.
  React.useEffect(() => {
    if (!eligible || !unread || isActive) return;
    if (document.visibilityState !== "visible") return;
    markRead();
  }, [eligible, unread, isActive, markRead]);

  // Deferred marks fire when the tab comes back.
  React.useEffect(() => {
    if (!eligible) return;
    const onVisibilityChange = () => {
      if (document.visibilityState !== "visible") return;
      if (!pendingRef.current && !unreadRef.current) return;
      markRead();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, [eligible, markRead]);
}
