/**
 * The live card on an agent's reply (`feed_messages.card`), as the `agentos`
 * adapter writes it (apps/mastra-runtime/src/agentos-card.ts) and the group UI
 * reads it. The reply text itself is the message `body`; the card carries
 * what surrounds it while the agent works and once it is done: the tool steps,
 * one status line, an error, and the turn's link buttons.
 *
 * Pure and client-safe: the message list imports `parseReplyCard`.
 */

export type ReplyCardState =
  /** The agent is still working on this card. */
  | "working"
  /** The turn finished normally. */
  | "done"
  /** Someone pressed Stop. */
  | "stopped"
  /** The run failed; `error` says why. */
  | "failed"
  /** A follow-up redirected the turn: this card is the step log, the answer continues in a new card below. */
  | "continued";

export type ReplyCardButton = { label: string; url: string };

/**
 * A connect card the turn asked for (`request_connection`, `request_channel`
 * on the agent computer): one of the agent's account connections, or a
 * channel people reach it on. The conversation draws the same card web chat
 * shows, and the connection's own live state says when it is done.
 */
export type ReplyCardRequest =
  | { kind: "connection"; lane: string; note: string | null }
  | { kind: "channel"; platform: string; note: string | null };

/** The most connect cards one reply shows (the agent computer's own cap). */
export const REPLY_REQUEST_LIMIT = 6;

/** `detail` is a working step's live line: how far a teammate it handed work to has got ("Working with a table · 412 steps"). */
export type ReplyActivity = { id: string; tool: string; label: string; status: "working" | "done" | "failed"; input?: string; result?: string; detail?: string };

export type ReplyCard = {
  state: ReplyCardState;
  /** Step lines, labels only (never arguments), already folded ("×3") and capped. */
  steps: string[];
  activity?: ReplyActivity[];
  /** One line, in the reply's language: "Working on it…", the agent's heads-up, or "✓ 4 steps · 38s". */
  status: string | null;
  error: string | null;
  /** http(s) only; a click opens the link and never calls back into the agent. */
  buttons: ReplyCardButton[];
  /** The Agent OS user this card answers; the UI names them on the card. A redirect changes it. */
  mention: string | null;
  /** Whose turn it is (the platform stamps it): who may press Stop. */
  requestedBy: string | null;
  /** Set by the control plane when the agent computer lost the run mid-card (a redelivery writes a new card). */
  interrupted: boolean;
  /** Connect cards to draw under the reply. Empty on a card from an older agent computer. */
  requests: ReplyCardRequest[];
};

const STATES = new Set<ReplyCardState>(["working", "done", "stopped", "failed", "continued"]);

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item.length > 0) : [];
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function httpUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}

/**
 * A stored card, validated, or null for a message without one. Lenient on
 * purpose: an unknown state reads as "done", a bad button is dropped, so a
 * card written by a newer agent computer still renders.
 */
export function parseReplyCard(value: unknown): ReplyCard | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const buttons: ReplyCardButton[] = [];
  if (Array.isArray(raw.buttons)) {
    for (const item of raw.buttons) {
      const button = (item ?? {}) as Record<string, unknown>;
      const label = text(button.label);
      const url = httpUrl(button.url);
      if (label && url) buttons.push({ label, url });
    }
  }
  return {
    state: STATES.has(raw.state as ReplyCardState) ? (raw.state as ReplyCardState) : "done",
    steps: strings(raw.steps),
    ...(Array.isArray(raw.activity) ? { activity: parseActivity(raw.activity) } : {}),
    status: text(raw.status),
    error: text(raw.error),
    buttons,
    mention: text(raw.mention),
    requestedBy: text(raw.requested_by),
    interrupted: raw.interrupted === true,
    requests: parseRequests(raw.requests),
  };
}

const REQUEST_TARGET = /^[a-z0-9-]{1,40}$/;

/** Lenient like the rest: a request this build can't read is dropped, not a broken card. */
function parseRequests(value: unknown): ReplyCardRequest[] {
  if (!Array.isArray(value)) return [];
  const requests: ReplyCardRequest[] = [];
  for (const item of value) {
    if (requests.length >= REPLY_REQUEST_LIMIT) break;
    const entry = (item ?? {}) as Record<string, unknown>;
    const note = text(entry.note)?.trim().slice(0, 300) ?? null;
    if (entry.kind === "connection" && typeof entry.lane === "string" && REQUEST_TARGET.test(entry.lane)) {
      requests.push({ kind: "connection", lane: entry.lane, note });
    } else if (entry.kind === "channel" && typeof entry.platform === "string" && REQUEST_TARGET.test(entry.platform)) {
      requests.push({ kind: "channel", platform: entry.platform, note });
    }
  }
  return requests;
}

/** The most steps a card carries with their details: the agent computer keeps the latest ones. */
export const REPLY_ACTIVITY_LIMIT = 24;

function parseActivity(value: unknown[]): ReplyActivity[] {
  return value.slice(-REPLY_ACTIVITY_LIMIT).flatMap(item => {
    if (!item || typeof item !== "object") return [];
    const entry = item as Record<string, unknown>;
    if (typeof entry.id !== "string" || typeof entry.tool !== "string" || typeof entry.label !== "string") return [];
    return [{ id: entry.id.slice(0, 200), tool: entry.tool.slice(0, 200), label: entry.label.slice(0, 200),
      status: entry.status === "failed" ? "failed" as const : entry.status === "working" ? "working" as const : "done" as const,
      ...(typeof entry.input === "string" ? { input: entry.input.slice(0, 1000) } : {}),
      ...(typeof entry.result === "string" ? { result: entry.result.slice(0, 1000) } : {}),
      ...(typeof entry.detail === "string" && entry.detail.trim() && entry.status === "working" ? { detail: entry.detail.trim().slice(0, 200) } : {}),
    }];
  });
}
