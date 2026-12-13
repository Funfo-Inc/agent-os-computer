"use client";

import * as React from "react";
import toast from "react-hot-toast";

import { newThreadId } from "@/components/chat/chat-start-helpers";
import { useChatConversations } from "@/components/chat/context";
import { useOpenAgentThread } from "@/components/chat/use-start-agent-chat";
import type { ChatConversation } from "@/components/shell/types";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import {
  CHAT_FORK_MIN_RUNTIME_VERSION,
  forkAnchorMessageId,
  forkTitleFor,
  type ChatForkErrorCode,
} from "@/lib/chat/fork";
import { useT } from "@/lib/i18n";

/**
 * Lets the footer under a reply offer "Fork from this reply"
 * (docs/chat-fork.md). Like ChatRunRetryContext, it crosses the CopilotKit
 * view, which renders assistant messages far below the conversation that
 * knows whose chat this is. Null where a chat can't be forked: the footer
 * then shows no button.
 */
export type ChatForkContextValue = {
  /** Fork the chat through the end of the turn this transcript row belongs to. */
  fork: (rowId: string) => void;
  /** The row whose fork is being made, for its button's busy state. */
  forkingRowId: string | null;
};

export const ChatForkContext = React.createContext<ChatForkContextValue | null>(null);

export function useChatForkContext(): ChatForkContextValue | null {
  return React.useContext(ChatForkContext);
}

/**
 * The fork action for one conversation, or null when it has none: a chat that
 * isn't saved yet, isn't this person's (only its owner may fork it), or is a
 * channel's or a run's conversation, which has no owner at all.
 */
export function useChatFork(conversation: ChatConversation): ChatForkContextValue | null {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const openThread = useOpenAgentThread();
  const { setConversations } = useChatConversations();
  const [forkingRowId, setForkingRowId] = React.useState<string | null>(null);
  const busyRef = React.useRef(false);

  const agentSlug = conversation.threadAgentSlug ?? conversation.runtimeAgentSlug ?? null;
  const canFork =
    conversation.persisted === true &&
    conversation.isOwner !== false &&
    !conversation.historyReader &&
    !conversation.accessDenied &&
    !conversation.channelPlatform &&
    Boolean(agentSlug);

  const sourceId = conversation.id;
  const sourceTitle = conversation.title;

  const fork = React.useCallback(
    (rowId: string) => {
      if (busyRef.current || !agentSlug) return;
      // The reply just finished and this browser still shows its own copy of
      // it: nothing to ask the server yet.
      if (!forkAnchorMessageId(rowId)) {
        toast.error(t("This reply is still being saved. Try again in a moment."));
        return;
      }
      const id = newThreadId();
      const title = forkTitleFor(sourceTitle, (value) => t("Fork: {title}", { title: value }));
      busyRef.current = true;
      setForkingRowId(rowId);
      // The footer hides when the pointer leaves the reply, so the wait and
      // its outcome are said in one toast that stays.
      const toastId = toast.loading(t("Forking…"));
      const fail = (message: string) => toast.error(message, { id: toastId });
      void (async () => {
        try {
          const response = await apiFetch(
            `/api/chat/sessions/${encodeURIComponent(sourceId)}/fork`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ sessionId: id, messageId: rowId, title }),
            },
          );
          const body = (await response.json().catch(() => ({}))) as {
            error?: string;
            code?: ChatForkErrorCode;
            session?: { id: string; title: string | null; last_message_at: string | null };
          };
          if (!response.ok || !body.session) {
            if (body.code === "reply_not_saved") {
              fail(t("This reply is still being saved. Try again in a moment."));
            } else if (body.code === "unsupported") {
              fail(
                `${t("Forking a chat needs agent computer version {version} or later.", {
                  version: CHAT_FORK_MIN_RUNTIME_VERSION,
                })} ${t("Update your agent computer in Settings → Overview.")}`,
              );
            } else {
              fail(t("Could not fork this chat. Please try again."));
            }
            return;
          }
          const forkedTitle = body.session.title ?? title;
          // Seed the list with the new chat so it is there to open; its
          // messages load from the stored copy like any saved chat's.
          setConversations((prev) => {
            if (prev.some((entry) => entry.id === id)) return prev;
            const base = prev.find((entry) => entry.id === sourceId);
            if (!base) return prev;
            const thread: ChatConversation = {
              ...base,
              id,
              title: forkedTitle,
              preview: forkedTitle,
              updatedAt: "now",
              lastMessageAt: body.session?.last_message_at ?? new Date().toISOString(),
              // `createdAt` stays the source's, as the saved row's does: it is
              // what decides the "Share chat history" notice (forkSessionRow).
              unread: false,
              locallyReadAt: null,
              mention: false,
              needsApproval: false,
              approvalId: undefined,
              serverRunStatus: null,
              saved: false,
              messages: [],
              persisted: true,
              fromDeepLink: false,
              isOwner: true,
              isShared: false,
            };
            return [thread, ...prev];
          });
          toast.success(t("Forked into a new chat"), { id: toastId });
          openThread(agentSlug, id);
        } catch {
          fail(t("Could not fork this chat. Please try again."));
        } finally {
          busyRef.current = false;
          setForkingRowId(null);
        }
      })();
    },
    [agentSlug, apiFetch, openThread, setConversations, sourceId, sourceTitle, t],
  );

  return React.useMemo(
    () => (canFork ? { fork, forkingRowId } : null),
    [canFork, fork, forkingRowId],
  );
}
