import type { PendingReply } from "@/lib/discussion/mention-queue";
import type { supabaseAdmin } from "@/lib/supabase/server";

import { LIVE_TURN_STATUSES } from "./types";

/**
 * The "waiting to reply" / "typing…" rows for a group on the turn engine, in
 * the shape the group UI already renders for background runs. A turn in line
 * behind another agent is `waiting`; one the agent computer is writing is
 * `running`; anything between is `queued`.
 */

type SupabaseAdmin = ReturnType<typeof supabaseAdmin>;

export type LiveTurnRow = {
  id: string;
  agent_id: string;
  status: string;
  threadRootId: string | null;
};

export function pendingRepliesForTurns(turns: LiveTurnRow[]): PendingReply[] {
  return turns.map((turn) => ({
    runId: turn.id,
    agentId: turn.agent_id,
    status: turn.status === "queued" ? "waiting" : turn.status === "working" ? "running" : "queued",
    progress: null,
    threadRootId: turn.threadRootId,
  }));
}

export async function loadPendingTurnReplies(
  admin: SupabaseAdmin,
  tenantId: string,
  channelId: string,
): Promise<PendingReply[]> {
  const { data: turns } = await admin
    .from("agent_turns")
    .select("id, agent_id, status, trigger_message_id")
    .eq("tenant_id", tenantId)
    .eq("channel_id", channelId)
    .in("status", [...LIVE_TURN_STATUSES])
    .order("created_at", { ascending: true })
    .limit(20);
  if (!turns || turns.length === 0) return [];
  // The reply lands where its question was asked: the thread a mention was
  // typed in, or the top level for a group-level mention.
  const { data: triggers } = await admin
    .from("feed_messages")
    .select("id, parent_id")
    .in("id", turns.map((turn) => turn.trigger_message_id));
  const parentOf = new Map((triggers ?? []).map((row) => [row.id, row.parent_id]));
  return pendingRepliesForTurns(
    turns.map((turn) => ({
      id: turn.id,
      agent_id: turn.agent_id,
      status: turn.status,
      threadRootId: parentOf.get(turn.trigger_message_id) ?? null,
    })),
  );
}

/** A project or ticket conversation, as the comment routes name it. */
export type DiscussionConversation =
  | { surface: "project"; projectId: string; anchorKind: string; anchorRef: string }
  | { surface: "ticket"; ticketId: string };

/** The same rows for a project or ticket discussion on the turn engine. */
export async function loadPendingDiscussionTurnReplies(
  admin: SupabaseAdmin,
  tenantId: string,
  conversation: DiscussionConversation,
): Promise<PendingReply[]> {
  let query = admin
    .from("agent_turns")
    .select("id, agent_id, status, trigger_message_id")
    .eq("tenant_id", tenantId)
    .eq("surface", conversation.surface)
    .in("status", [...LIVE_TURN_STATUSES]);
  query =
    conversation.surface === "project"
      ? query
          .eq("project_id", conversation.projectId)
          .eq("anchor_kind", conversation.anchorKind)
          .eq("anchor_ref", conversation.anchorRef)
      : query.eq("ticket_id", conversation.ticketId);
  const { data: turns } = await query.order("created_at", { ascending: true }).limit(20);
  if (!turns || turns.length === 0) return [];
  const triggerIds = turns.map((turn) => turn.trigger_message_id);
  const { data: triggers } =
    conversation.surface === "project"
      ? await admin.from("project_comments").select("id, parent_id").in("id", triggerIds)
      : await admin.from("task_comments").select("id, parent_id").in("id", triggerIds);
  const parentOf = new Map(((triggers ?? []) as { id: string; parent_id: string | null }[]).map((row) => [row.id, row.parent_id]));
  return pendingRepliesForTurns(
    turns.map((turn) => ({
      id: turn.id,
      agent_id: turn.agent_id,
      status: turn.status,
      threadRootId: parentOf.get(turn.trigger_message_id) ?? null,
    })),
  );
}
