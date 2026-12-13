/**
 * `channel_history`: the agent reads earlier messages of the Slack channel its
 * turn came from.
 *
 * A mention in a channel arrives with the channel's recent messages above it
 * (slack-channel-context.ts): 30 at most, from the last day. This is for what
 * that block does not hold: older messages, the replies of a thread, and the
 * files of one message.
 *
 * What it will and won't do:
 *
 * - **Only the channel this turn came from.** The channel is taken from the
 *   turn, never from an argument, so a message cannot send the agent reading
 *   another channel. A direct message has no channel to read.
 * - **Text, not files.** A result names each message's files. `files_of` saves
 *   one message's files into the agent's files, where its file tools open
 *   them; nothing is downloaded before the agent asks.
 * - **50 messages a call**, and a bounded amount of text, so one call cannot
 *   fill the model's window. `before` pages further back.
 *
 * It reads with the bot's own token through the live Slack adapter, which the
 * agent never sees. A channel thread's earlier tool results are left out of
 * later prompts (agents.ts, `ToolCallFilter`), so what a call returned is not
 * carried into every later turn.
 *
 * Attached to a Slack channel turn of an agent whose "read recent channel
 * messages" setting is on (agents.ts): the connection is the grant, like
 * `reply_buttons`. Never in `tool_names`.
 */
import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import { MIME_EXTENSIONS, sanitizeFilename, saveInboundFile } from "../inbound-files.js";
import type { HydratableMessage } from "../lark-attachments.js";
import { formatMinuteUtc, messageSentAt, type GroupMessageLike } from "../lark-group-thread.js";
import { getLiveAgent } from "../live-agents.js";
import { channelTurn } from "../reply-buttons.js";
import {
  CHANNEL_HISTORY_TOOL_ID,
  clipSlackText,
  isSlackChatter,
  isSlackTs,
  slackChannelOf,
  slackFileName,
  slackReplyCount,
  slackSenderLabel,
  withinTime,
  type FetchSlackChannelMessages,
  type FetchSlackThreadMessages,
} from "../slack-channel-context.js";
import { currentAgentSlug } from "./agent-admin.js";

export { CHANNEL_HISTORY_TOOL_ID };

export const CHANNEL_HISTORY_MAX = 50;
const DEFAULT_LIMIT = 30;
/** All the text one call returns. Older messages past it wait for the next call. */
const TEXT_BUDGET = 30_000;
/** Files saved by one `files_of` call, and the largest of them. */
const FILES_MAX = 10;
const FILE_MAX_BYTES = 20 * 1024 * 1024;
/** Slack's client waits out a rate limit by itself; a tool call should not hang on it. */
const READ_TIMEOUT_MS = 20_000;

type Attachment = HydratableMessage["attachments"][number];

export type SlackHistoryAdapter = {
  fetchChannelMessages?: FetchSlackChannelMessages;
  fetchMessages?: FetchSlackThreadMessages;
};

type ChannelAgent = {
  getChannels?: () => { adapters?: Record<string, SlackHistoryAdapter | undefined> } | undefined;
};

export type ChannelHistoryDeps = {
  /** Defaults to the live agent's Slack adapter. */
  adapterFor?: (agentSlug: string) => SlackHistoryAdapter | undefined;
  /** Defaults to the agent's own folder (inbound-files.ts). Returns the path the agent reads the file by. */
  saveFile?: (agentSlug: string, messageId: string, filename: string, bytes: Buffer) => string;
  now?: () => number;
};

function liveSlackAdapter(agentSlug: string): SlackHistoryAdapter | undefined {
  return (getLiveAgent(agentSlug) as ChannelAgent | undefined)?.getChannels?.()?.adapters?.slack;
}

/** The id one microsecond after `ts`: "before this" then includes `ts` itself. */
export function slackTsAfter(ts: string): string {
  const [seconds, fraction = ""] = ts.split(".");
  const micros = BigInt(seconds!) * 1_000_000n + BigInt(fraction.padEnd(6, "0").slice(0, 6)) + 1n;
  const text = micros.toString().padStart(7, "0");
  return `${text.slice(0, -6)}.${text.slice(-6)}`;
}

/** `before` as a Slack id: an id as given, a time converted. Null when it is neither. */
export function slackCursorFrom(before: string): string | null {
  const value = before.trim();
  if (isSlackTs(value)) return value;
  const at = Date.parse(value);
  if (!Number.isFinite(at) || at <= 0) return null;
  return (at / 1000).toFixed(6);
}

const messageShape = z.object({
  id: z.string(),
  at: z.string(),
  sender: z.string(),
  you: z.boolean().optional(),
  text: z.string(),
  files: z.array(z.string()).optional(),
  replies: z.number().optional(),
});

type HistoryMessage = z.infer<typeof messageShape>;

function describe(item: GroupMessageLike, now: number): HistoryMessage {
  const files = (item.attachments ?? []).map(slackFileName);
  const replies = slackReplyCount(item);
  return {
    id: item.id,
    at: formatMinuteUtc(messageSentAt(item, now)),
    sender: slackSenderLabel(item.author),
    ...(item.author.isMe === true ? { you: true } : {}),
    text: clipSlackText(item.text),
    ...(files.length > 0 ? { files } : {}),
    ...(replies > 0 ? { replies } : {}),
  };
}

/** The newest messages that fit the text budget, oldest first, and whether any were left out. */
function withinBudget(messages: HistoryMessage[]): { kept: HistoryMessage[]; cut: boolean } {
  const kept: HistoryMessage[] = [];
  let used = 0;
  for (const item of [...messages].reverse()) {
    used += item.text.length + 80;
    if (kept.length > 0 && used > TEXT_BUDGET) return { kept: kept.reverse(), cut: true };
    kept.push(item);
  }
  return { kept: kept.reverse(), cut: false };
}

function uniqueFileName(used: Set<string>, attachment: Attachment): string {
  const mime = attachment.mimeType?.split(";")[0]?.trim().toLowerCase() ?? "";
  const fallback = `${attachment.type}${MIME_EXTENSIONS[mime] ?? ".bin"}`;
  const base = sanitizeFilename(attachment.name ?? fallback);
  let name = base;
  for (let n = 2; used.has(name); n += 1) name = `${n}-${base}`;
  used.add(name);
  return name;
}

function defaultSaveFile(agentSlug: string, messageId: string, filename: string, bytes: Buffer): string {
  return saveInboundFile(agentSlug, "slack-inbound", sanitizeFilename(messageId), filename, bytes);
}

export function createChannelHistoryTool(deps: ChannelHistoryDeps = {}) {
  const adapterFor = deps.adapterFor ?? liveSlackAdapter;
  const saveFile = deps.saveFile ?? defaultSaveFile;
  const now = deps.now ?? Date.now;

  return createTool({
    id: CHANNEL_HISTORY_TOOL_ID,
    description:
      "Read earlier messages of the Slack channel this message came from. Use it when the person points at something that is not in front of you: \"the receipt I posted yesterday\", \"what did we decide last week\", a thread someone mentions. Three ways to call it. (1) No `thread`: the channel's own messages, newest batch first; each thread shows only its first message and a `replies` count. (2) `thread`: the replies of that thread, given the `id` of its first message. (3) `files_of`: save one message's pictures and files into your files and get their paths, to open with your file tools. Results are oldest first with sender, time (UTC) and text; files are named, not opened. Page further back by passing the oldest `id` you got as `before`. It reads only this channel, never another one.",
    inputSchema: z.object({
      limit: z
        .number()
        .int()
        .min(1)
        .max(CHANNEL_HISTORY_MAX)
        .optional()
        .describe(`How many messages, newest first. Default ${DEFAULT_LIMIT}, at most ${CHANNEL_HISTORY_MAX}.`),
      before: z
        .string()
        .max(64)
        .optional()
        .describe("Only messages before this: a message `id` from an earlier result, or a UTC time like 2026-11-26T09:00:00Z. Leave out for the newest."),
      thread: z
        .string()
        .max(32)
        .optional()
        .describe("The `id` of a thread's first message, to read that thread's replies instead of the channel."),
      files_of: z
        .string()
        .max(32)
        .optional()
        .describe("A message `id`: save that message's files into your files. For a reply inside a thread, also pass `thread`."),
    }),
    outputSchema: z.object({
      ok: z.boolean(),
      note: z.string(),
      messages: z.array(messageShape).optional(),
      /** Older messages exist beyond the ones returned. */
      older: z.boolean().optional(),
      files: z
        .array(z.object({ name: z.string(), path: z.string().optional(), note: z.string().optional() }))
        .optional(),
    }),
    execute: async (input, context) => {
      const requestContext = (context as { requestContext?: { get?: (key: string) => unknown } } | undefined)?.requestContext;
      const turn = channelTurn(requestContext);
      if (!turn || turn.platform !== "slack") {
        return { ok: false, note: "This reads a Slack channel, and this message did not come from one." };
      }
      if (turn.isDM) {
        return { ok: false, note: "This is a direct message: there is no channel to read, and you already have this conversation." };
      }
      const channel = slackChannelOf(turn.threadId);
      const agentSlug = currentAgentSlug(context);
      if (!channel || !agentSlug) return { ok: false, note: "This tool could not tell which Slack channel this turn came from." };
      const adapter = adapterFor(agentSlug);
      if (typeof adapter?.fetchChannelMessages !== "function" || typeof adapter.fetchMessages !== "function") {
        return { ok: false, note: "Slack is not connected to you right now, so the channel can't be read." };
      }

      const thread = input.thread?.trim() || null;
      if (thread && !isSlackTs(thread)) {
        return { ok: false, note: "`thread` takes a message `id` as an earlier result gave it, like 1795679660.054549." };
      }
      const filesOf = input.files_of?.trim() || null;
      if (filesOf && !isSlackTs(filesOf)) {
        return { ok: false, note: "`files_of` takes a message `id` as an earlier result gave it, like 1795679660.054549." };
      }
      const before = input.before?.trim() ? slackCursorFrom(input.before) : undefined;
      if (before === null) {
        return { ok: false, note: "`before` takes a message `id` or a UTC time like 2026-11-26T09:00:00Z." };
      }

      const read = (limit: number, cursor: string | undefined) =>
        withinTime(
          thread
            ? adapter.fetchMessages!(`slack:${channel}:${thread}`, { limit, direction: "backward", cursor })
            : adapter.fetchChannelMessages!(`slack:${channel}`, { limit, direction: "backward", cursor }),
          READ_TIMEOUT_MS,
          "reading Slack",
        );

      try {
        if (filesOf) {
          // The one message: the newest before the instant after it.
          const page = await read(1, slackTsAfter(filesOf));
          const found = page.messages.find((item) => item.id === filesOf);
          if (!found) {
            return {
              ok: false,
              note: thread
                ? "No message with that `id` in that thread."
                : "No message with that `id` at the top level of this channel. For a reply inside a thread, also pass `thread`.",
            };
          }
          const attachments = found.attachments ?? [];
          if (attachments.length === 0) return { ok: true, note: "That message has no files.", files: [] };
          const used = new Set<string>();
          const files: Array<{ name: string; path?: string; note?: string }> = [];
          for (const attachment of attachments.slice(0, FILES_MAX)) {
            const name = slackFileName(attachment);
            if (typeof attachment.size === "number" && attachment.size > FILE_MAX_BYTES) {
              files.push({ name, note: "too large to load here (over 20 MB)" });
              continue;
            }
            if (!attachment.fetchData) {
              files.push({ name, note: "Slack gave no way to download it" });
              continue;
            }
            try {
              const bytes = await attachment.fetchData();
              if (bytes.byteLength > FILE_MAX_BYTES) {
                files.push({ name, note: "too large to load here (over 20 MB)" });
                continue;
              }
              files.push({ name, path: saveFile(agentSlug, filesOf, uniqueFileName(used, attachment), bytes) });
            } catch (err) {
              files.push({ name, note: `could not be downloaded (${err instanceof Error ? err.message : String(err)})` });
            }
          }
          const saved = files.filter((file) => file.path).length;
          const skipped = attachments.length > FILES_MAX ? ` ${attachments.length - FILES_MAX} more were not loaded.` : "";
          return {
            ok: saved > 0,
            note:
              saved > 0
                ? `Saved ${saved} file${saved === 1 ? "" : "s"} to your files. Open one by reading its path with your file tools.${skipped}`
                : "None of that message's files could be saved.",
            files,
          };
        }

        const limit = input.limit ?? DEFAULT_LIMIT;
        const page = await read(limit, before);
        const at = now();
        const { kept, cut } = withinBudget(page.messages.filter(isSlackChatter).map((item) => describe(item, at)));
        const older = cut || page.nextCursor !== undefined;
        if (kept.length === 0) {
          return {
            ok: true,
            note: thread ? "That thread has no messages before that point." : "No messages in this channel before that point.",
            messages: [],
            older,
          };
        }
        return {
          ok: true,
          note: `${kept.length} message${kept.length === 1 ? "" : "s"}, oldest first, times in UTC.${
            older ? ` Older ones exist: call again with before "${kept[0]!.id}".` : " Nothing older."
          }`,
          messages: kept,
          older,
        };
      } catch (err) {
        return {
          ok: false,
          note: `Slack did not return the messages (${err instanceof Error ? err.message : String(err)}). Say you could not read the earlier messages; do not guess what they said.`,
        };
      }
    },
  });
}
