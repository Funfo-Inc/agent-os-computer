// A Slack channel mention, with what the channel said just before it.
//
// Slack sends an agent's app every message of a channel it is in, and core
// drops the ones that don't mention it. So "@agent register the receipt I
// posted above" reached the agent as that one sentence: the receipt was a
// message it never saw.
//
// On a mention at the top level of a channel the agent now receives, above
// the mention, the channel's most recent messages before it (30 at most,
// nothing older than a day), oldest first, with sender names, and the newest
// pictures among them. The same block a Lark or LINE group gets
// (lark-group-thread.ts), read from Slack when the mention arrives: nothing
// is kept between mentions.
//
// Unlike Lark there is no "since your previous turn". A Lark group is one
// memory thread, so what an earlier turn was given is still in front of the
// agent. In Slack every top-level mention starts its own thread with its own
// memory, so a marker would hide from the new thread exactly the messages an
// older thread was shown.
//
// What it leaves alone:
// - a reply inside a thread: the agent follows that thread already, and core
//   gives it the thread's earlier messages on its first mention there;
// - a direct message: one conversation, already whole in memory;
// - a button press (slack-questions.ts), which stands in for a reply.
//
// More than the block holds, or a thread's replies, the agent reads with
// `channel_history` (tools/channel-history.ts), which shares the readers below.
//
// Best-effort: a failure, or Slack taking too long, logs and the mention still
// runs, with a `group_history` line saying the earlier messages are missing.

import type { HydratableMessage } from "./lark-attachments.js";
import {
  messageSentAt,
  noteGroupContextStatus,
  renderGroupContext,
  type ContextLine,
  type GroupMessageLike,
  type GroupThreadPreparer,
} from "./lark-group-thread.js";
import { prependToMessage } from "./message-text.js";
import { isSlackAnswerMessage } from "./slack-questions.js";

/** The agent's tool for reading further back (tools/channel-history.ts). Named here because the block points to it. */
export const CHANNEL_HISTORY_TOOL_ID = "channel_history";

export type SlackChannelContextLimits = {
  /** At most this many messages before the mention. */
  messagesMax: number;
  /** Nothing older than this. */
  windowMs: number;
  /** Pictures of those messages shown to the model, newest first. */
  attachmentsMax: number;
  /** The longest reading the channel may hold a mention up. */
  timeoutMs: number;
};

export const DEFAULT_SLACK_CHANNEL_CONTEXT_LIMITS: SlackChannelContextLimits = {
  messagesMax: 30,
  windowMs: 24 * 60 * 60_000,
  attachmentsMax: 5,
  // Slack's client waits out a rate limit by itself (up to a minute for the
  // tightest tier). A mention must not sit that long for background.
  timeoutMs: 8_000,
};

/** One message's text in the block or a tool result. A pasted log must not crowd out the rest. */
export const SLACK_HISTORY_TEXT_MAX = 1_500;

type Attachment = HydratableMessage["attachments"][number];

export type SlackHistoryPage = { messages: GroupMessageLike[]; nextCursor?: string };

/** `adapter.fetchChannelMessages`: a channel's top-level messages before `cursor`, oldest first. */
export type FetchSlackChannelMessages = (
  channelId: string,
  options: { limit: number; direction: "backward"; cursor?: string },
) => Promise<SlackHistoryPage>;

/** `adapter.fetchMessages`: one thread's messages before `cursor`, oldest first. */
export type FetchSlackThreadMessages = (
  threadId: string,
  options: { limit: number; direction: "backward"; cursor?: string },
) => Promise<SlackHistoryPage>;

type SlackRaw = {
  ts?: unknown;
  thread_ts?: unknown;
  subtype?: unknown;
  reply_count?: unknown;
};

function rawOf(message: { raw?: unknown }): SlackRaw {
  const raw = message.raw;
  return raw && typeof raw === "object" ? (raw as SlackRaw) : {};
}

/** A Slack message id: its `ts`, seconds and microseconds. */
const SLACK_TS = /^\d{6,12}\.\d{1,6}$/;

export function isSlackTs(value: string): boolean {
  return SLACK_TS.test(value);
}

/** The channel (`C…`, `G…`) in a thread or channel id (`slack:C…` / `slack:C…:<ts>`). */
export function slackChannelOf(id: string): string | null {
  const match = /^slack:([A-Z0-9]{2,})(?::|$)/.exec(id);
  return match ? match[1]! : null;
}

/** Not a reply inside a thread: no `thread_ts`, or it is the thread's own first message. */
export function isTopLevelSlackMessage(message: { raw?: unknown }): boolean {
  const raw = rawOf(message);
  const threadTs = typeof raw.thread_ts === "string" ? raw.thread_ts : "";
  return !threadTs || threadTs === raw.ts;
}

/** Subtypes that are someone saying something. Everything else is Slack's own notice (joins, renames, pins). */
const SPOKEN_SUBTYPES = new Set(["bot_message", "file_share", "thread_broadcast", "me_message"]);

/** A message a person or an app wrote, as opposed to "X joined the channel". */
export function isSlackChatter(message: { raw?: unknown }): boolean {
  const subtype = rawOf(message).subtype;
  return typeof subtype !== "string" || !subtype || SPOKEN_SUBTYPES.has(subtype);
}

/** How many replies a channel message has in its thread. */
export function slackReplyCount(message: { raw?: unknown }): number {
  const count = rawOf(message).reply_count;
  return typeof count === "number" && Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
}

/** Who wrote it, as the agent reads it. The adapter falls back to the raw user id, which says nothing. */
export function slackSenderLabel(author: GroupMessageLike["author"]): string {
  const name = author.fullName?.trim() || author.userName?.trim() || "";
  if (name && name !== "unknown" && !/^[UWB][A-Z0-9]{6,}$/.test(name)) return name;
  return (author as { isBot?: unknown }).isBot === true ? "an app" : "someone";
}

export function clipSlackText(text: string, max = SLACK_HISTORY_TEXT_MAX): string {
  const trimmed = text.trim();
  return trimmed.length > max ? `${trimmed.slice(0, max)}… (cut)` : trimmed;
}

/** `a.jpg`, or what kind of file it is when Slack gave no name. */
export function slackFileName(attachment: Pick<Attachment, "name" | "type">): string {
  return attachment.name?.trim() || (attachment.type === "image" ? "a picture" : "a file");
}

/** The files of a message the turn was not shown, and how to get them. */
export function filesNotLoadedNote(messageId: string, attachments: ReadonlyArray<Pick<Attachment, "name" | "type">>): string {
  const names = attachments.map(slackFileName).join(", ");
  return `[not loaded: ${names} — \`${CHANNEL_HISTORY_TOOL_ID}\` with files_of "${messageId}" saves ${attachments.length === 1 ? "it" : "them"} to your files]`;
}

/** That a channel message has a thread under it, and how to read it. */
export function threadNote(messageId: string, replies: number): string {
  return `[${replies} ${replies === 1 ? "reply" : "replies"} in its thread — \`${CHANNEL_HISTORY_TOOL_ID}\` with thread "${messageId}" reads them]`;
}

/** Reject after `ms`. The call it gave up on is left to finish by itself. */
export async function withinTime<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} took longer than ${Math.round(ms / 1000)}s`)), ms);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    if (timer) clearTimeout(timer);
    // The loser of the race may still reject later, with nobody listening.
    work.catch(() => {});
  }
}

// --- pictures of recent messages --------------------------------------------
//
// Every mention reads the same window again, so the same picture would be
// downloaded and copied to Drive once per mention. What the first one made is
// kept here, per message: the Drive copy's address works for a year. In
// memory only, so a restart costs one more copy.

type LoadedFiles = { notes: string; attachments: Attachment[] };

const MAX_LOADED = 300;
const loaded = new Map<string, LoadedFiles>();

function rememberLoaded(key: string, value: LoadedFiles): void {
  loaded.delete(key);
  loaded.set(key, value);
  if (loaded.size > MAX_LOADED) {
    const oldest = loaded.keys().next().value;
    if (oldest !== undefined) loaded.delete(oldest);
  }
}

/** Test hook; also what a restart does. */
export function resetSlackChannelContextForTests(): void {
  loaded.clear();
}

/**
 * Hand the turn the newest pictures of the recent messages and return, per
 * message, the text to show for it (its own text plus the notes naming where
 * its files were saved, or that they were not loaded).
 *
 * Only a picture or PDF the model can fetch from our own copy joins the
 * mention's attachments. Anything still carrying bytes is left out: core would
 * base64 it into the stored message, and several of those sink the write
 * (inline-image-fit.ts).
 */
async function attachRecentFiles(input: {
  cachePrefix: string;
  recent: GroupMessageLike[];
  target: GroupMessageLike;
  hydrate?: (message: HydratableMessage) => Promise<void>;
  attachmentsMax: number;
}): Promise<Map<string, string>> {
  const texts = new Map<string, string>();
  let remaining = input.attachmentsMax;
  // Newest first, so the cap keeps the pictures closest to the mention.
  for (const item of [...input.recent].reverse()) {
    const own = clipSlackText(item.text);
    const files = item.attachments ?? [];
    if (files.length === 0) {
      texts.set(item.id, own);
      continue;
    }
    const join = (note: string) => (own ? `${own}\n${note}` : note);
    if (!input.hydrate || remaining <= 0) {
      texts.set(item.id, join(filesNotLoadedNote(item.id, files)));
      continue;
    }
    const cacheKey = `${input.cachePrefix}:${item.id}`;
    const cached = loaded.get(cacheKey);
    if (cached && cached.attachments.length <= remaining) {
      remaining -= cached.attachments.length;
      input.target.attachments.push(...cached.attachments.map((att) => ({ ...att })));
      texts.set(item.id, join(cached.notes));
      continue;
    }

    const taken = files.slice(0, remaining);
    const left = files.slice(taken.length);
    remaining -= taken.length;
    const platformUrls = new Map<Attachment, string | undefined>();
    const carrier: HydratableMessage = {
      id: item.id,
      // Empty, so what the hydrator appends is exactly its notes.
      text: "",
      author: { userId: item.author.userId },
      attachments: taken.map((att) => {
        const copy = { ...att };
        platformUrls.set(copy, copy.url);
        return copy;
      }),
    };
    let failed = false;
    try {
      await input.hydrate(carrier);
    } catch (err) {
      failed = true;
      console.warn(
        `[slack-channel-context] could not load the files of message ${item.id}:`,
        err instanceof Error ? err.message : err,
      );
    }
    // Ours to show: no bytes left on it, and an address that is not Slack's
    // own (which needs the bot token, so neither core nor the model can use it).
    const shown = carrier.attachments.filter(
      (att) => !att.fetchData && !!att.url && att.url !== platformUrls.get(att),
    );
    // A download that failed leaves the adapter's own `fetchData` in place.
    if (carrier.attachments.some((att) => att.fetchData)) failed = true;
    input.target.attachments.push(...shown.map((att) => ({ ...att })));
    const notes = [carrier.text.trim(), left.length > 0 ? filesNotLoadedNote(item.id, left) : ""]
      .filter(Boolean)
      .join("\n");
    const said = notes || filesNotLoadedNote(item.id, files);
    texts.set(item.id, join(said));
    if (!failed && left.length === 0 && notes) rememberLoaded(cacheKey, { notes, attachments: shown.map((att) => ({ ...att })) });
  }
  return texts;
}

export type SlackChannelContextOptions = {
  agentSlug: string;
  fetchChannelMessages: FetchSlackChannelMessages;
  /** The inbound hydrator (adapter-attachments.ts). Without it files are named, not loaded. */
  hydrate?: (message: HydratableMessage) => Promise<void>;
  limits?: Partial<SlackChannelContextLimits>;
  now?: () => number;
};

export function createSlackChannelContext(options: SlackChannelContextOptions): GroupThreadPreparer {
  const limits = { ...DEFAULT_SLACK_CHANNEL_CONTEXT_LIMITS, ...options.limits };
  const now = options.now ?? (() => Date.now());

  return {
    async prepare(thread, message) {
      if (thread.isDM !== false) return null;
      if (isSlackAnswerMessage(message) || !isTopLevelSlackMessage(message)) return null;
      const channel = slackChannelOf(thread.channelId || thread.id);
      if (!channel || !isSlackTs(message.id)) return null;

      try {
        const mentionAt = messageSentAt(message, now());
        const page = await withinTime(
          options.fetchChannelMessages(`slack:${channel}`, {
            limit: limits.messagesMax,
            direction: "backward",
            cursor: message.id,
          }),
          limits.timeoutMs,
          "reading the channel",
        );
        const since = mentionAt - limits.windowMs;
        const inWindow = page.messages.filter((item) => {
          if (item.id === message.id) return false;
          const at = messageSentAt(item, 0);
          return at >= since && at <= mentionAt;
        });
        const recent = inWindow.filter(isSlackChatter).slice(-limits.messagesMax);
        if (recent.length === 0) {
          noteGroupContextStatus(message.id, { kind: "empty", firstWindow: true });
          return { thread, finish: async () => {} };
        }
        // More of the day exists than was read: Slack has older messages and
        // the oldest one read is still inside the window.
        const truncated = page.nextCursor !== undefined && inWindow.length === page.messages.length;

        const texts = await attachRecentFiles({
          cachePrefix: `${options.agentSlug}:${channel}`,
          recent,
          target: message,
          hydrate: options.hydrate,
          attachmentsMax: limits.attachmentsMax,
        });
        const lines: ContextLine[] = recent.map((item) => {
          const replies = slackReplyCount(item);
          const text = texts.get(item.id) ?? clipSlackText(item.text);
          return {
            at: messageSentAt(item, mentionAt),
            sender: slackSenderLabel(item.author),
            self: item.author.isMe === true,
            text: replies > 0 ? `${text}\n${threadNote(item.id, replies)}`.trim() : text,
          };
        });
        prependToMessage(
          message,
          renderGroupContext({
            lines,
            firstWindow: true,
            windowHours: Math.round(limits.windowMs / 3_600_000),
            truncated,
            place: "Slack channel",
          }),
        );
        noteGroupContextStatus(message.id, {
          kind: "included",
          count: recent.length,
          firstWindow: true,
          truncated,
        });
      } catch (err) {
        noteGroupContextStatus(message.id, { kind: "error" });
        console.warn(
          `[slack-channel-context] ${options.agentSlug}: context failed for ${channel} (message ${message.id}):`,
          err instanceof Error ? err.message : err,
        );
      }
      return { thread, finish: async () => {} };
    },
  };
}
