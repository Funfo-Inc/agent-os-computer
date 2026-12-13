"use client";

import { Eye } from "lucide-react";
import * as React from "react";

import { useWorkspaceMembers } from "@/components/agents/canvas/use-workspace-members";
import type { RuntimeAgentRow } from "@/components/shell/types";
import {
  chatCoveredByHistorySharing,
  newChatCoveredByHistorySharing,
} from "@/lib/chat/history-sharing";
import { useT } from "@/lib/i18n";

/**
 * Which chat the composer is about to send into, for the "Share chat history"
 * notice: `"new"` for a chat that hasn't started (its first message starts it
 * now), or who started an existing one and when.
 */
export type HistoryNoticeChat =
  | "new"
  | { startedBy: string | null; startedAt: string | null };

/**
 * The agent owner's user id when the composer must say "the owner can read
 * this chat", else null.
 *
 * It is the server's rule (history-sharing.ts), asked from the other side: a
 * chat the owner CAN read is a chat whose composer shows the notice — to the
 * person who started it and to anyone they shared the thread with. The owner
 * never sees it on their own agent: they are the reader.
 */
export function historyNoticeOwnerId(
  agent: RuntimeAgentRow | null,
  chat: HistoryNoticeChat | null | undefined,
): string | null {
  if (!agent || !chat) return null;
  const fields = {
    owner_user_id: agent.owner_user_id ?? null,
    chat_history_shared_at: agent.chat_history_shared_at ?? null,
  };
  const covered =
    chat === "new"
      ? newChatCoveredByHistorySharing(fields, agent.is_owner === true)
      : agent.is_owner !== true &&
        chatCoveredByHistorySharing(fields, { user_id: chat.startedBy, created_at: chat.startedAt });
  return covered ? fields.owner_user_id : null;
}

/**
 * The line inside the composer of a chat the agent's owner can read. Always
 * in view where the person types, never behind a hover: it is the notice that
 * makes "Share chat history" an announced setting.
 */
export function HistorySharingNotice({ ownerUserId }: { ownerUserId: string }) {
  const t = useT();
  const { members } = useWorkspaceMembers();
  const owner = React.useMemo(
    () => members.find((member) => member.userId === ownerUserId) ?? null,
    [members, ownerUserId],
  );
  const name = owner?.name?.trim() || owner?.email?.trim() || null;
  return (
    <p role="note" className="flex items-start gap-1.5 px-3 pb-2 text-xs text-muted-foreground">
      <Eye className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      <span>
        {name
          ? t("{name} owns this agent and can read this chat.", { name })
          : t("The owner of this agent can read this chat.")}
      </span>
    </p>
  );
}
