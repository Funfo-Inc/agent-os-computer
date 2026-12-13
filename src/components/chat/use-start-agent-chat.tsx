"use client";

import * as React from "react";

import { newThreadId } from "@/components/chat/chat-start-helpers";
import { ChatConversationsContext } from "@/components/chat/context";
import {
  collapseTemplateBlocks,
  TEMPLATE_BLOCK_TAGS,
} from "@/components/chat/slash-command-templates";
import { buildModuleUrl, updateShellUrl } from "@/components/shell/navigation";
import type { ChatConversation, ChatMessage } from "@/components/shell/types";
import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";

/**
 * Send a ready-made prompt to an agent and open its thread. A caller can
 * supply a verified existing session to continue it from another view.
 *
 * The POST is AWAITED before navigating (same reasoning as the hub): it
 * resolves once the background run is created and streaming, so the thread
 * page mounts straight onto a live run instead of racing it. A failed start
 * throws and navigates nowhere — the caller keeps the user where they are and
 * offers the copy fallback.
 */

type ThreadStartedHandler = (threadId: string) => void;

/**
 * Overrides the default shell-URL navigation with a client-side selection —
 * the embed provides it so starting a chat stays inside the `/embed/...`
 * iframe, exactly like `ChatPage`'s `onThreadStarted` prop. Unset in the app.
 */
const ChatStarterContext = React.createContext<ThreadStartedHandler | null>(null);

export function ChatStarterProvider({
  onThreadStarted,
  children,
}: {
  onThreadStarted: ThreadStartedHandler;
  children: React.ReactNode;
}) {
  return (
    <ChatStarterContext.Provider value={onThreadStarted}>
      {children}
    </ChatStarterContext.Provider>
  );
}

/**
 * Opens a thread that now exists: the embed selects it client-side, the app
 * switches the shell URL to it. Shared by everything that makes a thread and
 * lands the person in it (a started chat, a fork).
 */
export function useOpenAgentThread(): (agentSlug: string, threadId: string) => void {
  const workspaceSlug = useWorkspaceSlug();
  const onThreadStarted = React.useContext(ChatStarterContext);
  return React.useCallback(
    (agentSlug, threadId) => {
      if (onThreadStarted) {
        onThreadStarted(threadId);
        return;
      }
      const params = new URLSearchParams();
      params.set("agent", agentSlug);
      params.set("thread", threadId);
      updateShellUrl(
        `${buildModuleUrl(workspaceSlug, "chat", "Direct messages")}?${params.toString()}`,
      );
    },
    [onThreadStarted, workspaceSlug],
  );
}

export type StartAgentChatOptions = {
  /** Send into this existing session and reopen it. Omit to start a new thread. */
  sessionId?: string;
  /**
   * Thread title, for a prompt with no words of the person's to title it by
   * (the intro kickoff is one hidden block). Ignored when the prompt has some.
   */
  title?: string;
  surface?: import("@/lib/chat/chat-surface").ChatSurface;
};

export function useStartAgentChat(): {
  /** Resolves once the run is live and the thread is open; throws on failure. */
  startChat: (agentSlug: string, prompt: string, options?: StartAgentChatOptions) => Promise<void>;
  starting: boolean;
} {
  const apiFetch = useWorkspaceApi();
  const openThread = useOpenAgentThread();
  // Read the context directly rather than through `useChatConversations`: the
  // shell always provides it, but a checklist rendered outside one (tests,
  // future standalone surfaces) should still be able to start a chat — it just
  // skips the optimistic row and lets the destination materialize its own.
  const conversationsCtx = React.useContext(ChatConversationsContext);
  const setConversations = conversationsCtx?.setConversations;
  const [starting, setStarting] = React.useState(false);

  const startChat = React.useCallback(
    async (agentSlug: string, prompt: string, options?: StartAgentChatOptions) => {
      const content = prompt.trim();
      const title = options?.title?.trim() || undefined;
      if (!agentSlug || !content || starting) return;
      const id = options?.sessionId ?? newThreadId();
      setStarting(true);
      try {
        const response = await apiFetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            agentId: agentSlug,
            sessionId: id,
            content,
            attachments: [],
            ...(options?.surface ? { surface: options.surface } : {}),
            ...(title ? { title } : {}),
          }),
        });
        if (!response.ok) {
          // Error bodies are plain JSON — read it BEFORE cancelling.
          const body = (await response.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error ?? `HTTP ${response.status}`);
        }
        // The response body is the SSE replay we don't consume here — the
        // thread page reconnects via /api/chat/runs/<id>/stream once it mounts.
        void response.body?.cancel().catch(() => undefined);
      } finally {
        setStarting(false);
      }

      if (options?.sessionId) {
        // The destination hydrates the existing transcript and attaches to its live run.
        openThread(agentSlug, id);
        return;
      }

      // Only now that the run exists: seed the thread row so the transcript
      // opens with the sent message already in it. Without a base row to clone
      // (no agent placeholder in this browser's conversation list yet) the chat
      // page materializes its own placeholder off the `?agent=` param instead.
      const now = new Date();
      const userMessage: ChatMessage = {
        id: `start_${id}`,
        author: "You",
        role: "human",
        time: now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        createdAt: now.toISOString(),
        body: content,
      };
      // Title the row the way the server titles the session: the person's
      // words with composed blocks collapsed, else the given title.
      const label = (
        collapseTemplateBlocks(content, TEMPLATE_BLOCK_TAGS) || title || "New chat"
      ).slice(0, 80);
      setConversations?.((prev) => {
        if (prev.some((conversation) => conversation.id === id)) return prev;
        const base =
          prev.find((conversation) => conversation.id === `cv_agent_${agentSlug}`) ??
          prev.find((conversation) => conversation.runtimeAgentSlug === agentSlug);
        if (!base) return prev;
        const thread: ChatConversation = {
          ...base,
          id,
          title: label,
          preview: label,
          updatedAt: "now",
          unread: false,
          mention: false,
          needsApproval: false,
          saved: false,
          messages: [userMessage],
          persisted: true,
          runtimeAgentSlug: agentSlug,
          threadAgentSlug: agentSlug,
          isOwner: true,
          isShared: false,
        };
        return [thread, ...prev];
      });

      openThread(agentSlug, id);
    },
    [apiFetch, openThread, setConversations, starting],
  );

  return { startChat, starting };
}
