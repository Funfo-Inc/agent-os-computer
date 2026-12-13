// Link buttons under a channel reply.
//
// Any tool on a channel turn can attach `{ label, url }` buttons to the reply
// (`attachReplyButtons`): the `reply_buttons` tool for links the model picks,
// `show_qr` for the sign-in links tools hand it, or any tool that builds a
// link at runtime. The URL then never has to travel through the model's text,
// so it can't be dropped, mistyped or garbled.
//
// The buttons are held per channel turn. On Lark the turn's live card
// (live-card.ts) takes them and draws them inside the answer. Everywhere else
// they are posted as ONE link-button card right under the turn's final
// answer. That needs to happen after core's channel renderer has posted the
// answer, and the renderer is an output processor that closes its queue and
// awaits every post on the final step-finish. Processors run one after
// another per chunk, so a processor appended directly after it sees that
// step-finish only once the answer is in the chat. `installReplyButtons`
// appends it by patching `AgentChannels.getOutputProcessors` (the class itself
// is not exported).
//
// Link buttons only open a URL. A click never calls back into the agent, so
// unlike approval cards they are safe in a group — see patchLarkCardMarkdown,
// which lets link-only cards through and keeps every other card as text.

import { AgentChannels } from "@mastra/core/channels";

import { settleAckAtTurnEnd } from "./channel-ack.js";
import { larkButtonsCard } from "./lark-card.js";

export type ReplyButton = { label: string; url: string };

/** Per turn, across every tool that attaches. */
export const MAX_REPLY_BUTTONS = 5;
export const MAX_REPLY_BUTTON_LABEL = 40;

/** Core's request-context key for the turn's render context (chatThread, adapter, …). */
const RENDER_CONTEXT_KEY = "__mastra_chat_channel_render";

type ContextReader = { get?: (key: string) => unknown } | null | undefined;

export type ChannelTurn = {
  platform: string;
  threadId: string;
  messageId: string | null;
  isDM: boolean;
  userId: string | null;
};

/**
 * The turn's `channel` request-context entry (set by core for every inbound
 * channel message), or null off a channel. Read directly: the prompt-block
 * reader drops `threadId`/`messageId`, which are what identify the turn.
 */
export function channelTurn(requestContext: ContextReader): ChannelTurn | null {
  const raw = requestContext?.get?.("channel");
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
  const platform = str(record.platform);
  const threadId = str(record.threadId);
  if (!platform || !threadId) return null;
  return {
    platform,
    threadId,
    messageId: str(record.messageId),
    isDM: record.isDM === true,
    userId: str(record.userId),
  };
}

/**
 * One key per turn: the inbound message that started it. A DM sent mid-run is
 * delivered into the running turn and keeps that turn's request context, so
 * its buttons still land under the same reply.
 */
function turnKey(turn: ChannelTurn): string {
  return `${turn.platform}:${turn.threadId}:${turn.messageId ?? "-"}`;
}

/** The current channel turn's key, or null off a channel. */
export function channelTurnKey(requestContext: ContextReader): string | null {
  const turn = channelTurn(requestContext);
  return turn ? turnKey(turn) : null;
}

/**
 * A clean button, or the reason it was refused. Only http(s) without embedded
 * credentials (the same rule the Lark adapter applies before rendering); the
 * label is trimmed to one line and capped.
 */
export function normalizeReplyButton(input: { label?: unknown; url?: unknown }): ReplyButton | { error: string } {
  const label = typeof input.label === "string" ? input.label.replace(/\s+/g, " ").trim() : "";
  if (!label) return { error: "a button needs a label" };
  const raw = typeof input.url === "string" ? input.url.trim() : "";
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { error: `"${raw.slice(0, 80)}" is not a full URL` };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return { error: `${url.protocol} links can't be buttons — only http(s)` };
  if (url.username || url.password) return { error: "links with a username or password in them can't be buttons" };
  return {
    label: label.length > MAX_REPLY_BUTTON_LABEL ? `${label.slice(0, MAX_REPLY_BUTTON_LABEL - 1)}…` : label,
    url: url.href,
  };
}

type Pending = { buttons: ReplyButton[]; at: number };
const pending = new Map<string, Pending>();
/** A turn that never reaches its final step (crash, lost stream) must not leak its entry forever. */
const PENDING_TTL_MS = 6 * 60 * 60 * 1000;

function sweep(now: number): void {
  for (const [key, entry] of pending) {
    if (now - entry.at > PENDING_TTL_MS) pending.delete(key);
  }
}

export type AttachResult = {
  attached: ReplyButton[];
  /** Over the per-turn cap, or already attached (same URL). */
  skipped: ReplyButton[];
};

/**
 * Queue buttons for the current channel turn's reply. Returns null when the
 * run is not a channel turn (nothing would ever post them). Duplicate URLs
 * are attached once; past MAX_REPLY_BUTTONS the rest are skipped.
 */
export function attachReplyButtons(requestContext: ContextReader, buttons: ReplyButton[]): AttachResult | null {
  const turn = channelTurn(requestContext);
  if (!turn) return null;
  const now = Date.now();
  if (pending.size > 256) sweep(now);
  const key = turnKey(turn);
  const entry = pending.get(key) ?? { buttons: [], at: now };
  const attached: ReplyButton[] = [];
  const skipped: ReplyButton[] = [];
  for (const button of buttons) {
    if (entry.buttons.some((b) => b.url === button.url) || entry.buttons.length >= MAX_REPLY_BUTTONS) {
      skipped.push(button);
      continue;
    }
    entry.buttons.push(button);
    attached.push(button);
  }
  entry.at = now;
  pending.set(key, entry);
  return { attached, skipped };
}

/** Remove and return the turn's queued buttons. */
export function takeReplyButtons(requestContext: ContextReader): ReplyButton[] {
  const turn = channelTurn(requestContext);
  if (!turn) return [];
  const key = turnKey(turn);
  const entry = pending.get(key);
  pending.delete(key);
  return entry?.buttons ?? [];
}

/** Test hook. */
export function __clearReplyButtons(): void {
  pending.clear();
}

/**
 * The chat-SDK card every adapter renders natively (Slack as URL buttons,
 * Teams as OpenUrl actions), plus the native Lark card with one full-width
 * button per row, which the Lark adapter sends instead (lark-card.ts). The
 * fallback text (LINE's whole message) keeps each URL readable and clickable
 * where cards don't render.
 */
export function replyButtonsMessage(buttons: ReplyButton[], note?: string | null): {
  card: Record<string, unknown>;
  fallbackText: string;
  larkCard: Record<string, unknown>;
} {
  const children: Record<string, unknown>[] = [];
  if (note) children.push({ type: "text", content: note });
  const linkButtons = buttons.map((b, i) => ({
    type: "link-button",
    label: b.label,
    url: b.url,
    ...(i === 0 ? { style: "primary" } : {}),
  }));
  // One row of buttons squeezes rather than wraps: five side by side all
  // rendered as "Open ···" in Lark's own renderer. Two short labels fit;
  // anything more gets one row per button (each `actions` becomes its own row
  // in every adapter).
  if (sideBySide(buttons)) children.push({ type: "actions", children: linkButtons });
  else for (const b of linkButtons) children.push({ type: "actions", children: [b] });
  const lines = buttons.map((b) => `${b.label}: ${b.url}`);
  return {
    card: { type: "card", children },
    fallbackText: [note, ...lines].filter(Boolean).join("\n"),
    larkCard: larkButtonsCard(buttons, note),
  };
}

/** Short enough to share one row without a label being cut off. */
const SIDE_BY_SIDE_MAX = 2;
const SIDE_BY_SIDE_LABEL = 16;

function sideBySide(buttons: ReplyButton[]): boolean {
  return buttons.length <= SIDE_BY_SIDE_MAX && buttons.every((b) => [...b.label].length <= SIDE_BY_SIDE_LABEL);
}

type RenderContext = {
  adapter?: unknown;
  chatThread?: { post?: (message: unknown) => Promise<unknown> };
  platform?: string;
};

/**
 * The turn is over: take the "working on it" reaction off the message that
 * started it, in case nothing was posted to take it off (channel-ack.ts).
 */
function settleTurnAck(requestContext: ContextReader): void {
  const turn = channelTurn(requestContext);
  if (!turn) return;
  const render = requestContext?.get?.(RENDER_CONTEXT_KEY) as RenderContext | undefined;
  settleAckAtTurnEnd(render?.adapter, { threadId: turn.threadId, messageId: turn.messageId, isDM: turn.isDM });
}

type OutputPart = { type?: string; payload?: { stepResult?: { isContinued?: unknown } } };

/** The final step of the turn: what core's renderer closes its queue on. */
export function isFinalStep(part: OutputPart): boolean {
  return part.type === "step-finish" && part.payload?.stepResult?.isContinued !== true;
}

/**
 * Posts the turn's queued buttons under its final answer. Placed directly
 * after core's channel renderer (see the header): by the time this sees the
 * final step-finish, the renderer has posted the answer. A turn that errors
 * or is stopped drops its buttons — the links belonged to that answer.
 */
export class ReplyButtonsProcessor {
  readonly id = "agent-os-reply-buttons";

  async processOutputStream(args: { part: OutputPart; requestContext?: ContextReader }): Promise<OutputPart> {
    const { part, requestContext } = args;
    if (part?.type === "error" || part?.type === "abort") {
      takeReplyButtons(requestContext);
      settleTurnAck(requestContext);
      return part;
    }
    if (!part || !isFinalStep(part)) return part;
    // Core's renderer has posted the answer by now, if there was one.
    settleTurnAck(requestContext);
    const buttons = takeReplyButtons(requestContext);
    if (buttons.length === 0) return part;
    const render = requestContext?.get?.(RENDER_CONTEXT_KEY) as RenderContext | undefined;
    if (typeof render?.chatThread?.post !== "function") return part;
    try {
      await render.chatThread.post(replyButtonsMessage(buttons));
    } catch (err) {
      console.warn(
        `[reply-buttons] post_failed platform=${render.platform ?? "?"} buttons=${buttons.length} reason=${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
    return part;
  }
}

type GetOutputProcessors = (this: unknown, ...args: unknown[]) => unknown;

/** Marks the prototype, not the function: live-card.ts wraps the method again. */
const INSTALLED = Symbol.for("agent-os.replyButtons.installed");

/**
 * Append ReplyButtonsProcessor right after core's channel renderer on every
 * AgentChannels. Patched on the prototype (like channel-dispatch.ts) so every
 * instance is covered. Idempotent; if core renames the method this logs and
 * buttons simply never post.
 */
export function installReplyButtons(): void {
  const proto = AgentChannels.prototype as unknown as Record<string | symbol, unknown>;
  const original = proto.getOutputProcessors as GetOutputProcessors | undefined;
  if (typeof original !== "function") {
    console.error("[reply-buttons] AgentChannels.getOutputProcessors not found; reply buttons will not post");
    return;
  }
  if (proto[INSTALLED]) return;
  proto[INSTALLED] = true;
  proto.getOutputProcessors = function (this: unknown, ...args: unknown[]) {
    const processors = original.apply(this, args);
    // Empty when the agent configured its own renderer: nothing to sit behind.
    if (!Array.isArray(processors) || processors.length === 0) return processors;
    return [...processors, new ReplyButtonsProcessor()];
  } satisfies GetOutputProcessors;
}
