"use client";

import * as React from "react";

import { useChatConversations } from "@/components/chat/context";
import type { ChatConversation } from "@/components/shell/types";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";

/**
 * Pin / unpin a thread. Shared by the chat thread menu and the sidebar's
 * Pinned section so both edit the same `conversations` state.
 *
 * Pin status is persisted on `chat_sessions.pinned_at`. We optimistically
 * flip the flag, fire the PATCH, and roll back if the server rejects it.
 * Local-only threads (never sent into) have no session row to pin against,
 * so we skip the network call and keep the flag local.
 */
export function useToggleThreadPin() {
  const apiFetch = useWorkspaceApi();
  const { setConversations } = useChatConversations();
  return React.useCallback(
    async (conversation: ChatConversation) => {
      // Pin is owner-only — the sidebar hides the menu item for
      // viewers, but the callback gate stays here as a safety net
      // (and matches the server-side PATCH 403 contract).
      if (conversation.isOwner === false) return;
      const next = !conversation.saved;
      setConversations((prev) =>
        prev.map((c) => (c.id === conversation.id ? { ...c, saved: next } : c)),
      );
      if (!conversation.persisted) return;
      try {
        const res = await apiFetch(
          `/api/chat/sessions/${encodeURIComponent(conversation.id)}`,
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ pinned: next }),
          },
        );
        if (!res.ok) {
          const text = await res.text().catch(() => "");
          throw new Error(text || `pin failed: ${res.status}`);
        }
      } catch (err) {
        console.error("[chat] toggle pin failed", err);
        setConversations((prev) =>
          prev.map((c) =>
            c.id === conversation.id ? { ...c, saved: !next } : c,
          ),
        );
        globalThis.alert?.(
          `Couldn't ${next ? "pin" : "unpin"} thread: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    },
    [apiFetch, setConversations],
  );
}
