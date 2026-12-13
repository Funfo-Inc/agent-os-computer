import type { Json } from "@/lib/supabase/types";

/**
 * Shapes of the turn engine's RPC results (supabase/migrations/
 * 20261022200000_group_turn_engine.sql). The functions return jsonb, so these
 * mirror `private.agent_turn_json`, `private.feed_message_payload` and
 * `private.agent_turn_delivery_json`.
 */

export type TurnStatus = "queued" | "ready" | "delivered" | "working" | "done" | "failed" | "cancelled";

export const LIVE_TURN_STATUSES = ["queued", "ready", "delivered", "working"] as const;

/**
 * Where a turn happens: an HQ group, a project discussion, a ticket's
 * discussion, or a conversation in a client's own chat app (docs/client-api.md).
 */
export type TurnSurface = "group" | "project" | "ticket" | "client";

/** A project discussion's anchor: the project channel (a topic row) or an artifact beside it. */
export type ProjectAnchorKind = "topic" | "table" | "page" | "app";

export type TurnSnapshot = {
  id: string;
  tenant_id: string;
  surface: TurnSurface;
  /** `group:<id>`, `topic:<id>`, `artifact:<project>:<kind>:<md5(ref)>`, `ticket:<id>` or `client:<id>`. */
  conversation_key: string;
  channel_id: string | null;
  project_id: string | null;
  anchor_kind: ProjectAnchorKind | null;
  anchor_ref: string | null;
  ticket_id: string | null;
  /** The `client_conversations` row, on the client surface. */
  client_conversation_id: string | null;
  /** 0 for a person's mention; 1 for an agent brought in by another agent's reply. */
  mention_depth: number;
  agent_id: string;
  agent_slug: string;
  status: TurnStatus;
  trigger_message_id: string;
  after_turn_id: string | null;
  attempts: number;
  redeliveries: number;
  reply_message_id: string | null;
  last_error: string | null;
  requested_by: string | null;
  locale: string | null;
  created_at: string;
  delivered_at: string | null;
  first_frame_at: string | null;
  completed_at: string | null;
  /**
   * The model the message that started the turn asked for (the client API's
   * `model`). Absent on a database the model migration has not reached, and
   * null on every surface but the client's.
   */
  model?: string | null;
  inputs: { message_id: string; delivered_at: string | null }[];
};

export type GroupMessagePayload = {
  id: string;
  channel_id: string;
  parent_id: string | null;
  author_id: string | null;
  agent_id: string | null;
  body: string;
  status: string;
  card: Json | null;
  turn_id: string | null;
  seq: number | null;
  reactions: Json;
  resource_refs: Json;
  created_at: string;
  updated_at: string;
};

/** The fields every surface's message payload shares (feed_messages, project_comments, task_comments). */
export type TurnMessagePayload = {
  id: string;
  parent_id: string | null;
  author_id: string | null;
  agent_id: string | null;
  body: string;
  status: string;
  card: Json | null;
  turn_id: string | null;
  seq: number | null;
  reactions: Json;
  created_at: string;
  updated_at: string;
};

/** A project comment as `private.project_comment_payload` renders it. */
export type ProjectCommentPayload = TurnMessagePayload & {
  project_id: string;
  anchor_kind: string;
  anchor_ref: string;
  resolved_at: string | null;
};

/** A ticket comment as `private.task_comment_payload` renders it. */
export type TicketCommentPayload = TurnMessagePayload & { ticket_id: string };

/**
 * A message in a client's conversation as `private.client_message_payload`
 * renders it. Its people are the client's, not members here: `author_id` is
 * always null and the client's own id and name for the sender come beside it.
 */
export type ClientMessagePayload = TurnMessagePayload & {
  conversation_id: string;
  /** The client's id for a person's message; null on an agent's reply. */
  external_id: string | null;
  author_external_id: string | null;
  author_name: string | null;
  /** The context the client sent with a person's message. Absent where it was left out. */
  recent?: Json | null;
  /** The files sent with a person's message, by name, type and size. */
  attachments?: Json | null;
};

export function isClientMessagePayload(message: TurnMessagePayload): message is ClientMessagePayload {
  return "author_external_id" in message;
}

/** What the dispatcher sends: the turn, where it happens, and the messages not yet delivered. */
export type TurnDelivery = {
  turn: TurnSnapshot;
  /** Groups only. */
  channel: { id: string; slug: string; name: string; visibility: string } | null;
  conversation: {
    surface: TurnSurface;
    key: string;
    channel_id: string | null;
    project_id: string | null;
    anchor_kind: ProjectAnchorKind | null;
    anchor_ref: string | null;
    ticket_id: string | null;
    client_conversation_id: string | null;
  };
  inputs: TurnMessagePayload[];
};

/** `private.agent_turn_finish`: how a turn ended and who goes next. */
export type TurnFinish = {
  status: TurnStatus;
  changed: boolean;
  promoted: string[];
  carried: string | null;
};

/** A start goes to an idle agent; a delivery for a running turn redirects it. */
export function joinsRunningTurn(turn: Pick<TurnSnapshot, "status">): boolean {
  return turn.status === "delivered" || turn.status === "working";
}

export function jsonArray<T>(value: Json | null | undefined): T[] {
  return Array.isArray(value) ? (value as unknown as T[]) : [];
}
