"use client";

import * as React from "react";

import type { ChatConversation, RuntimeAgentRow } from "@/components/shell/types";

export type ChatConversationsContextValue = {
  conversations: ChatConversation[];
  setConversations: React.Dispatch<React.SetStateAction<ChatConversation[]>>;
  runtimeAgents: RuntimeAgentRow[];
  runtimeAgentsLoading: boolean;
  // Slugs the Copilot runtime can actually mount right now. Sourced
  // from the Supabase `agents` table — the same source
  // `/api/copilotkit/info` reads from — so this set is exactly what
  // CopilotKit will accept in `useAgent`. Use this for guards that
  // need to avoid CopilotKit `useAgent` crashes.
  //
  // Note: this can briefly differ from the editor-published list
  // (`runtime.slugs`) when the Supabase mirror lags or quietly skips a
  // row, which is why we don't compare against the editor list.
  runtimeReadySlugs: string[];
  // Conversation ids that currently have a live SSE stream from
  // /api/chat. Populated by ChatConversationDetail when it kicks off a
  // send and cleared when the stream finishes, errors, or is cancelled.
  // Consumed by ChatLeftPanel to render a streaming indicator on the
  // matching thread row — even when that thread isn't the active one.
  streamingConversationIds: ReadonlySet<string>;
  // Register a cancel callback for an in-flight stream. The detail
  // component owns the AbortController, but lifting the cancel
  // dispatcher up here lets the sidebar stop runs on threads the user
  // isn't currently viewing.
  registerStream: (conversationId: string, cancel: () => void) => void;
  // Pass the handle you registered to remove it only if it is still the one
  // on file. An attach path that ends without having registered (it found a
  // send already streaming, or no run at all), or after a newer send replaced
  // its handle, must not wipe that send's handle — a run the UI shows as
  // stopped while it keeps running is what that produced. Omit the handle
  // only where the whole thread is being torn down (unmount).
  unregisterStream: (conversationId: string, cancel?: () => void) => void;
  // Trigger the registered cancel callback for a conversation. Returns
  // whether one was on file; false means nothing was stopped.
  cancelStream: (conversationId: string) => boolean;
  // Where threads older than the sidebar's first page begin (null when
  // that page holds them all). Populated by `useChatSessions` in the shell;
  // the chat panel's "Show older" footer pages one agent's threads from it
  // with `useAgentOlderSessions`. See `ChatSessionsPagination` in
  // `chat/hooks.ts`.
  sessionsOlderCursor: string | null;
  /** Pending process follow-ups by visible session ID, valued by agent slug. */
  waitingSessions?: Record<string, string>;
  /** Reconciled running/queued threads, including visible threads outside the history page. */
  activeSessions?: Record<string, string>;
  // True while the FIRST /api/chat/sessions fetch is in flight. A
  // deep-linked thread renders as a local placeholder until this settles,
  // so the detail panel uses it to show a "loading thread" indicator
  // instead of a convincingly-empty conversation.
  sessionsInitialLoading: boolean;
};

export const ChatConversationsContext =
  React.createContext<ChatConversationsContextValue | null>(null);

export function useChatConversations(): ChatConversationsContextValue {
  const ctx = React.useContext(ChatConversationsContext);
  if (!ctx) {
    throw new Error(
      "useChatConversations must be rendered inside ChatConversationsContext",
    );
  }
  return ctx;
}

/**
 * Owns the streaming-conversation registry. The cancellers live in a
 * ref-based map (mutable, no re-render churn); the `streamingIds` Set
 * is in state so subscribers re-render when streams start/stop.
 * Keeping them separate avoids the React anti-pattern of stuffing
 * functions/AbortControllers into state.
 */
export function useChatStreamRegistry(): {
  streamingConversationIds: ReadonlySet<string>;
  registerStream: (conversationId: string, cancel: () => void) => void;
  unregisterStream: (conversationId: string, cancel?: () => void) => void;
  cancelStream: (conversationId: string) => boolean;
} {
  const cancellersRef = React.useRef<Map<string, () => void>>(new Map());
  const [streamingIds, setStreamingIds] = React.useState<ReadonlySet<string>>(
    () => new Set<string>(),
  );

  const registerStream = React.useCallback(
    (conversationId: string, cancel: () => void) => {
      cancellersRef.current.set(conversationId, cancel);
      setStreamingIds((prev) => {
        if (prev.has(conversationId)) return prev;
        const next = new Set(prev);
        next.add(conversationId);
        return next;
      });
    },
    [],
  );

  const unregisterStream = React.useCallback(
    (conversationId: string, cancel?: () => void) => {
      // Someone else's handle is on file (or none): not ours to remove.
      if (cancel && cancellersRef.current.get(conversationId) !== cancel) return;
      cancellersRef.current.delete(conversationId);
      setStreamingIds((prev) => {
        if (!prev.has(conversationId)) return prev;
        const next = new Set(prev);
        next.delete(conversationId);
        return next;
      });
    },
    [],
  );

  const cancelStream = React.useCallback((conversationId: string): boolean => {
    const cancel = cancellersRef.current.get(conversationId);
    if (!cancel) return false;
    try {
      cancel();
    } finally {
      cancellersRef.current.delete(conversationId);
      setStreamingIds((prev) => {
        if (!prev.has(conversationId)) return prev;
        const next = new Set(prev);
        next.delete(conversationId);
        return next;
      });
    }
    return true;
  }, []);

  return { streamingConversationIds: streamingIds, registerStream, unregisterStream, cancelStream };
}

