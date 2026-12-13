// LINE Messaging API adapter for the Chat SDK (per-agent channel, like the
// Lark adapter — but webhook-based instead of WebSocket, so it is
// scale-to-zero friendly and needs no always-on pin).
//
// Transport model: LINE POSTs signed webhook events to the runtime's public
// URL (`/api/agents/<slug>/channels/line/webhook`, mounted in server.ts).
// `handleWebhook` verifies the `x-line-signature` HMAC over the RAW body
// bytes — deliberately before any JSON parsing, so middleware can never
// invalidate the signature — then feeds each message event into the Chat SDK
// pipeline (`chat.processMessage`). The SDK's message-id dedupe absorbs
// LINE's webhook redelivery (same message id on retry); a small LRU on
// `webhookEventId` here is the second layer for anything else.
//
// Platform constraints that shape this adapter:
//   * No markdown rendering → outbound text is rendered to plain text
//     (tables become ASCII, code blocks keep their raw contents).
//   * 5000-char text limit, ≤5 messages per API call → chunking.
//   * No message editing → `editMessage` throws; the SDK's edit-based
//     streaming degrades to buffered post automatically. `stream` is omitted.
//   * Reply tokens are single-use and LINE accepts them for about a minute,
//     with no way to extend that. A reply is free and a push counts against
//     the monthly allowance. Core posts at every step of a turn (text before a
//     tool call, then the answer), so everything a turn says is held and goes
//     out as ONE reply when the turn ends (`holdReplies`), or just before the
//     token's window closes. Whatever doesn't fit in that reply, or comes
//     after it, is pushed.
//   * No reactions API for bots → the "working on it" ack is the native
//     chat-loading animation (`startTyping`), not an emoji.
//   * Groups (and the older multi-person "rooms") only when the owner switched
//     group replies on (`groups`), and then the agent answers only an
//     @-mention of itself (`mention.mentionees[].isSelf`). LINE sends the bot
//     every group message and has no API to read them later, so each one is
//     kept in the group's log (line-group-log.ts) and the next mention gets
//     them as context (line-group-thread.ts). A group's thread id is
//     `line:<group id>`: LINE's ids say what they are (U… a person, C… a
//     group, R… a room), and a push takes any of them as `to`. Group turns are
//     visitor turns whoever writes (visitor-turn.ts), and skip the pairing
//     gate: a group member's user id is only there when they consented, so
//     there may be nobody to pair. No typing animation: LINE has none for
//     groups.
//   * An `unsend` event removes the message from the agent's files, Drive and
//     memory (line-unsend.ts): LINE asks bots to make it unviewable.
//   * A `postback` (a button tap that sends data, or a date/time pick) reaches
//     the agent as `[Tapped: <data>]` / `[Picked: …]`, through the same
//     pipeline, pairing gate and visitor rules as a typed message. Rich menu
//     tab switches are LINE's own business and are skipped.
//   * `line_reply_buttons` can queue tap buttons and extra message objects for
//     the next reply in a chat (line-reply-extras.ts); `postMessage` adds them.
//
// Credentials are PER-AGENT env vars (`LINE_CHANNEL_SECRET__<SLUG>` /
// `LINE_CHANNEL_ACCESS_TOKEN__<SLUG>`, secrets.ts `line` namespace). Values
// are read live from `process.env` on every call — key NAMES are fixed at
// construction — so a re-paste/secret patch applies without an agent rebuild.

import { createHmac, timingSafeEqual } from "node:crypto";

import type { ChannelHandler, ChannelHandlers } from "@mastra/core/channels";
import {
  Message,
  parseMarkdown,
  tableToAscii,
  toPlainText,
} from "chat";
import type {
  Adapter,
  AdapterPostableMessage,
  Attachment,
  ChatInstance,
  FetchOptions,
  FetchResult,
  FormattedContent,
  RawMessage,
  ThreadInfo,
  WebhookOptions,
} from "chat";

import { agentActivity } from "./agent-activity.js";
import { durableLinkSuffix, uploadChannelMedia } from "./channel-media.js";
import { onChannelTurnEnd } from "./channel-turn-end.js";
import { LINE_API, LineSendError, lineSend } from "./line-api.js";
import { noteLineCountedSend } from "./line-quota.js";
import { postbackText, withQuickReply, type LineMessageObject } from "./line-messages.js";
import type { LineGroupLog } from "./line-group-log.js";
import { takeReplyExtras } from "./line-reply-extras.js";
import { rememberDriveCopy } from "./line-unsend.js";
import {
  INLINE_MIME_TYPES,
  MIME_EXTENSIONS,
  sanitizeFilename,
  saveInboundFile,
} from "./inbound-files.js";
import {
  createInlineBudget,
  fitInlineImage,
  inlineImageNoteSuffix,
  type FittedInlineImage,
} from "./inline-image-fit.js";
import type { HydratableMessage } from "./lark-attachments.js";
import {
  outboundFileBuffer,
  outboundMimeType,
  type OutboundFile,
} from "./outbound-files.js";
import type { LineFollowerEvent, LineFollowerRecorder } from "./line-followers.js";
import { appendToMessage } from "./message-text.js";
import { describeAudio, isAudioMimeType } from "./voice-transcribe.js";

const LINE_DATA_API = "https://api-data.line.me";

// LINE rejects text messages over 5000 chars and calls with more than 5
// message objects.
const TEXT_LIMIT = 5000;
const MESSAGES_PER_CALL = 5;
// LINE accepts a reply token "within one minute after receiving the webhook".
// Ten seconds short of that leaves room for the call itself; a token that has
// expired anyway just falls through to a push.
const REPLY_TOKEN_MAX_AGE_MS = 50_000;
// Core renders a run from its own copy of the stream, so the turn's last post
// can arrive just after the turn has ended. A quiet spell this long catches it.
const TURN_END_SETTLE_MS = 1_500;
// `settleHeld`: how long a step waits for a picture still uploading, and how often it looks.
const SETTLE_HELD_MAX_MS = 10_000;
const SETTLE_HELD_POLL_MS = 25;
/** Chats whose last send is remembered (`sentSince`); the quietest goes first. */
const LAST_SENT_CAP = 2_000;
// A held reply goes out at the latest this long before REPLY_TOKEN_MAX_AGE_MS,
// so the reply call itself still lands inside it.
const HOLD_DEADLINE_MARGIN_MS = 1_000;
const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;
// LINE image messages accept only JPEG/PNG originals up to 10MB; anything
// else (or larger) goes out as a text message carrying the download link.
const LINE_IMAGE_MIME_TYPES = new Set(["image/png", "image/jpeg"]);
const LINE_IMAGE_MAX_BYTES = 10 * 1024 * 1024;
// The preview image an image message names is capped at 1MB.
const LINE_IMAGE_PREVIEW_MAX_BYTES = 1024 * 1024;
const PROFILE_CACHE_TTL_MS = 10 * 60 * 1000;
const EVENT_LRU_SIZE = 256;

/**
 * The LINE chat a thread is: a person's user id for a 1-on-1 chat, a group or
 * room id for a group.
 */
export type LineThreadId = { chatId: string };

/**
 * Message objects `postMessage` sends (`/v2/bot/message/reply|push`): text and
 * images it builds itself, plus whatever `line_reply_buttons` queued.
 */
type LineOutboundMessage = LineMessageObject;

type LineEventSource = { type?: string; userId?: string; groupId?: string; roomId?: string };

/** One @-mention in a text message; `isSelf` is a mention of this bot. */
type LineMentionee = { index?: number; length?: number; type?: string; userId?: string; isSelf?: boolean };

type LineMessagePayload = {
  id?: string;
  type?: string;
  text?: string;
  fileName?: string;
  fileSize?: number;
  /** Audio/video clip length in MILLISECONDS (LINE sends it on voice notes). */
  duration?: number;
  title?: string;
  address?: string;
  latitude?: number;
  longitude?: number;
  /** On a text message that @-mentions someone. */
  mention?: { mentionees?: LineMentionee[] };
};

export type LineWebhookEvent = {
  type?: string;
  webhookEventId?: string;
  timestamp?: number;
  replyToken?: string;
  source?: LineEventSource;
  message?: LineMessagePayload;
  /** On `unsend`: which message the person took back. */
  unsend?: { messageId?: string };
  /** On `postback`: what the tapped button carried, and a date/time pick. */
  postback?: {
    data?: string;
    params?: { date?: string; time?: string; datetime?: string; newRichMenuAliasId?: string };
  };
};

export type LineAdapterConfig = {
  agentSlug: string;
  /** Env var NAMES (not values) holding the channel credentials. */
  envKeys: { channelSecret: string; accessToken: string };
  /** Bot display name (the agent's name). */
  userName: string;
  /**
   * Sink for follower observations (line-followers.ts). Optional so the
   * adapter stays constructible without a control plane — omitted, the roster
   * simply isn't kept and outbound follower pushes have nobody to address.
   */
  recordFollower?: LineFollowerRecorder;
  /**
   * Removes an unsent message from the agent's files, Drive and memory
   * (line-unsend.ts). Optional for the same reason as `recordFollower`.
   */
  forgetUnsent?: (input: { chatId: string; messageId: string; unsentAt: number }) => Promise<unknown>;
  /**
   * Answer @-mentions in LINE groups the account is in (the owner's "Answer in
   * groups" switch). Off: group events are ignored, as they always were.
   */
  groups?: boolean;
  /** Where group messages wait for the next mention (line-group-log.ts). Needed for `groups`. */
  groupLog?: LineGroupLog;
  /**
   * Whether this customer is handed to staff right now (line-pause.ts). A turn
   * that STARTED while they were (`beginTurn`) sends nothing and shows no
   * typing, unless the agent takes the chat back during it. Optional: omitted,
   * every turn sends.
   */
  handedToStaff?: (lineUserId: string) => boolean;
  /** A quiet turn wrote something, and it was not sent (line-pause.ts). */
  onUnsent?: (input: { lineUserId: string; threadId: string }) => void;
};

/** LINE's ids say what they are: U… a person, C… a group, R… a room. */
export function isLineGroupChatId(chatId: string): boolean {
  return /^[CR]/.test(chatId);
}

/** The group or room a webhook event came from; null for a 1-on-1 chat. */
function groupChatIdOf(source: LineEventSource | undefined): string | null {
  if (source?.type === "group") return source.groupId ?? null;
  if (source?.type === "room") return source.roomId ?? null;
  return null;
}

/** Whether a message @-mentions this bot (`@All` doesn't count). */
export function mentionsSelf(payload: LineMessagePayload | undefined): boolean {
  return (payload?.mention?.mentionees ?? []).some((mentionee) => mentionee.isSelf === true);
}

/**
 * The text without the bot's own @-mention, as Lark sends it: the mention is
 * what made this a message for the agent, and the channel context says so.
 * Spans are cut only where they read as an @-name, so a wrong index can't eat
 * the message.
 */
export function withoutSelfMention(text: string, payload: LineMessagePayload | undefined): string {
  const spans = (payload?.mention?.mentionees ?? [])
    .filter((m) => m.isSelf === true && Number.isInteger(m.index) && Number.isInteger(m.length) && m.length! > 0)
    .sort((a, b) => b.index! - a.index!);
  let out = text;
  for (const span of spans) {
    const start = span.index!;
    const end = start + span.length!;
    if (start < 0 || end > out.length || out[start] !== "@") continue;
    out = `${out.slice(0, start)}${out.slice(end)}`;
  }
  out = out.replace(/[ \t\u3000]{2,}/g, " ").trim();
  return out || text.trim();
}

/** What a group message adds to the group's log: its text, or a short note for anything else. */
export function groupLogText(payload: LineMessagePayload): string {
  if (payload.type === "image") return "[photo]";
  return inboundText(payload).trim() || `[${payload.type ?? "message"}]`;
}

/**
 * Env var names holding an agent's LINE channel credentials. Same slug→suffix
 * transform as `larkSecretKeys` (channels.ts) so the keys satisfy the env-key
 * grammar in secrets.ts.
 */
export function lineSecretKeys(agentSlug: string): {
  channelSecret: string;
  accessToken: string;
} {
  const suffix = agentSlug.toUpperCase().replace(/[^A-Z0-9]+/g, "_");
  return {
    channelSecret: `LINE_CHANNEL_SECRET__${suffix}`,
    accessToken: `LINE_CHANNEL_ACCESS_TOKEN__${suffix}`,
  };
}

export type LineBotInfo = {
  userId: string;
  basicId: string;
  displayName: string;
  pictureUrl: string | null;
};

/** `GET /v2/bot/info` — used by the register flow to validate a pasted token. */
export async function fetchLineBotInfo(accessToken: string): Promise<LineBotInfo> {
  const response = await fetch(`${LINE_API}/v2/bot/info`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const body = (await response.json().catch(() => null)) as {
    userId?: unknown;
    basicId?: unknown;
    displayName?: unknown;
    pictureUrl?: unknown;
    message?: unknown;
  } | null;
  if (!response.ok || typeof body?.userId !== "string") {
    const detail = typeof body?.message === "string" ? body.message : `HTTP ${response.status}`;
    throw new Error(`LINE rejected the channel access token: ${detail}`);
  }
  return {
    userId: body.userId,
    basicId: typeof body.basicId === "string" ? body.basicId : "",
    displayName: typeof body.displayName === "string" ? body.displayName : "",
    pictureUrl: typeof body.pictureUrl === "string" ? body.pictureUrl : null,
  };
}

/**
 * `PUT /v2/bot/channel/webhook/endpoint` — point the LINE channel at this
 * runtime's webhook URL so the operator doesn't have to paste it manually.
 * (Enabling webhook *use* and redelivery remain manual console switches —
 * LINE exposes no API for those.)
 */
export async function setLineWebhookEndpoint(
  accessToken: string,
  endpoint: string,
): Promise<void> {
  const response = await fetch(`${LINE_API}/v2/bot/channel/webhook/endpoint`, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ endpoint }),
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { message?: unknown } | null;
    const detail = typeof body?.message === "string" ? body.message : `HTTP ${response.status}`;
    throw new Error(`could not set the LINE webhook endpoint: ${detail}`);
  }
}

/**
 * Split text into ≤`limit`-char chunks, preferring newline boundaries so a
 * long answer doesn't break mid-sentence. Exported for tests.
 */
export function chunkLineText(text: string, limit: number = TEXT_LIMIT): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (trimmed.length <= limit) return [trimmed];
  const chunks: string[] = [];
  let rest = trimmed;
  while (rest.length > limit) {
    const window = rest.slice(0, limit);
    const cut = window.lastIndexOf("\n") > limit / 2 ? window.lastIndexOf("\n") : limit;
    chunks.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  if (rest) chunks.push(rest);
  return chunks;
}

const isPlainText = (message: LineOutboundMessage): message is { type: "text"; text: string } =>
  message.type === "text" && typeof message.text === "string" && Object.keys(message).length === 2;

/**
 * Fit a turn's messages into one call where they can. Up to five go as they
 * are; past five, neighbouring plain text messages are joined (blank line
 * between) while the result stays within LINE's text limit. Whatever is
 * still past five goes out as pushes.
 */
export function packLineMessages(
  messages: LineOutboundMessage[],
  limit: number = MESSAGES_PER_CALL,
): LineOutboundMessage[] {
  if (messages.length <= limit) return messages;
  const packed: LineOutboundMessage[] = [];
  for (const message of messages) {
    const previous = packed[packed.length - 1];
    if (previous && isPlainText(previous) && isPlainText(message)) {
      const joined = `${previous.text}\n\n${message.text}`;
      if (joined.length <= TEXT_LIMIT) {
        packed[packed.length - 1] = { type: "text", text: joined };
        continue;
      }
    }
    packed.push(message);
  }
  return packed;
}

/**
 * Render an mdast tree to LINE-displayable plain text: tables become ASCII
 * blocks, code blocks keep their raw contents, everything else is stripped to
 * plain text. Exported for tests.
 */
export function renderAstForLine(ast: FormattedContent): string {
  const parts: string[] = [];
  for (const node of ast.children ?? []) {
    if (node.type === "code") {
      const value = (node as { value?: string }).value ?? "";
      if (value.trim()) parts.push(value);
      continue;
    }
    if (node.type === "table") {
      parts.push(tableToAscii(node as Parameters<typeof tableToAscii>[0]));
      continue;
    }
    const text = toPlainText({ type: "root", children: [node] } as FormattedContent);
    if (text.trim()) parts.push(text.trim());
  }
  return parts.join("\n\n");
}

/** Render markdown to LINE-displayable plain text. Exported for tests. */
export function renderMarkdownForLine(markdown: string): string {
  return renderAstForLine(parseMarkdown(markdown));
}

/**
 * Best-effort fallback text for a card (LINE has no interactive cards in this
 * adapter): collect the human-readable string fields recursively. Approval
 * cards therefore render as inert text — the run stays suspended and is
 * approved from the web app, by design (LINE must NOT auto-approve). Shared
 * with the iMessage adapter, which has no card surface either.
 */
export function cardFallbackText(card: unknown): string {
  const lines: string[] = [];
  const visit = (value: unknown): void => {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) {
      for (const entry of value) visit(entry);
      return;
    }
    const record = value as Record<string, unknown>;
    // `content` is the chat SDK's CardText payload field — without it every
    // Mastra-built card (tool progress, approval prompts) collected nothing
    // and rendered as the literal "[card]".
    for (const key of ["title", "subtitle", "content", "text", "label", "description", "value"]) {
      const field = record[key];
      if (typeof field === "string" && field.trim()) lines.push(field.trim());
    }
    for (const [key, child] of Object.entries(record)) {
      if (key === "title" || key === "text" || key === "label" || key === "description") continue;
      if (child && typeof child === "object") visit(child);
    }
  };
  visit(card);
  return [...new Set(lines)].join("\n");
}

/** Signature check: base64(HMAC-SHA256(secret, rawBody)). Exported for tests. */
export function verifyLineSignature(
  rawBody: string,
  signature: string,
  channelSecret: string,
): boolean {
  const expected = createHmac("sha256", channelSecret).update(rawBody, "utf8").digest();
  let given: Buffer;
  try {
    given = Buffer.from(signature, "base64");
  } catch {
    return false;
  }
  return given.length === expected.length && timingSafeEqual(given, expected);
}

type ReplyTokenState = { token: string; receivedAt: number; used: boolean };
/** What one turn has said so far, waiting to go out as one reply (`holdReplies`). */
type HeldReply = {
  threadId: string;
  messages: LineOutboundMessage[];
  /** Which of `messages` are the agent's own words, not pictures or file links (`dropHeldText`). */
  words: Set<LineOutboundMessage>;
  /**
   * Words dropped because the customer wrote again before they went out
   * (`dropHeldText`). They go after all if the turn ends without new words,
   * so the customer is never left with nothing.
   */
  dropped: LineOutboundMessage[];
  /** The turns (by inbound message id) whose end lets the reply go. */
  watching: Map<string, () => void>;
  /** Posts still being built (media uploads) that belong in this reply. */
  inFlight: number;
  turnEnded: boolean;
  settleTimer: ReturnType<typeof setTimeout> | null;
  deadlineTimer: ReturnType<typeof setTimeout> | null;
  /** Resolves once the reply is sent (or there was nothing to send). */
  done: Promise<void>;
  markDone: () => void;
};
type ProfileState = { name: string; avatarUrl: string | null; fetchedAt: number };

export class LineAdapter implements Adapter<LineThreadId, LineWebhookEvent> {
  readonly name = "line";
  readonly userName: string;
  /** Per-channel lock: one agent turn at a time per LINE chat. */
  readonly lockScope = "channel" as const;

  private readonly agentSlug: string;
  private readonly envKeys: LineAdapterConfig["envKeys"];
  private readonly recordFollower: LineFollowerRecorder | null;
  private readonly forgetUnsent: LineAdapterConfig["forgetUnsent"] | null;
  private readonly groups: boolean;
  private readonly groupLog: LineGroupLog | null;
  private readonly handedToStaff: LineAdapterConfig["handedToStaff"] | null;
  private readonly onUnsent: LineAdapterConfig["onUnsent"] | null;
  /** Customers whose current turn started while they were with staff. */
  private readonly quietTurns = new Set<string>();
  private chat: ChatInstance | null = null;
  private readonly replyTokens = new Map<string, ReplyTokenState>();
  private readonly held = new Map<string, HeldReply>();
  /** When something last went out to each chat (`sentSince`). */
  private readonly lastSentAt = new Map<string, number>();
  private readonly profiles = new Map<string, ProfileState>();
  private readonly seenEventIds: string[] = [];
  private readonly seenEventSet = new Set<string>();
  private warnedGroupsOff = false;

  constructor(config: LineAdapterConfig) {
    this.agentSlug = config.agentSlug;
    this.envKeys = config.envKeys;
    this.userName = config.userName;
    this.recordFollower = config.recordFollower ?? null;
    this.forgetUnsent = config.forgetUnsent ?? null;
    this.groupLog = config.groupLog ?? null;
    this.groups = config.groups === true && this.groupLog !== null;
    this.handedToStaff = config.handedToStaff ?? null;
    this.onUnsent = config.onUnsent ?? null;
  }

  /**
   * A 1-on-1 message is about to reach the agent. Whether its turn stays quiet
   * is decided by the message that STARTS the turn, so the turn that hands a
   * customer to staff still sends its "staff will answer here", even when the
   * customer writes again while it runs: a message that joins a running turn
   * (its reply is still held) changes nothing. Called by the hand-over gate
   * (line-pause.ts) before the reply hold starts for this message. Groups are
   * never handed over.
   */
  beginTurn(threadId: string, quiet: boolean): void {
    const { chatId } = this.decodeThreadId(threadId);
    if (isLineGroupChatId(chatId)) return;
    if (this.held.has(chatId)) return;
    if (quiet) this.quietTurns.add(chatId);
    else this.quietTurns.delete(chatId);
  }

  /**
   * Throw away what the running turn has said and not yet sent: the turn
   * failed, and half an answer must not go out (line-turn-failure.ts). The
   * hold itself stays, and ends with the turn as usual.
   */
  dropHeld(threadId: string): void {
    const hold = this.held.get(this.decodeThreadId(threadId).chatId);
    if (!hold) return;
    hold.messages = [];
    hold.dropped = [];
  }

  /**
   * The customer wrote again while the running turn's reply was still held:
   * throw away what the agent has written so far, so it writes one reply that
   * answers everything (line-steer.ts). Pictures and file links stay. Returns
   * how many messages were dropped; they go after all if the turn ends with
   * nothing new to say.
   */
  dropHeldText(threadId: string): number {
    const hold = this.held.get(this.decodeThreadId(threadId).chatId);
    if (!hold) return 0;
    const words = hold.messages.filter((message) => hold.words.has(message));
    if (words.length === 0) return 0;
    hold.messages = hold.messages.filter((message) => !hold.words.has(message));
    hold.dropped = words;
    return words.length;
  }

  /**
   * Wait until no post for this chat's held reply is still being built (a
   * picture uploading), and a moment longer for the post queued behind it.
   * Core renders a turn's output to the chat on its own schedule, so a step
   * may start before the previous step's words reach the hold.
   */
  async settleHeld(threadId: string, maxWaitMs = SETTLE_HELD_MAX_MS): Promise<void> {
    const { chatId } = this.decodeThreadId(threadId);
    const deadline = Date.now() + maxWaitMs;
    let quiet = 0;
    while (quiet < 2 && Date.now() < deadline) {
      const hold = this.held.get(chatId);
      if (!hold) return;
      quiet = hold.inFlight === 0 ? quiet + 1 : 0;
      await new Promise((resolve) => setTimeout(resolve, SETTLE_HELD_POLL_MS));
    }
  }

  /** When something last went out to this chat, or null if nothing has (since this computer started). */
  lastSentTime(threadId: string): number | null {
    return this.lastSentAt.get(this.decodeThreadId(threadId).chatId) ?? null;
  }

  /** Whether this chat's turn started with staff, so nothing it writes is sent anyway. */
  withStaff(threadId: string): boolean {
    return this.silenced(this.decodeThreadId(threadId).chatId);
  }

  /** Whether anything was sent to this chat at or after `since`. */
  sentSince(threadId: string, since: number): boolean {
    const at = this.lastSentAt.get(this.decodeThreadId(threadId).chatId);
    return at !== undefined && at >= since;
  }

  private noteSent(chatId: string): void {
    this.lastSentAt.delete(chatId);
    this.lastSentAt.set(chatId, Date.now());
    while (this.lastSentAt.size > LAST_SENT_CAP) {
      const oldest = this.lastSentAt.keys().next().value;
      if (oldest === undefined) break;
      this.lastSentAt.delete(oldest);
    }
  }

  /** This customer's turn started with staff, and the agent hasn't taken the chat back. */
  private silenced(chatId: string): boolean {
    if (!this.quietTurns.has(chatId)) return false;
    try {
      return this.handedToStaff?.(chatId) === true;
    } catch {
      return false;
    }
  }

  private accessToken(): string {
    const token = process.env[this.envKeys.accessToken];
    if (!token) {
      throw new Error(
        `LINE channel access token is not configured for agent ${this.agentSlug}`,
      );
    }
    return token;
  }

  async initialize(chat: ChatInstance): Promise<void> {
    // Webhook transport: nothing to open. Just keep the Chat instance so
    // handleWebhook can feed events into the pipeline.
    this.chat = chat;
  }

  encodeThreadId(platformData: LineThreadId): string {
    return `line:${platformData.chatId}`;
  }

  decodeThreadId(threadId: string): LineThreadId {
    return { chatId: threadId.replace(/^line:/, "") };
  }

  channelIdFromThreadId(threadId: string): string {
    // A LINE chat, 1-on-1 or group, has no threads inside it: the chat IS the channel.
    return threadId;
  }

  isDM(threadId: string): boolean {
    return !isLineGroupChatId(this.decodeThreadId(threadId).chatId);
  }

  async openDM(userId: string): Promise<string> {
    return this.encodeThreadId({ chatId: userId });
  }

  async handleWebhook(request: Request, options?: WebhookOptions): Promise<Response> {
    const channelSecret = process.env[this.envKeys.channelSecret];
    if (!channelSecret) {
      return jsonResponse({ error: "line channel is not configured" }, 503);
    }

    // Read the RAW body and verify the HMAC over those exact bytes before any
    // JSON parsing — a parsed-then-restringified body would not round-trip.
    const rawBody = await request.text();
    const signature = request.headers.get("x-line-signature");
    if (!signature || !verifyLineSignature(rawBody, signature, channelSecret)) {
      return jsonResponse({ error: "invalid signature" }, 401);
    }

    const body = safeJsonParse(rawBody) as { events?: unknown } | null;
    // The console's "Verify" button sends an empty events array — must 200.
    const events = Array.isArray(body?.events) ? (body.events as LineWebhookEvent[]) : [];

    for (const event of events) {
      if (!event || typeof event !== "object") continue;
      if (event.webhookEventId && this.alreadySeen(event.webhookEventId)) continue;

      const sourceUserId =
        event.source?.type === "user" ? (event.source.userId ?? null) : null;
      const groupChatId = groupChatIdOf(event.source);

      // Keep the follower roster BEFORE the DM pairing gate downstream: adding
      // the Official Account is consent to hear from it, even for someone the
      // `paired` policy will not let talk TO the agent. This is what makes
      // outbound `line_push` possible at all.
      if (sourceUserId && isFollowerEvent(event.type)) {
        this.observeFollower(event.type, sourceUserId, options);
      }

      if (groupChatId) {
        await this.handleGroupEvent(event, groupChatId, options);
        continue;
      }

      if (event.type === "unsend") {
        const messageId = event.unsend?.messageId;
        if (sourceUserId && messageId) {
          this.observeUnsend(sourceUserId, messageId, event.timestamp ?? Date.now(), options);
        }
        continue;
      }

      // A button tap that sends data becomes a message the agent reads, so it
      // goes through the same pairing gate and visitor rules as typing.
      const inbound = event.type === "postback" ? postbackAsMessage(event) : event;
      if (!inbound || inbound.type !== "message" || !inbound.message) continue;
      if (!sourceUserId) continue; // no chat we know how to answer

      await this.dispatch(sourceUserId, inbound, options);
    }

    return jsonResponse({}, 200);
  }

  /** Hand one message for the agent to the pipeline, keeping its reply token. */
  private async dispatch(chatId: string, inbound: LineWebhookEvent, options?: WebhookOptions): Promise<void> {
    if (inbound.replyToken) {
      this.replyTokens.set(chatId, {
        token: inbound.replyToken,
        receivedAt: Date.now(),
        used: false,
      });
    }
    const chat = this.chat;
    if (!chat) return;
    // Lazy factory so the (async) profile lookup happens off the ack path;
    // `options.waitUntil` (from the server route) backgrounds the pipeline
    // so this loop — and the 200 to LINE — never waits for the agent turn.
    await chat.processMessage(this, this.encodeThreadId({ chatId }), () => this.buildMessage(inbound), options);
  }

  /**
   * An event from a group or room the account is in. With group replies off,
   * nothing is kept and nothing is answered, as before they existed. With them
   * on, every message goes into the group's log, and only an @-mention of the
   * agent (or a tap on one of its buttons) starts a turn.
   */
  private async handleGroupEvent(
    event: LineWebhookEvent,
    chatId: string,
    options?: WebhookOptions,
  ): Promise<void> {
    const log = this.groupLog;
    // Removed from the group: nothing of it is kept, whatever the setting.
    if (event.type === "leave") {
      if (log) this.background(log.forget(chatId), `log of ${chatId} not deleted`, options);
      return;
    }
    if (!this.groups || !log) {
      if (!this.warnedGroupsOff && (event.type === "message" || event.type === "postback")) {
        // Once per boot, not per message.
        this.warnedGroupsOff = true;
        console.warn(`[line] agent ${this.agentSlug}: ignoring a group message — group replies are off`);
      }
      return;
    }
    if (event.type === "unsend") {
      const messageId = event.unsend?.messageId;
      if (!messageId) return;
      this.background(log.remove(chatId, messageId), `unsent ${messageId} not removed from the log`, options);
      // A mention that reached the agent is in its memory and maybe its files.
      this.observeUnsend(chatId, messageId, event.timestamp ?? Date.now(), options);
      return;
    }
    const tapped = event.type === "postback";
    const inbound = tapped ? postbackAsMessage(event) : event;
    if (!inbound || inbound.type !== "message" || !inbound.message) return;
    if (!tapped) {
      const id = inbound.message.id ?? event.webhookEventId;
      if (id) {
        // Awaited: a mention right behind this message must find it in the log.
        await log
          .append(chatId, {
            id,
            at: event.timestamp ?? Date.now(),
            senderId: event.source?.userId ?? null,
            text: groupLogText(inbound.message),
          })
          .catch((err) => {
            console.warn(
              `[line] agent ${this.agentSlug}: group message not logged:`,
              err instanceof Error ? err.message : err,
            );
          });
      }
      if (!mentionsSelf(inbound.message)) return;
    }
    await this.dispatch(chatId, inbound, options);
  }

  /** Off the ack path, like the agent turn: LINE retries a webhook it doesn't get a fast 200 for. */
  private background(task: Promise<unknown>, failure: string, options?: WebhookOptions): void {
    const settled = task.catch((err) => {
      console.warn(`[line] agent ${this.agentSlug}: ${failure}:`, err instanceof Error ? err.message : err);
    });
    if (options?.waitUntil) options.waitUntil(settled);
  }

  /**
   * Record a follower observation off the ack path. Backgrounded through
   * `waitUntil` for the same reason the agent turn is: LINE retries a webhook
   * it doesn't get a fast 200 for, and a roster write is never worth risking
   * a redelivery over. Failures are swallowed by the recorder itself.
   */
  private observeFollower(
    event: LineFollowerEvent,
    lineUserId: string,
    options?: WebhookOptions,
  ): void {
    const record = this.recordFollower;
    if (!record) return;
    const task = (async () => {
      // An unfollowed user's profile is no longer readable, and the name we
      // already stored is the better record anyway.
      const profile = event === "unfollow" ? null : await this.profileFor(lineUserId);
      await record({
        agentSlug: this.agentSlug,
        lineUserId,
        displayName: profile?.name || null,
        event,
      });
    })().catch((err) => {
      console.warn(
        `[line] agent ${this.agentSlug}: follower ${event} not recorded:`,
        err instanceof Error ? err.message : err,
      );
    });
    if (options?.waitUntil) options.waitUntil(task);
  }

  /** Forget an unsent message off the ack path, like the roster write above. */
  private observeUnsend(
    chatId: string,
    messageId: string,
    unsentAt: number,
    options?: WebhookOptions,
  ): void {
    const forget = this.forgetUnsent;
    if (!forget) return;
    const task = forget({ chatId, messageId, unsentAt }).catch((err) => {
      console.warn(
        `[line] agent ${this.agentSlug}: unsent message ${messageId} not forgotten:`,
        err instanceof Error ? err.message : err,
      );
    });
    if (options?.waitUntil) options.waitUntil(task);
  }

  /**
   * Sync parse per the Adapter contract; the webhook path uses the async
   * `buildMessage` (profile lookup) instead.
   */
  parseMessage(raw: LineWebhookEvent): Message<LineWebhookEvent> {
    return this.toMessage(raw, null);
  }

  private async buildMessage(event: LineWebhookEvent): Promise<Message<LineWebhookEvent>> {
    const userId = event.source?.userId ?? "";
    const groupChatId = groupChatIdOf(event.source);
    const profile = userId ? await this.profileFor(userId, groupChatId) : null;
    return this.toMessage(event, profile);
  }

  private toMessage(
    event: LineWebhookEvent,
    profile: ProfileState | null,
  ): Message<LineWebhookEvent> {
    // In a group LINE names the sender only when they consented; empty then.
    const userId = event.source?.userId ?? "";
    const groupChatId = groupChatIdOf(event.source);
    const payload = event.message ?? {};
    const text = groupChatId ? withoutSelfMention(inboundText(payload), payload) : inboundText(payload);
    return new Message<LineWebhookEvent>({
      id: payload.id ?? event.webhookEventId ?? `line-${event.timestamp ?? Date.now()}`,
      threadId: this.encodeThreadId({ chatId: groupChatId ?? userId }),
      text,
      formatted: parseMarkdown(text),
      raw: event,
      // Only a mention of the agent (or a tap on its button) gets this far from a group.
      ...(groupChatId ? { isMention: true } : {}),
      author: {
        userId,
        // Empty when the profile is unavailable — downstream display code
        // falls back to its own labels instead of showing a raw U… id.
        userName: profile?.name ?? "",
        fullName: profile?.name ?? "",
        isBot: false,
        isMe: false,
      },
      metadata: {
        dateSent: event.timestamp ? new Date(event.timestamp) : new Date(),
        edited: false,
      },
      attachments: this.inboundAttachments(payload),
    });
  }

  private inboundAttachments(payload: LineMessagePayload): Attachment[] {
    const kind = payload.type;
    if (
      !payload.id ||
      (kind !== "image" && kind !== "video" && kind !== "audio" && kind !== "file")
    ) {
      return [];
    }
    const messageId = payload.id;
    return [
      {
        type: kind,
        name: payload.fileName,
        size: payload.fileSize,
        // `fetchMetadata` is string-valued, so the clip length rides as text
        // and is parsed back in hydrateInboundAttachments.
        fetchMetadata: {
          messageId,
          ...(typeof payload.duration === "number"
            ? { durationMs: String(payload.duration) }
            : {}),
        },
        fetchData: () => this.fetchMessageContent(messageId),
      },
    ];
  }

  /** Download an inbound resource (`GET api-data.line.me/…/content`). */
  private async fetchMessageContent(messageId: string): Promise<Buffer> {
    return (await this.fetchMessageContentWithMime(messageId)).bytes;
  }

  private async fetchMessageContentWithMime(
    messageId: string,
  ): Promise<{ bytes: Buffer; mimeType: string }> {
    const response = await fetch(`${LINE_DATA_API}/v2/bot/message/${messageId}/content`, {
      headers: { Authorization: `Bearer ${this.accessToken()}` },
    });
    if (!response.ok) {
      throw new Error(`LINE content download failed (HTTP ${response.status})`);
    }
    const declared = Number(response.headers.get("content-length") ?? 0);
    if (declared > MAX_ATTACHMENT_BYTES) {
      throw new Error(`LINE attachment exceeds the ${MAX_ATTACHMENT_BYTES / 1024 / 1024}MB cap`);
    }
    const data = Buffer.from(await response.arrayBuffer());
    if (data.length > MAX_ATTACHMENT_BYTES) {
      throw new Error(`LINE attachment exceeds the ${MAX_ATTACHMENT_BYTES / 1024 / 1024}MB cap`);
    }
    const mimeType =
      (response.headers.get("content-type") ?? "").split(";")[0]!.trim() ||
      "application/octet-stream";
    return { bytes: data, mimeType };
  }

  /**
   * Inbound attachment hydration (`hydrate` dep of channelMirrorHandlers,
   * mirroring lark-attachments.ts): download each inbound resource ONCE with
   * its real mime type, save the original bytes into the agent workspace
   * (`line-inbound/<messageId>/…`), pre-resolve `fetchData` so core's
   * multimodal inlining reuses the same bytes, and note the workspace path in
   * the message text. Without the disk copy the agent can SEE an image but
   * has no file to re-upload anywhere. Best-effort per attachment: a failed
   * download logs and leaves that attachment lazy, never blocks the message.
   *
   * The bytes `fetchData` hands back are capped (inline-image-fit.ts): an
   * oversized inline copy makes the whole inbound message fail to persist,
   * silently. The saved file and the Drive copy stay full-resolution, and an
   * image that can't be brought under the cap is dropped from the attachment
   * list so the message itself still survives.
   */
  async hydrateInboundAttachments(message: HydratableMessage): Promise<void> {
    const uninlinable = new Set<HydratableMessage["attachments"][number]>();
    // One budget for the whole message: LINE sends one image per webhook
    // today, so this is normally the entire allowance, but a message that
    // ever carries several must not multiply it (inline-image-fit.ts). The
    // mime type isn't known until each download lands, so the count is an
    // upper bound and a non-inline batch simply leaves it unspent.
    const budget = createInlineBudget(message.attachments.length);
    for (const attachment of message.attachments) {
      const meta = (
        attachment as { fetchMetadata?: { messageId?: string; durationMs?: string } }
      ).fetchMetadata;
      const messageId = meta?.messageId;
      if (!messageId) continue;
      const durationMs = Number(meta?.durationMs);
      try {
        const { bytes, mimeType } = await this.fetchMessageContentWithMime(messageId);
        attachment.mimeType = attachment.mimeType || mimeType;
        const ext = MIME_EXTENSIONS[mimeType] ?? "";
        const safeName = sanitizeFilename(
          attachment.name ?? `${attachment.type}${ext || `.${attachment.type}`}`,
        );
        const relPath = saveInboundFile(
          this.agentSlug,
          "line-inbound",
          messageId,
          safeName,
          bytes,
        );
        // Durable copy off the volume, registered as a Drive object
        // (best-effort, null on failure): the workspace file dies with the
        // runtime, the Drive copy does not. The sender id lets the control
        // plane land it in the paired member's Drive (else the workspace
        // owner's).
        const upload = await uploadChannelMedia(bytes, mimeType, {
          drive: {
            filename: safeName,
            agentSlug: this.agentSlug,
            channel: "line",
            lineUserId: message.author?.userId ?? null,
          },
        });
        // Where the Drive copy is, in case the person unsends the message.
        if (upload?.driveObjectId) rememberDriveCopy(this.agentSlug, messageId, upload.driveObjectId);
        // What the model reads. With a signed URL for the Drive copy it
        // fetches the original itself, through the same URL file part web
        // chat sends — nothing base64'd into the stored message, so the
        // per-message budget doesn't apply. Otherwise only the copy the model
        // reads is capped; `bytes` above — the saved file and the Drive
        // object — is always the untouched original.
        const isInline = INLINE_MIME_TYPES.has(mimeType);
        const modelUrl = isInline ? (upload?.modelUrl ?? null) : null;
        let allowance = 0;
        let inlined: FittedInlineImage | null = null;
        if (modelUrl) {
          attachment.mimeType = mimeType;
          attachment.url = modelUrl;
          // Core prefers `fetchData` over `url` whenever both are present.
          delete attachment.fetchData;
        } else {
          allowance = isInline ? budget.allowance() : 0;
          inlined = isInline
            ? allowance
              ? await fitInlineImage(bytes, mimeType, { maxBytes: allowance })
              : null
            : { bytes, mimeType, reduced: false };
          if (inlined) {
            if (isInline) budget.spend(inlined.bytes.byteLength);
            const fitted = inlined;
            attachment.mimeType = fitted.mimeType;
            attachment.fetchData = () => Promise.resolve(fitted.bytes);
          } else {
            uninlinable.add(attachment);
          }
        }
        // A voice note is speech, not a file the agent can open: the note
        // names the saved path and the transcribe_audio tool, and the agent
        // decides whether to listen. Nothing is transcribed during hydration —
        // it must stay free and instant.
        const note = isAudioMimeType(mimeType)
          ? describeAudio({
              relPath,
              mimeType,
              bytes: bytes.byteLength,
              ...(Number.isFinite(durationMs) && durationMs > 0
                ? { durationSeconds: durationMs / 1000 }
                : {}),
              linkSuffix: durableLinkSuffix(upload),
            })
          : isInline
            ? `[${attachment.name ? `attached: ${attachment.name}` : `${attachment.type} attached`} — original file saved to workspace path: ${relPath}${durableLinkSuffix(upload)}${modelUrl ? "" : inlineImageNoteSuffix(inlined, allowance ? "size" : "budget")}]`
            : `[file received and saved to workspace path: ${relPath} (${mimeType}, ${bytes.byteLength} bytes) — read it from there${durableLinkSuffix(upload)}]`;
        appendToMessage(message, note);
      } catch (err) {
        console.warn(
          `[line-adapter] attachment hydration failed (message ${messageId}):`,
          err instanceof Error ? err.message : err,
        );
      }
    }
    // Core inlines anything still carrying `fetchData`, so an attachment we
    // decided against has to leave the list entirely. The note added above
    // already points the agent at the saved file. Spliced in place rather
    // than reassigned: this whole fix exists because an inline copy can sink
    // a message silently, and a write that a future SDK quietly ignores would
    // put us right back there.
    for (let i = message.attachments.length - 1; i >= 0; i -= 1) {
      if (uninlinable.has(message.attachments[i]!)) message.attachments.splice(i, 1);
    }
  }

  /**
   * A group member's display name (line-group-thread.ts labels the group's
   * messages with it); null when LINE won't give it.
   */
  async memberName(chatId: string, userId: string): Promise<string | null> {
    return (await this.profileFor(userId, chatId))?.name || null;
  }

  /**
   * Someone's profile. In a group it comes from the group's member list, which
   * works for people who never added the account as a friend; `/profile` is
   * for friends only.
   */
  private async profileFor(userId: string, groupChatId: string | null = null): Promise<ProfileState | null> {
    const cacheKey = groupChatId ? `${groupChatId}:${userId}` : userId;
    const cached = this.profiles.get(cacheKey);
    if (cached && Date.now() - cached.fetchedAt < PROFILE_CACHE_TTL_MS) return cached;
    const path = !groupChatId
      ? `/v2/bot/profile/${userId}`
      : groupChatId.startsWith("R")
        ? `/v2/bot/room/${groupChatId}/member/${userId}`
        : `/v2/bot/group/${groupChatId}/member/${userId}`;
    try {
      const response = await fetch(`${LINE_API}${path}`, {
        headers: { Authorization: `Bearer ${this.accessToken()}` },
      });
      if (!response.ok) return cached ?? null;
      const body = (await response.json()) as { displayName?: unknown; pictureUrl?: unknown };
      const state: ProfileState = {
        name: typeof body.displayName === "string" ? body.displayName : "",
        avatarUrl: typeof body.pictureUrl === "string" ? body.pictureUrl : null,
        fetchedAt: Date.now(),
      };
      this.profiles.set(cacheKey, state);
      return state;
    } catch {
      return cached ?? null;
    }
  }

  async postMessage(
    threadId: string,
    message: AdapterPostableMessage,
  ): Promise<RawMessage<LineWebhookEvent>> {
    const { chatId } = this.decodeThreadId(threadId);
    const sent = (id: string | null): RawMessage<LineWebhookEvent> => ({
      id: id ?? `line-sent-${Date.now()}`,
      raw: {} as LineWebhookEvent,
      threadId,
    });
    const hold = this.held.get(chatId);
    if (!hold) return sent(await this.deliver(chatId, threadId, await this.outboundMessages(message)));

    hold.inFlight += 1;
    let built: LineOutboundMessage[];
    let words: LineOutboundMessage[];
    try {
      const parts = await this.outboundParts(message);
      words = parts.words;
      built = [...parts.media, ...parts.words];
    } finally {
      hold.inFlight -= 1;
      if (this.held.get(chatId) === hold && hold.turnEnded) this.settle(chatId, hold);
    }
    if (this.held.get(chatId) !== hold) {
      // The reply went while this was being built (its window was closing).
      return sent(await this.deliver(chatId, threadId, built));
    }
    hold.messages.push(...built);
    for (const word of words) hold.words.add(word);
    // Nothing is sent yet, so there is no LINE message id to give back. Core
    // keeps the id only to edit a message later, which LINE can't do anyway.
    return { id: `line-held-${Date.now()}`, raw: {} as LineWebhookEvent, threadId };
  }

  /**
   * Hold what the agent says while it answers this message, and send it all
   * as one reply when the turn ends. Core posts at every step of a turn, and
   * only the first post could use the free reply token: text before a tool
   * call ("one moment…") went out as the reply and the answer itself as a
   * counted push.
   *
   * Starts only while a fresh, unused token waits. The reply goes when any
   * turn it watches ends (a message sent mid-turn joins the running turn and
   * never ends on its own), or just before the newest token's window closes,
   * whichever comes first. The person sees the typing animation meanwhile.
   * Called for each message that reaches the agent (`holdLineRepliesPerTurn`).
   */
  holdReplies(threadId: string, messageId: string): void {
    const { chatId } = this.decodeThreadId(threadId);
    const token = this.replyTokens.get(chatId);
    if (!token || token.used) return;
    const wait = token.receivedAt + REPLY_TOKEN_MAX_AGE_MS - HOLD_DEADLINE_MARGIN_MS - Date.now();
    if (wait <= 0) return;
    let hold = this.held.get(chatId);
    if (!hold) {
      let markDone = () => {};
      const done = new Promise<void>((resolve) => {
        markDone = resolve;
      });
      hold = {
        threadId,
        messages: [],
        words: new Set(),
        dropped: [],
        watching: new Map(),
        inFlight: 0,
        turnEnded: false,
        settleTimer: null,
        deadlineTimer: null,
        done,
        markDone,
      };
      this.held.set(chatId, hold);
    }
    const current = hold;
    current.watching.get(messageId)?.();
    current.watching.set(
      messageId,
      onChannelTurnEnd(this.agentSlug, "line", messageId, () => this.turnEnded(chatId, current, messageId)),
    );
    if (current.deadlineTimer) clearTimeout(current.deadlineTimer);
    current.deadlineTimer = setTimeout(() => this.flushHeld(chatId, current), wait);
  }

  /** The turn for this message never started (its dispatch failed): don't wait for it. */
  releaseHold(threadId: string, messageId: string): void {
    const { chatId } = this.decodeThreadId(threadId);
    const hold = this.held.get(chatId);
    if (hold) this.turnEnded(chatId, hold, messageId);
  }

  private turnEnded(chatId: string, hold: HeldReply, messageId: string): void {
    if (this.held.get(chatId) !== hold) return;
    hold.watching.get(messageId)?.();
    hold.watching.delete(messageId);
    if (!hold.turnEnded) {
      hold.turnEnded = true;
      // The run itself no longer counts as work, so the reply does: a restart
      // in the next moment would otherwise lose it (agent-activity.ts).
      agentActivity().track(this.agentSlug, hold.done);
    }
    this.settle(chatId, hold);
  }

  /** Send once the turn's last post is in: a quiet spell with nothing still being built. */
  private settle(chatId: string, hold: HeldReply): void {
    if (hold.settleTimer) clearTimeout(hold.settleTimer);
    hold.settleTimer = null;
    if (hold.inFlight > 0) return; // the post being built calls back here when it's done
    hold.settleTimer = setTimeout(() => this.flushHeld(chatId, hold), TURN_END_SETTLE_MS);
  }

  private flushHeld(chatId: string, hold: HeldReply): void {
    if (this.held.get(chatId) !== hold) return;
    this.held.delete(chatId);
    if (hold.settleTimer) clearTimeout(hold.settleTimer);
    if (hold.deadlineTimer) clearTimeout(hold.deadlineTimer);
    for (const stopWatching of hold.watching.values()) stopWatching();
    hold.watching.clear();
    if (hold.dropped.length > 0 && !hold.messages.some((message) => hold.words.has(message))) {
      // The agent wrote nothing new after its words were dropped: send those.
      hold.messages.push(...hold.dropped);
    }
    if (hold.messages.length === 0) {
      hold.markDone();
      return;
    }
    void this.deliver(chatId, hold.threadId, hold.messages)
      .catch((err) => {
        // Same outcome as a failed post before holding: the runtime log and
        // the web-side thread have it, and running out also alerts the owner.
        console.error(
          `[line-adapter] agent ${this.agentSlug}: reply to ${chatId} not sent:`,
          err instanceof Error ? err.message : err,
        );
      })
      .finally(() => hold.markDone());
  }

  /** One post's text and files as LINE message objects. */
  private async outboundMessages(message: AdapterPostableMessage): Promise<LineOutboundMessage[]> {
    const { media, words } = await this.outboundParts(message);
    return [...media, ...words];
  }

  /** One post as LINE message objects: its files first, then its words. */
  private async outboundParts(
    message: AdapterPostableMessage,
  ): Promise<{ media: LineOutboundMessage[]; words: LineOutboundMessage[] }> {
    const candidate =
      message && typeof message === "object" ? (message as { files?: unknown }).files : null;
    const files: OutboundFile[] = Array.isArray(candidate) ? candidate : [];
    const media = await this.outboundMediaMessages(files);
    const words = chunkLineText(this.renderPostable(message)).map(
      (chunk): LineOutboundMessage => ({ type: "text", text: chunk }),
    );
    if (media.length === 0 && words.length === 0 && files.length > 0) {
      // Media-only post where no file could be delivered: surface it (the
      // Lark lane throws here too) instead of emitting a blank bubble.
      throw new Error(`LINE outbound post carried ${files.length} file(s), none could be sent`);
    }
    return { media, words };
  }

  /**
   * Send to one chat (a person, or a group: a push to a group counts once per
   * member): the messages, then whatever `line_reply_buttons` queued for this chat, with its tap buttons on the very last message. A
   * free reply while the token is fresh and unused (one call, up to five
   * messages), counted pushes for the rest. Returns the first sent id.
   */
  private async deliver(
    chatId: string,
    threadId: string,
    messages: LineOutboundMessage[],
  ): Promise<string | null> {
    const extras = takeReplyExtras(this.agentSlug, threadId);
    if (this.silenced(chatId)) {
      // With staff, and the agent didn't take the chat back: nothing goes to
      // LINE, the reply token stays unused, and the conversation says so.
      console.info(`[line-adapter] agent ${this.agentSlug}: reply not sent, the chat is with staff`);
      this.onUnsent?.({ lineUserId: chatId, threadId });
      return null;
    }
    let payloads = packLineMessages([...messages, ...(extras?.messages ?? [])]);
    if (payloads.length === 0) payloads = [{ type: "text", text: " " }];
    payloads = withQuickReply(payloads, extras?.buttons);

    let sentId: string | null = null;
    let remaining = payloads;

    const replyState = this.replyTokens.get(chatId);
    if (
      replyState &&
      !replyState.used &&
      Date.now() - replyState.receivedAt < REPLY_TOKEN_MAX_AGE_MS
    ) {
      replyState.used = true; // single-use, even on failure
      const batch = remaining.slice(0, MESSAGES_PER_CALL);
      const replied = await lineSend(this.accessToken(), "/v2/bot/message/reply", {
        replyToken: replyState.token,
        messages: batch,
      }).catch(() => null); // expired token → fall through to push
      if (replied) {
        sentId = replied.sentMessageIds[0] ?? null;
        remaining = remaining.slice(batch.length);
        this.noteSent(chatId);
      }
    }

    while (remaining.length > 0) {
      const batch = remaining.slice(0, MESSAGES_PER_CALL);
      remaining = remaining.slice(batch.length);
      sentId ??= await this.push(chatId, batch);
      this.noteSent(chatId);
    }
    return sentId;
  }

  /**
   * Convert outgoing files into LINE message objects. LINE cannot accept
   * bytes: an image message is a pair of public HTTPS URLs, so each file is
   * offloaded to R2 through the control plane and delivered via the signed
   * public serving URL (`/api/channel-media/…?exp&sig`). JPEG/PNG within the
   * platform's 10MB cap ride the native image lane; everything else goes out
   * as a text message carrying the download link. Best-effort per file: a
   * failure logs and drops that file, never the whole post.
   */
  private async outboundMediaMessages(files: OutboundFile[]): Promise<LineOutboundMessage[]> {
    const messages: LineOutboundMessage[] = [];
    for (const file of files) {
      const filename =
        typeof file.filename === "string" && file.filename ? file.filename : "attachment";
      try {
        const bytes = await outboundFileBuffer(file.data);
        if (!bytes) {
          console.error(`[line-adapter] outbound file ${filename} has no binary payload; skipping`);
          continue;
        }
        const mimeType = outboundMimeType(file);
        const upload = await uploadChannelMedia(bytes, mimeType, { publicUrl: true });
        if (!upload?.publicUrl) {
          // Upload failed, or ATTACHMENT_PROXY_SECRET is unset on the control
          // plane — either way there is no URL LINE could fetch.
          console.error(`[line-adapter] outbound file ${filename} has no public URL; skipping`);
          continue;
        }
        if (LINE_IMAGE_MIME_TYPES.has(mimeType) && bytes.byteLength <= LINE_IMAGE_MAX_BYTES) {
          messages.push({
            type: "image",
            originalContentUrl: upload.publicUrl,
            previewImageUrl: await this.previewUrl(bytes, mimeType, upload.publicUrl, filename),
          });
        } else {
          messages.push({ type: "text", text: `📎 ${filename}\n${upload.publicUrl}` });
        }
      } catch (err) {
        console.error(`[line-adapter] outbound file ${filename} failed to send:`, err);
      }
    }
    return messages;
  }

  /**
   * One push call (counted against the monthly allowance); returns the first
   * sent message id. Running out still throws: the SDK's error path posts
   * nothing and the message reaches the runtime log and the web-side thread,
   * but the owner now hears about it too (line-quota.ts).
   */
  private async push(chatId: string, messages: LineOutboundMessage[]): Promise<string | null> {
    const token = this.accessToken();
    try {
      const { sentMessageIds } = await lineSend(token, "/v2/bot/message/push", {
        to: chatId,
        messages,
      });
      void noteLineCountedSend(this.agentSlug, token, "sent");
      return sentMessageIds[0] ?? null;
    } catch (err) {
      if (err instanceof LineSendError && err.monthlyLimit) {
        void noteLineCountedSend(this.agentSlug, token, "monthly_limit");
      }
      throw err;
    }
  }

  /**
   * The preview URL for an outbound image. A small image is its own preview;
   * past LINE's 1MB preview cap, a smaller JPEG copy is uploaded for it. If
   * that can't be made, the original stands in, as it always did.
   */
  private async previewUrl(
    bytes: Buffer,
    mimeType: string,
    originalUrl: string,
    filename: string,
  ): Promise<string> {
    if (bytes.byteLength <= LINE_IMAGE_PREVIEW_MAX_BYTES) return originalUrl;
    try {
      const fitted = await fitInlineImage(bytes, mimeType, {
        maxBytes: LINE_IMAGE_PREVIEW_MAX_BYTES,
      });
      if (fitted) {
        const preview = await uploadChannelMedia(fitted.bytes, fitted.mimeType, { publicUrl: true });
        if (preview?.publicUrl) return preview.publicUrl;
      }
    } catch (err) {
      console.warn(`[line-adapter] preview for ${filename} failed:`, err);
    }
    console.warn(`[line-adapter] no preview under 1MB for ${filename}; using the original`);
    return originalUrl;
  }

  renderFormatted(content: FormattedContent): string {
    return renderAstForLine(content);
  }

  private renderPostable(message: AdapterPostableMessage): string {
    if (typeof message === "string") return message;
    if ("raw" in message && typeof message.raw === "string") return message.raw;
    if ("markdown" in message && typeof message.markdown === "string") {
      return renderMarkdownForLine(message.markdown);
    }
    if ("ast" in message && message.ast) return renderAstForLine(message.ast);
    if ("card" in message && message.card) {
      const fallback = "fallbackText" in message ? message.fallbackText : undefined;
      return fallback || cardFallbackText(message.card) || "[card]";
    }
    return cardFallbackText(message) || "[card]";
  }

  async editMessage(): Promise<RawMessage<LineWebhookEvent>> {
    // LINE has no message-edit API. The SDK's editOrPost falls back to
    // posting, and edit-based streaming never engages.
    throw new Error("LINE does not support editing messages");
  }

  async deleteMessage(): Promise<void> {
    throw new Error("LINE does not support deleting messages");
  }

  async fetchMessages(
    _threadId: string,
    _options?: FetchOptions,
  ): Promise<FetchResult<LineWebhookEvent>> {
    // The Messaging API exposes no bot-side history; runtime memory is the
    // record of the conversation.
    return { messages: [] };
  }

  async fetchThread(threadId: string): Promise<ThreadInfo> {
    return { id: threadId, channelId: threadId, isDM: this.isDM(threadId), metadata: {} };
  }

  async addReaction(): Promise<void> {
    // No reactions API for bots — acks use the loading animation instead.
  }

  async removeReaction(): Promise<void> {}

  async startTyping(threadId: string, status?: string): Promise<void> {
    // Core sends an empty status when a run ends, meaning "clear it". LINE can't
    // stop the animation, and the reply already did: starting it here would leave
    // the dots on for a minute after the agent has answered.
    if (status === "") return;
    // The chat-loading animation is LINE's native "working on it" indicator
    // (1-on-1 chats only, auto-dismissed when a message arrives or after 60s).
    const { chatId } = this.decodeThreadId(threadId);
    if (isLineGroupChatId(chatId)) return;
    // With staff: the customer must not see the bot "typing" and then nothing.
    if (this.silenced(chatId)) return;
    try {
      await fetch(`${LINE_API}/v2/bot/chat/loading/start`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.accessToken()}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ chatId, loadingSeconds: 60 }),
      });
    } catch {
      // Purely cosmetic — never let it interfere with the reply.
    }
  }

  private alreadySeen(webhookEventId: string): boolean {
    if (this.seenEventSet.has(webhookEventId)) return true;
    this.seenEventSet.add(webhookEventId);
    this.seenEventIds.push(webhookEventId);
    if (this.seenEventIds.length > EVENT_LRU_SIZE) {
      const evicted = this.seenEventIds.shift();
      if (evicted) this.seenEventSet.delete(evicted);
    }
    return false;
  }
}

export function createLineAdapter(config: LineAdapterConfig): LineAdapter {
  return new LineAdapter(config);
}

/**
 * Hold each turn's posts for one reply (`LineAdapter.holdReplies`). Goes
 * inside the pairing gate, so a stranger's pairing prompt is never held.
 */
export function holdLineRepliesPerTurn(
  handlers: ChannelHandlers,
  adapter: Pick<LineAdapter, "holdReplies" | "releaseHold">,
): ChannelHandlers {
  const wrap = (entry: ChannelHandlers["onDirectMessage"]): ChannelHandlers["onDirectMessage"] => {
    // `false` means "handler disabled" in the ChannelHandlers contract.
    if (entry === false) return false;
    const held: ChannelHandler = async (thread, message, defaultHandler, ctx) => {
      adapter.holdReplies(thread.id, message.id);
      try {
        if (entry) await entry(thread, message, defaultHandler, ctx);
        else await defaultHandler(thread, message);
      } catch (err) {
        adapter.releaseHold(thread.id, message.id);
        throw err;
      }
    };
    return held;
  };
  return {
    ...handlers,
    onDirectMessage: wrap(handlers.onDirectMessage),
    onMention: wrap(handlers.onMention),
    onSubscribedMessage: wrap(handlers.onSubscribedMessage),
  };
}

/**
 * Webhook event types that tell us something about the roster. `follow` and
 * `unfollow` are otherwise ignored by this adapter — they carry no message and
 * never reach the agent.
 */
function isFollowerEvent(type: string | undefined): type is LineFollowerEvent {
  return type === "follow" || type === "unfollow" || type === "message";
}

/**
 * A postback as the message event the pipeline already handles: its id is the
 * webhook event's (a postback has no message id), its text what the tap means.
 * Rich menu tab switches carry no meaning for the agent and are skipped.
 */
function postbackAsMessage(event: LineWebhookEvent): LineWebhookEvent | null {
  const postback = event.postback;
  if (!postback || postback.params?.newRichMenuAliasId) return null;
  return {
    ...event,
    type: "message",
    message: {
      id: event.webhookEventId ?? `postback-${event.timestamp ?? Date.now()}`,
      type: "text",
      text: postbackText(postback),
    },
  };
}

function inboundText(payload: LineMessagePayload): string {
  switch (payload.type) {
    case "text":
      return payload.text ?? "";
    case "image":
      // The attachment carries the content; core inlines image/PDF as file
      // parts automatically (ChannelConfig.inlineMedia default).
      return "";
    case "sticker":
      return "[sticker]";
    case "location": {
      const label = payload.title || payload.address || "";
      const coords =
        payload.latitude !== undefined && payload.longitude !== undefined
          ? `${payload.latitude},${payload.longitude}`
          : "";
      return `[location] ${[label, coords].filter(Boolean).join(" ")}`.trim();
    }
    case "video":
      return `[video${payload.fileName ? `: ${payload.fileName}` : ""}]`;
    case "audio":
      return `[audio${payload.fileName ? `: ${payload.fileName}` : ""}]`;
    case "file":
      return `[file${payload.fileName ? `: ${payload.fileName}` : ""}]`;
    default:
      return payload.text ?? "";
  }
}

function safeJsonParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}
