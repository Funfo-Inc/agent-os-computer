"use client";

import { useQueryClient } from "@tanstack/react-query";
import { CheckCheck, Loader2 } from "lucide-react";
import * as React from "react";
import toast from "react-hot-toast";

import { useChatConversations } from "@/components/chat/context";
import { agentUnreadQueryKey, useAgentUnread } from "@/components/shell/use-agent-unread";
import { Button } from "@/components/ui/button";
import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";

export function MarkAllThreadsReadButton({ agentSlug }: { agentSlug: string }) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const workspaceSlug = useWorkspaceSlug();
  const queryClient = useQueryClient();
  const { conversations, setConversations } = useChatConversations();
  const { bySlug } = useAgentUnread();
  const [pending, setPending] = React.useState(false);
  const inFlight = React.useRef(false);
  const hasUnread = (bySlug[agentSlug] ?? 0) > 0 || conversations.some(
    (c) => (c.threadAgentSlug ?? c.runtimeAgentSlug) === agentSlug &&
      c.persisted && !c.accessDenied && !c.channelPlatform && c.unread,
  );

  async function markAllRead() {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    try {
      const response = await apiFetch("/api/chat/sessions/read", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ agent_slug: agentSlug }),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const result = await response.json() as { session_ids: string[]; last_read_at: string };
      const ids = new Set(result.session_ids);
      setConversations((previous) => previous.map((conversation) =>
        ids.has(conversation.id)
          ? { ...conversation, unread: false, locallyReadAt: result.last_read_at }
          : conversation,
      ));
    } catch {
      toast.error(t("Could not mark conversations as read. Please try again."));
    } finally {
      await queryClient.invalidateQueries({ queryKey: agentUnreadQueryKey(workspaceSlug) });
      inFlight.current = false;
      setPending(false);
    }
  }

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="ml-auto size-6 rounded-md text-muted-foreground hover:text-foreground"
      aria-label={t("Mark all as read")}
      title={t("Mark all conversations with this agent as read")}
      disabled={pending || !hasUnread}
      aria-busy={pending}
      onClick={() => void markAllRead()}
    >
      {pending ? <Loader2 className="size-3.5 animate-spin" /> : <CheckCheck className="size-3.5" />}
    </Button>
  );
}
