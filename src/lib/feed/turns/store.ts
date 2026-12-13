import "server-only";

import type { supabaseAdmin } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/types";

import {
  TURN_CLAIM_SECONDS,
  TURN_DELIVERY_RETRY_SECONDS,
  TURN_LEASE_SECONDS,
  TURN_MAX_DELIVERY_ATTEMPTS,
  TURN_MAX_REDELIVERIES,
  TURN_TENANT_CAP,
} from "./config";
import {
  jsonArray,
  type GroupMessagePayload,
  type ProjectCommentPayload,
  type TicketCommentPayload,
  type TurnDelivery,
  type TurnFinish,
  type TurnSnapshot,
} from "./types";

/**
 * Typed calls into the turn engine's Postgres functions. Every state change
 * of a turn happens inside one of them, in one transaction; this module only
 * names the arguments and shapes the results.
 */

type SupabaseAdmin = ReturnType<typeof supabaseAdmin>;

function rpcError(name: string, error: { message: string }): Error {
  return new Error(`${name} failed: ${error.message}`);
}

export type PostedGroupMessage = {
  message: GroupMessagePayload;
  turns: (TurnSnapshot & { joined: boolean })[];
  replayed: boolean;
};

export type PostGroupMessageResult =
  | { ok: true; posted: PostedGroupMessage }
  | { ok: false; status: 404 | 409 | 500; error: string };

/**
 * A person's message and the turns it starts or joins, atomically. `agents`
 * is the ordered list that already passed the mention gates (group member,
 * runnable by the poster, capped).
 */
export async function postGroupMessage(
  admin: SupabaseAdmin,
  input: {
    tenantId: string;
    channelId: string;
    authorId: string;
    messageId: string;
    parentId: string | null;
    body: string;
    agents: { id: string; slug: string }[];
    locale: string;
  },
): Promise<PostGroupMessageResult> {
  const { data, error } = await admin.rpc("feed_post_message", {
    p_tenant: input.tenantId,
    p_channel: input.channelId,
    p_author: input.authorId,
    p_message_id: input.messageId,
    p_parent: input.parentId,
    p_body: input.body,
    p_agents: input.agents as unknown as Json,
    p_locale: input.locale,
  });
  if (error) {
    if (/message id already used/.test(error.message)) {
      return { ok: false, status: 409, error: "This message ID has already been used." };
    }
    if (/group not found/.test(error.message)) return { ok: false, status: 404, error: "group not found" };
    return { ok: false, status: 500, error: error.message };
  }
  return { ok: true, posted: data as unknown as PostedGroupMessage };
}

/**
 * Turns for an agent's own post that mentions other agents (`group_post` from
 * a task or scheduled run), requested by the person whose authority the post
 * rides. `agents` already passed the same gates as a person's mentions.
 */
export async function startTurnsForMessage(
  admin: SupabaseAdmin,
  input: { messageId: string; agents: { id: string; slug: string }[]; requestedBy: string; locale: string },
): Promise<(TurnSnapshot & { joined: boolean })[]> {
  const { data, error } = await admin.rpc("feed_message_turns", {
    p_message: input.messageId,
    p_agents: input.agents as unknown as Json,
    p_requested_by: input.requestedBy,
    p_locale: input.locale,
  });
  if (error) throw rpcError("feed_message_turns", error);
  return jsonArray<TurnSnapshot & { joined: boolean }>(data);
}

export type PostedComment<TMessage> = {
  message: TMessage;
  turns: (TurnSnapshot & { joined: boolean })[];
  replayed: boolean;
};

export type PostCommentResult<TMessage> =
  | { ok: true; posted: PostedComment<TMessage> }
  | { ok: false; status: 404 | 409 | 500; error: string };

function postCommentError(message: string, notFound: RegExp, notFoundError: string) {
  if (/message id already used/.test(message)) {
    return { ok: false as const, status: 409 as const, error: "This message ID has already been used." };
  }
  if (notFound.test(message)) return { ok: false as const, status: 404 as const, error: notFoundError };
  return { ok: false as const, status: 500 as const, error: message };
}

/**
 * A person's comment in a project discussion and the turns it starts or
 * joins, atomically (`project_post_comment`). `agents` already passed the
 * mention gates (project member, runnable by the poster, capped).
 */
export async function postProjectComment(
  admin: SupabaseAdmin,
  input: {
    tenantId: string;
    projectId: string;
    anchorKind: string;
    anchorRef: string;
    authorId: string;
    messageId: string;
    parentId: string | null;
    body: string;
    agents: { id: string; slug: string }[];
    locale: string;
  },
): Promise<PostCommentResult<ProjectCommentPayload>> {
  const { data, error } = await admin.rpc("project_post_comment", {
    p_tenant: input.tenantId,
    p_project: input.projectId,
    p_anchor_kind: input.anchorKind,
    p_anchor_ref: input.anchorRef,
    p_author: input.authorId,
    p_message_id: input.messageId,
    p_parent: input.parentId,
    p_body: input.body,
    p_agents: input.agents as unknown as Json,
    p_locale: input.locale,
  });
  if (error) return postCommentError(error.message, /project not found|invalid anchor/, "project not found");
  return { ok: true, posted: data as unknown as PostedComment<ProjectCommentPayload> };
}

/** The same for a ticket's discussion (`ticket_post_comment`). */
export async function postTicketComment(
  admin: SupabaseAdmin,
  input: {
    tenantId: string;
    ticketId: string;
    authorId: string;
    messageId: string;
    parentId: string | null;
    body: string;
    agents: { id: string; slug: string }[];
    locale: string;
  },
): Promise<PostCommentResult<TicketCommentPayload>> {
  const { data, error } = await admin.rpc("ticket_post_comment", {
    p_tenant: input.tenantId,
    p_ticket: input.ticketId,
    p_author: input.authorId,
    p_message_id: input.messageId,
    p_parent: input.parentId,
    p_body: input.body,
    p_agents: input.agents as unknown as Json,
    p_locale: input.locale,
  });
  if (error) return postCommentError(error.message, /ticket not found/, "ticket not found");
  return { ok: true, posted: data as unknown as PostedComment<TicketCommentPayload> };
}

/**
 * A finished project reply named colleagues: they answer in the same
 * discussion, one level deep (`agent_turn_chain`). `body` is the reply with
 * those mentions tokenized.
 */
export async function chainTurn(
  admin: SupabaseAdmin,
  turnId: string,
  input: { body: string | null; agents: { id: string; slug: string }[] },
): Promise<(TurnSnapshot & { joined: boolean })[]> {
  const { data, error } = await admin.rpc("agent_turn_chain", {
    p_turn: turnId,
    p_body: input.body,
    p_agents: input.agents as unknown as Json,
  });
  if (error) throw rpcError("agent_turn_chain", error);
  return jsonArray<TurnSnapshot & { joined: boolean }>((data as { turns?: Json } | null)?.turns);
}

export async function claimTurnDeliveries(
  admin: SupabaseAdmin,
  opts: { limit: number; tenantId?: string | null },
): Promise<TurnDelivery[]> {
  const { data, error } = await admin.rpc("agent_turns_claim", {
    p_limit: opts.limit,
    p_claim_seconds: TURN_CLAIM_SECONDS,
    p_tenant_cap: TURN_TENANT_CAP,
    p_tenant: opts.tenantId ?? null,
  });
  if (error) throw rpcError("agent_turns_claim", error);
  return jsonArray<TurnDelivery>(data);
}

export async function markTurnDelivered(
  admin: SupabaseAdmin,
  turnId: string,
  messageIds: string[],
): Promise<string | null> {
  const { data, error } = await admin.rpc("agent_turn_delivered", {
    p_turn: turnId,
    p_message_ids: messageIds,
    p_lease_seconds: TURN_LEASE_SECONDS,
  });
  if (error) throw rpcError("agent_turn_delivered", error);
  return data;
}

/** A retryable failure backs off; a permanent one fails the turn now, leaving `failureBody` in the group. */
export async function markTurnDeliveryFailed(
  admin: SupabaseAdmin,
  turnId: string,
  failure: { error: string; retryable: boolean; failureBody: string },
): Promise<string | null> {
  const { data, error } = await admin.rpc("agent_turn_delivery_failed", {
    p_turn: turnId,
    p_error: failure.error,
    p_retry_seconds: TURN_DELIVERY_RETRY_SECONDS,
    p_max_attempts: failure.retryable ? TURN_MAX_DELIVERY_ATTEMPTS : 0,
    p_failure_body: failure.failureBody,
  });
  if (error) throw rpcError("agent_turn_delivery_failed", error);
  return data;
}

export async function heartbeatTurn(admin: SupabaseAdmin, turnId: string): Promise<string | null> {
  const { data, error } = await admin.rpc("agent_turn_heartbeat", {
    p_turn: turnId,
    p_lease_seconds: TURN_LEASE_SECONDS,
  });
  if (error) throw rpcError("agent_turn_heartbeat", error);
  return data;
}

export type PutTurnMessageResult = {
  ok: boolean;
  turn_status: string | null;
  message?: GroupMessagePayload;
};

export async function putTurnMessage(
  admin: SupabaseAdmin,
  input: { turnId: string; messageId: string; body: string; card: Json | null; final: boolean },
): Promise<PutTurnMessageResult> {
  const { data, error } = await admin.rpc("feed_agent_message_put", {
    p_turn: input.turnId,
    p_message: input.messageId,
    p_body: input.body,
    p_card: input.card,
    p_final: input.final,
    p_lease_seconds: TURN_LEASE_SECONDS,
  });
  if (error) throw rpcError("feed_agent_message_put", error);
  return data as unknown as PutTurnMessageResult;
}

/** Mark a turn's messages undelivered again (the run never read them). */
export async function returnTurnInputs(admin: SupabaseAdmin, turnId: string, messageIds: string[]): Promise<void> {
  const { error } = await admin
    .from("agent_turn_inputs")
    .update({ delivered_at: null })
    .eq("turn_id", turnId)
    .in("message_id", messageIds);
  if (error) throw new Error(`agent_turn_inputs: ${error.message}`);
}

export async function completeTurn(
  admin: SupabaseAdmin,
  input: { turnId: string; outcome: "done" | "failed" | "stopped"; error: string | null; failureBody: string | null },
): Promise<TurnFinish> {
  const { data, error } = await admin.rpc("agent_turn_complete", {
    p_turn: input.turnId,
    p_outcome: input.outcome,
    p_error: input.error,
    p_failure_body: input.failureBody,
  });
  if (error) throw rpcError("agent_turn_complete", error);
  return data as unknown as TurnFinish;
}

/** The turn a woken run belongs to, after a follow-up found the thread idle. */
export async function splitTurn(admin: SupabaseAdmin, turnId: string, messageId: string): Promise<string> {
  const { data, error } = await admin.rpc("agent_turn_split", {
    p_turn: turnId,
    p_message: messageId,
    p_lease_seconds: TURN_LEASE_SECONDS,
  });
  if (error) throw rpcError("agent_turn_split", error);
  return data;
}

export async function claimExpiredTurns(admin: SupabaseAdmin, limit: number): Promise<TurnSnapshot[]> {
  const { data, error } = await admin.rpc("agent_turns_claim_expired", {
    p_limit: limit,
    p_claim_seconds: TURN_CLAIM_SECONDS,
  });
  if (error) throw rpcError("agent_turns_claim_expired", error);
  return jsonArray<TurnSnapshot>(data);
}

export async function extendTurnLease(admin: SupabaseAdmin, turnId: string): Promise<string | null> {
  const { data, error } = await admin.rpc("agent_turn_extend_lease", {
    p_turn: turnId,
    p_lease_seconds: TURN_LEASE_SECONDS,
  });
  if (error) throw rpcError("agent_turn_extend_lease", error);
  return data;
}

export async function redeliverTurn(
  admin: SupabaseAdmin,
  turnId: string,
  failure: { error: string; failureBody: string },
): Promise<string | null> {
  const { data, error } = await admin.rpc("agent_turn_redeliver", {
    p_turn: turnId,
    p_max_redeliveries: TURN_MAX_REDELIVERIES,
    p_error: failure.error,
    p_failure_body: failure.failureBody,
  });
  if (error) throw rpcError("agent_turn_redeliver", error);
  return data;
}

export async function cancelTurn(admin: SupabaseAdmin, turnId: string): Promise<TurnFinish> {
  const { data, error } = await admin.rpc("agent_turn_cancel", { p_turn: turnId });
  if (error) throw rpcError("agent_turn_cancel", error);
  return data as unknown as TurnFinish;
}

/**
 * Answer a failed or stopped turn's messages again, as a new turn requested
 * by `userId`. Throws "agent is busy in this group" while the agent has a
 * live turn there.
 */
export async function retryTurn(admin: SupabaseAdmin, turnId: string, userId: string): Promise<TurnSnapshot> {
  const { data, error } = await admin.rpc("agent_turn_retry", { p_turn: turnId, p_user: userId });
  if (error) throw rpcError("agent_turn_retry", error);
  return data as unknown as TurnSnapshot;
}

export async function pruneFeedEvents(admin: SupabaseAdmin, before: Date): Promise<number> {
  const { data, error } = await admin.rpc("feed_events_prune", { p_before: before.toISOString() });
  if (error) throw rpcError("feed_events_prune", error);
  return data ?? 0;
}

export async function pruneDiscussionEvents(admin: SupabaseAdmin, before: Date): Promise<number> {
  const { data, error } = await admin.rpc("discussion_events_prune", { p_before: before.toISOString() });
  if (error) throw rpcError("discussion_events_prune", error);
  return data ?? 0;
}
