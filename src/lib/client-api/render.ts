import { channelPlatformLabel } from "@/lib/chat/channel-platform";
import { connectionLaneById } from "@/lib/connections/lanes";
import { parseReplyCard, type ReplyCardButton, type ReplyCardRequest, type ReplyCardState } from "@/lib/feed/turns/card";
import { turnFailureBody } from "@/lib/feed/turns/copy";
import type { TurnStatus } from "@/lib/feed/turns/types";
import { translate } from "@/lib/i18n/translate";
import type { Json } from "@/lib/supabase/types";

import type { PublicFile } from "./file-rules";
import { publicCardId, publicId } from "./ids";
import { renderUsage, type PublicUsage, type StoredUsageRow } from "./usage-rules";

/**
 * The shapes a client sees (docs/client-api.md): a turn, one of its replies,
 * and an event. They are rendered here, from what the turn engine stores, at
 * the moment an answer or an event leaves — so the stored rows stay the
 * engine's own, and the public contract lives in one file.
 *
 * Pure: every mapping is testable without a database.
 */

export type PublicTurnStatus = "queued" | "working" | "completed" | "failed" | "cancelled";

/** A turn waits (`queued`), runs (`working`), or ended one of three ways. */
export function publicTurnStatus(status: TurnStatus | string): PublicTurnStatus {
  switch (status) {
    case "queued":
    case "ready":
      return "queued";
    case "delivered":
    case "working":
      return "working";
    case "done":
      return "completed";
    case "failed":
      return "failed";
    default:
      return "cancelled";
  }
}

/**
 * A connect card under a reply: the agent asks somebody to connect an account
 * or a channel. The client draws it; pressing it is `POST /cards/{id}/open`.
 */
export type PublicCard = {
  id: string;
  /** An account the agent works with, or a channel people reach the agent through. */
  type: "connection" | "channel";
  /** The connection lane (`gws`) or the channel's platform (`line`). */
  service: string;
  /** The service's name, to show. */
  label: string;
  /** The agent's own line on what it needs this for. */
  note: string | null;
};

export function renderCard(replyId: string, request: ReplyCardRequest, index: number): PublicCard {
  const service = request.kind === "connection" ? request.lane : request.platform;
  return {
    id: publicCardId(replyId, index),
    type: request.kind,
    service,
    label: request.kind === "connection" ? (connectionLaneById(service)?.brand ?? service) : channelPlatformLabel(service),
    note: request.note,
  };
}

export type PublicReply = {
  /** `msg_…`. The client pairs it with its own message. */
  id: string;
  state: ReplyCardState;
  /** The whole reply so far, Markdown. */
  text: string;
  steps: string[];
  status: string | null;
  buttons: ReplyCardButton[];
  /** Connect cards the agent put under this reply. */
  cards: PublicCard[];
  /**
   * Files the agent put under this reply (`file_link`, `html_link`): the
   * client's server downloads each from its `url`, with its key.
   */
  files: PublicFile[];
  /** A sentence for the reader, when `state` is `failed`. */
  error: { message: string } | null;
};

/** An agent's reply as stored (`private.client_message_payload`). */
export type StoredReply = {
  id: string;
  body: string;
  status: string;
  card: Json | null;
};

export type RenderContext = {
  /** For the sentences we write ourselves. */
  locale: string | null;
  agentName: string;
  /**
   * Our own web addresses. A button that points at one opens only for a
   * signed-in member, and a client's users are not members, so it is left out.
   */
  ownOrigins: readonly string[];
  /**
   * The files under each reply, by the reply's row id (files.ts
   * `loadReplyFiles`). A file link is a button to one of our own addresses,
   * so it is never among `buttons`; this is where it comes out instead.
   */
  files?: ReadonlyMap<string, PublicFile[]>;
};

function isOwnLink(url: string, ownOrigins: readonly string[]): boolean {
  try {
    const origin = new URL(url).origin;
    return ownOrigins.some((own) => own === origin);
  } catch {
    return true;
  }
}

/**
 * One reply, in the state the client should show. The card's own state wins
 * while the turn runs. Once the turn has ended, a card the agent computer
 * never sealed takes the turn's ending: stopped for a cancelled turn, failed
 * for a failed one.
 */
export function renderReply(reply: StoredReply, turnStatus: string, context: RenderContext): PublicReply {
  const card = parseReplyCard(reply.card);
  let state: ReplyCardState =
    card?.state ?? (reply.status === "streaming" ? "working" : reply.status === "failed" ? "failed" : "done");
  // The agent computer lost the run mid-card. The turn itself goes on.
  const interrupted = card?.interrupted === true;
  if (interrupted) state = "failed";
  if (state === "working" && reply.status !== "streaming") {
    state = reply.status === "failed" ? "failed" : turnStatus === "cancelled" ? "stopped" : "done";
  }
  const error =
    state !== "failed"
      ? null
      : interrupted
        ? { message: translate(context.locale, "Interrupted: the agent computer lost this reply.") }
        : { message: card?.error ?? turnFailureBody("lost", context.locale, context.agentName) };
  return {
    id: publicId("msg", reply.id),
    state,
    text: reply.body,
    steps: card?.steps ?? [],
    status: state === "failed" ? null : (card?.status ?? null),
    buttons: (card?.buttons ?? []).filter((button) => !isOwnLink(button.url, context.ownOrigins)),
    cards: (card?.requests ?? []).map((request, index) => renderCard(reply.id, request, index)),
    files: context.files?.get(reply.id) ?? [],
    error,
  };
}

/** The turn as the engine snapshots it (`private.agent_turn_json`), as far as this module reads it. */
export type StoredTurn = {
  id: string;
  agent_slug: string;
  status: string;
  created_at: string;
  completed_at: string | null;
};

export type PublicTurn = {
  id: string;
  computer: string;
  conversation: string;
  agent: string;
  status: PublicTurnStatus;
  trigger: { message: string | null };
  messages: PublicReply[];
  error: { message: string } | null;
  /**
   * The tokens the turn used, once it has ended. Null while it runs, and when
   * the agent computer reported none (one older than 0.310.0, or a turn that
   * ended before it ran).
   */
  usage: PublicUsage | null;
  created_at: string;
  completed_at: string | null;
};

export function renderTurn(input: {
  turn: StoredTurn;
  replies: readonly StoredReply[];
  computerId: string;
  conversation: string;
  /** The client's id for the message that started the turn; null once that message was pruned. */
  triggerMessage: string | null;
  usage?: PublicUsage | null;
  context: RenderContext;
}): PublicTurn {
  const { turn, context } = input;
  const messages = input.replies.map((reply) => renderReply(reply, turn.status, context));
  const failure = [...messages].reverse().find((message) => message.error)?.error ?? null;
  return {
    id: publicId("turn", turn.id),
    computer: publicId("cmp", input.computerId),
    conversation: input.conversation,
    agent: turn.agent_slug,
    status: publicTurnStatus(turn.status),
    trigger: { message: input.triggerMessage },
    messages,
    error:
      turn.status === "failed"
        ? (failure ?? { message: turnFailureBody("lost", context.locale, context.agentName) })
        : null,
    usage: input.usage ?? null,
    created_at: turn.created_at,
    completed_at: turn.completed_at,
  };
}

export type ClientEventType = "turn.started" | "turn.updated" | "turn.completed" | "turn.failed" | "turn.cancelled";

/** A queued event (`client_events`), as far as rendering reads it. */
export type StoredEvent = {
  id: string;
  type: string;
  /** Its number in its conversation; null on an event about a computer. */
  seq: number | null;
  created_at: string;
  payload: Json;
};

export type PublicComputerEvent = {
  id: string;
  type: "computer.ready" | "computer.failed";
  created_at: string;
  computer: string;
  /** The client's own id for the organization, so it need not keep ours to know which one this is. */
  external_id: string | null;
  status: "ready" | "failed";
  error: { message: string } | null;
};

/**
 * The body of an event about a computer the client asked us to create. It
 * belongs to no conversation, so it has no `seq`: there is one of each per
 * creation, and nothing to order it against.
 */
export function renderComputerEvent(event: StoredEvent, input: { computerId: string }): PublicComputerEvent {
  const failed = event.type === "computer.failed";
  const externalId = (event.payload as { external_id?: unknown } | null)?.external_id;
  return {
    id: publicId("evt", event.id),
    type: failed ? "computer.failed" : "computer.ready",
    created_at: event.created_at,
    computer: publicId("cmp", input.computerId),
    external_id: typeof externalId === "string" ? externalId : null,
    status: failed ? "failed" : "ready",
    error: failed ? { message: "The agent computer could not be created. Send the same request again to retry." } : null,
  };
}

export type PublicCardEvent = {
  id: string;
  type: "card.completed";
  created_at: string;
  computer: string;
  conversation: string;
  seq: number;
  card: PublicCard & {
    /** The account or bot it is connected as, when the service says. */
    account: string | null;
    /** Who opened the link it was finished through, by the client's own id. */
    opened_by: string | null;
  };
  /** The turn and reply the card was under. */
  turn: { id: string; message: string };
};

/** The body of `card.completed`: a card under one of the client's replies was finished. */
export function renderCardEvent(event: StoredEvent, input: { computerId: string; conversation: string }): PublicCardEvent {
  const stored = ((event.payload ?? {}) as { card?: Record<string, unknown> | null }).card ?? {};
  const messageId = typeof stored.message_id === "string" ? stored.message_id : "";
  const index = typeof stored.index === "number" ? stored.index : 0;
  const target = typeof stored.target === "string" ? stored.target : "";
  const request: ReplyCardRequest =
    stored.kind === "channel" ? { kind: "channel", platform: target, note: null } : { kind: "connection", lane: target, note: null };
  return {
    id: publicId("evt", event.id),
    type: "card.completed",
    created_at: event.created_at,
    computer: publicId("cmp", input.computerId),
    conversation: input.conversation,
    seq: Number(event.seq),
    card: {
      ...renderCard(messageId, request, index),
      account: typeof stored.account === "string" ? stored.account : null,
      opened_by: typeof stored.opened_by === "string" ? stored.opened_by : null,
    },
    turn: { id: typeof stored.turn_id === "string" ? publicId("turn", stored.turn_id) : "", message: publicId("msg", messageId) },
  };
}

export type PublicEvent = {
  id: string;
  type: ClientEventType;
  created_at: string;
  computer: string;
  conversation: string;
  seq: number;
  /**
   * One reply of the turn as it stands, with the turn and the agent it belongs
   * to. `usage` is the turn's tokens, on the event that says it ended; null on
   * every other event, and when none were reported.
   */
  turn: Omit<PublicReply, "id"> & { id: string; agent: string; message: string | null; usage: PublicUsage | null };
};

const ENDINGS: Partial<Record<ClientEventType, ReplyCardState>> = {
  "turn.completed": "done",
  "turn.failed": "failed",
  "turn.cancelled": "stopped",
};

/**
 * The body of one event. A turn that ended without ever writing a reply (it
 * was stopped while it waited) still gets its ending event, with no message.
 */
export function renderEvent(
  event: StoredEvent,
  input: { computerId: string; conversation: string; context: RenderContext },
): PublicEvent {
  const payload = (event.payload ?? {}) as {
    turn?: StoredTurn | null;
    message?: StoredReply | null;
    usage?: StoredUsageRow[] | null;
  };
  const type = event.type as ClientEventType;
  const turn = payload.turn ?? null;
  const reply = payload.message ? renderReply(payload.message, turn?.status ?? "", input.context) : null;
  const ending = ENDINGS[type];
  // An ending event says how the turn ended, even over a card left mid-work.
  const state = reply ? (reply.state === "working" && ending ? ending : reply.state) : (ending ?? "working");
  return {
    id: publicId("evt", event.id),
    type,
    created_at: event.created_at,
    computer: publicId("cmp", input.computerId),
    conversation: input.conversation,
    seq: Number(event.seq),
    turn: {
      id: turn ? publicId("turn", turn.id) : "",
      agent: turn?.agent_slug ?? "",
      message: reply?.id ?? null,
      state,
      text: reply?.text ?? "",
      steps: reply?.steps ?? [],
      status: reply?.status ?? null,
      buttons: reply?.buttons ?? [],
      cards: reply?.cards ?? [],
      files: reply?.files ?? [],
      error:
        reply?.error ??
        (state === "failed" || type === "turn.failed"
          ? { message: turnFailureBody("lost", input.context.locale, input.context.agentName) }
          : null),
      usage: ending ? renderUsage(payload.usage) : null,
    },
  };
}
