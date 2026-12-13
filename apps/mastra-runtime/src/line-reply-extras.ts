// What `line_reply_buttons` queues for the agent's next reply in one LINE chat:
// extra message objects (a card, an image, a sticker) and tap buttons. The
// adapter takes them when it posts that reply (line-adapter.ts `postMessage`),
// so they ride the free reply like the text does.
//
// Keyed by agent and LINE thread, so a call can only ever shape the reply to
// the person the agent is talking to. Kept in process memory with a short
// lifetime: a queue the turn never used must not surface on a later one.

import type { Button, LineMessageObject } from "./line-messages.js";

export const REPLY_EXTRAS_TTL_MS = 15 * 60 * 1000;

export type ReplyExtras = { messages: LineMessageObject[]; buttons: Button[] };

type Queued = ReplyExtras & { queuedAt: number };

const queued = new Map<string, Queued>();

function key(agentSlug: string, threadId: string): string {
  return `${agentSlug}\u0000${threadId}`;
}

/** Queue extras for the next reply; a second call in the same turn replaces the first. */
export function queueReplyExtras(
  agentSlug: string,
  threadId: string,
  extras: ReplyExtras,
  now: number = Date.now(),
): void {
  queued.set(key(agentSlug, threadId), { ...extras, queuedAt: now });
}

/** Take (and clear) what's queued for this chat, if it's still fresh. */
export function takeReplyExtras(
  agentSlug: string,
  threadId: string,
  now: number = Date.now(),
): ReplyExtras | null {
  const k = key(agentSlug, threadId);
  const entry = queued.get(k);
  if (!entry) return null;
  queued.delete(k);
  if (now - entry.queuedAt > REPLY_EXTRAS_TTL_MS) return null;
  return { messages: entry.messages, buttons: entry.buttons };
}

/** Test seam. */
export function resetReplyExtras(): void {
  queued.clear();
}
