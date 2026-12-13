// The context-size guard every agent runs: core's token limiter, with pictures
// counted at what they cost and old pictures leaving the prompt first.
//
// What went wrong without it (2026-11-12, a Lark store group): a group is one
// memory thread and every turn recalls its last 30 messages whole. Staff sent
// 5712x4284 photos, which the model reads at full size, about 24,000 tokens
// each (image-dimensions.ts). Core's limiter counts any image as 765, so it
// saw 400k where the model saw 966k, trimmed nothing, and the next day's
// report was refused with `context_length_exceeded`. Every later turn in that
// group would have failed the same way.
//
// So, at the prompt stage (what the model receives; stored messages, the chat
// transcript and memory are never edited):
//
//  0. A file an agent read is stored as a pointer to the file, not its bytes
//     (file-ref.ts). Its bytes are loaded back here first, from disk, when the
//     file still holds exactly what was read and the caps of step 2 have room
//     for it. Everything below then weighs it like any other tool file. One
//     that is not loaded stays the line that says to open the file again.
//  1. A chat-platform GROUP turn drops the files of earlier messages once they
//     are older than a few hours (`GROUP_ATTACHMENT_RECALL_MS`). A follow-up
//     about a picture sent this morning still sees it; yesterday's report
//     photos do not ride along with today's. The message text stays, and it
//     names the saved file, so the agent can still open it.
//  2. Pictures and files a TOOL returned are kept by their size in bytes: up
//     to `TOOL_MEDIA_TURN_BYTES` in one request, of which at most
//     `TOOL_MEDIA_EARLIER_BYTES` from earlier turns. What the newest tool step
//     returned comes first, because the model has not seen it yet, then the
//     rest newest first. The cap holds for the newest step too: when one step
//     reads more than fits, the first ones are sent and the rest are named as
//     not sent, so the agent reads them again in smaller groups. A dropped one
//     leaves a line saying so; the tool's own text, which names the file, stays.
//  3. On every turn, pictures are sized (bytes in hand, or the first bytes of
//     the attachment URL) and kept newest-first up to half the token budget.
//     The current turn's own attachments and the newest tool step's pictures
//     that step 2 kept always stay.
//  4. Core's limiter then runs with its limit lowered by what the kept
//     pictures cost beyond its flat count, so text is trimmed against the
//     true total.
//
// Why step 2 counts bytes, not tokens (2026-11-12): an agent turned
// a 16-page scanned PDF into PNGs and read each one, 30 MB in all. They cost
// only about 40,000 tokens, so nothing above trimmed them, and every later
// step of every later turn sent all 16 again: a 41 MB request per step. The
// agent computer made several copies of each request and ran out of memory
// partway through an 11-step turn. A provider also refuses a request this
// large on its own (Anthropic's limit is 32 MB).
//
// Only OpenAI-family models count by patches. Other providers resize a large
// image themselves, so core's flat count stays for them and step 3 never
// bites; steps 1 and 2 apply to every model.
//
// Fails open: any error here runs core's limiter on the untouched prompt,
// which is what every turn did before this module.

import { TokenLimiterProcessor } from "@mastra/core/processors";
import type {
  ProcessInputStepArgs,
  ProcessLLMRequestArgs,
  ProcessLLMRequestResult,
  Processor,
} from "@mastra/core/processors";

import { readChannelFromRequestContext } from "./agent-request-context.js";
import { AGENTOS_PLATFORM } from "./agentos-adapter.js";
import { FILE_REF_NOTE, fileRefsByToolCall, loadFileRef, type StoredFileRef } from "./file-ref.js";
import {
  imagePatchTokens,
  readImageDimensions,
  type ImageDimensions,
} from "./image-dimensions.js";

type Prompt = ProcessLLMRequestArgs["prompt"];
type PromptMessage = Prompt[number];
type UserMessage = Extract<PromptMessage, { role: "user" }>;
type UserPart = UserMessage["content"][number];
type FilePart = Extract<UserPart, { type: "file" }>;

/** What core's limiter counts for any image (its `TOKENS_PER_IMAGE`). */
export const FLAT_IMAGE_TOKENS = 765;

/**
 * Counted for a picture whose size could not be read: about a 12-megapixel
 * phone photo. Erring high only drops an old picture a little early; erring
 * low is how a thread outgrows the model.
 */
export const UNKNOWN_IMAGE_TOKENS = 12_000;

/**
 * How long a group message's files stay in the prompt of later turns. Long
 * enough for a same-day follow-up, short enough that the next day's report
 * does not carry this one's photos. `CHANNEL_GROUP_ATTACHMENT_HOURS` overrides.
 */
export const GROUP_ATTACHMENT_RECALL_MS = 12 * 60 * 60 * 1000;

/**
 * Bytes of tool-returned pictures and files one request carries, whatever
 * returned them and whenever. Enough for a 10 MB PDF or two batches of page
 * images to stay in view while the agent works on them, and about 21 MB once
 * encoded, under every provider's request limit.
 *
 * Nothing is exempt. What the newest tool step returned used to stay whole
 * even when it alone was larger, so a step that read 16 pages at once still
 * sent 30 MB (measured: a 33 MB request). `TOOL_MEDIA_TURN_MB` overrides.
 */
export const TOOL_MEDIA_TURN_BYTES = 16 * 1024 * 1024;

/**
 * Bytes kept from earlier turns, inside the cap above. A chart or a photo
 * from the last exchange stays for a follow-up question; a batch of scanned
 * pages does not ride along with every later step. `TOOL_MEDIA_EARLIER_MB`
 * overrides.
 */
export const TOOL_MEDIA_EARLIER_BYTES = 4 * 1024 * 1024;

/** The limiter always keeps at least this share of the budget for text. */
const MIN_TEXT_BUDGET_SHARE = 0.2;

/** How much of a picture is read to find its size (same bound the control plane uses). */
const PROBE_HEAD_BYTES = 256 * 1024;
const PROBE_TIMEOUT_MS = 4_000;
const PROBE_CONCURRENCY = 6;
/** A size that could not be read is asked for again after this long. */
const PROBE_RETRY_MS = 5 * 60 * 1000;
const PROBE_CACHE_MAX = 5_000;

export type ImageProbe = (url: string) => Promise<ImageDimensions | null>;

export type ContextBudgetOptions = {
  /** Token budget for the whole prompt: half the model's window (model-context.ts). */
  budget: number;
  /** The agent's stored model id, which decides how its provider counts a picture. */
  model: string | null | undefined;
  /** Origin whose attachment URLs may be read for a picture's size: the control plane. */
  appOrigin: string | null;
  /** A group conversation on a chat platform: older files leave the prompt (step 1). */
  groupTurn: boolean;
  groupAttachmentRecallMs?: number;
  /** Byte caps for pictures and files tools returned (step 2). */
  toolMediaTurnBytes?: number;
  toolMediaEarlierBytes?: number;
  /**
   * The agent computer's data root. Files stored as pointers (file-ref.ts) are
   * loaded back from under it (step 0); without it they stay notes.
   */
  filesRoot?: string;
  now?: () => number;
  probe?: ImageProbe;
};

/** True for a turn in a Lark / Slack / Teams / Discord group, false for DMs, web chat and in-app groups. */
export function isChatPlatformGroupTurn(
  requestContext: { get: (key: string) => unknown } | undefined,
): boolean {
  const channel = readChannelFromRequestContext(requestContext?.get("channel"));
  return !!channel && channel.isDM === false && channel.platform !== AGENTOS_PLATFORM;
}

/** The origin of the control plane's URL, or null when it is unset or malformed. */
export function appOriginOf(appUrl: string | null | undefined): string | null {
  if (!appUrl) return null;
  try {
    return new URL(appUrl).origin;
  } catch {
    return null;
  }
}

export function groupAttachmentRecallMsFromEnv(
  env: Record<string, string | undefined> = process.env,
): number {
  const hours = Number(env.CHANNEL_GROUP_ATTACHMENT_HOURS);
  return Number.isFinite(hours) && hours >= 0 ? hours * 60 * 60 * 1000 : GROUP_ATTACHMENT_RECALL_MS;
}

/** The byte caps for tool-returned pictures and files, from the environment where set. */
export function toolMediaBytesFromEnv(
  env: Record<string, string | undefined> = process.env,
): { turn: number; earlier: number } {
  const megabytes = (value: string | undefined, fallback: number) => {
    const parsed = Number(value);
    return value !== undefined && value !== "" && Number.isFinite(parsed) && parsed >= 0
      ? parsed * 1024 * 1024
      : fallback;
  };
  return {
    turn: megabytes(env.TOOL_MEDIA_TURN_MB, TOOL_MEDIA_TURN_BYTES),
    earlier: megabytes(env.TOOL_MEDIA_EARLIER_MB, TOOL_MEDIA_EARLIER_BYTES),
  };
}

/** Does this model's provider count a picture by its pixel size? */
function countsImagesByPatches(
  storedModel: string | null | undefined,
  resolved: ProcessLLMRequestArgs["model"],
): boolean {
  if (resolved && typeof resolved === "object") {
    const provider = (resolved as { provider?: unknown }).provider;
    // A fallback can move the turn to another provider; the model in hand wins.
    if (typeof provider === "string") return /^(openai|codex)(\.|$)/.test(provider);
  }
  // By prefix, like model-context.ts: a custom `openai/…` id counts the same way.
  const id = (typeof resolved === "string" ? resolved : (storedModel ?? "")).trim().toLowerCase();
  return id.startsWith("openai/") || id.startsWith("codex/");
}

/** What sizing a picture needs, whichever kind of message carried it. */
type Weighed = {
  messageIndex: number;
  partIndex: number;
  /** The bytes or address as the prompt holds them (a reference, never a copy). */
  data: unknown;
  /** What the provider charges for it; set for images that are kept or weighed. */
  tokens: number;
};

type FileRef = Weighed & {
  part: FilePart;
  isImage: boolean;
  /** Belongs to the turn in progress: never dropped. */
  current: boolean;
  /** When its message arrived, in ms; null when it cannot be traced to a stored message. */
  attachedAt: number | null;
};

/** A picture or file inside a tool's result, carried inline as bytes. */
type ToolMediaRef = Weighed & {
  /** Its place in the tool result's content. */
  entryIndex: number;
  isImage: boolean;
  bytes: number;
  /** Returned during the turn in progress. */
  current: boolean;
  /** Returned by the newest tool step: the model has not seen it yet, so it takes the room first. */
  fresh: boolean;
};

type ListPart = { type?: unknown; data?: unknown; createdAt?: unknown };
type ListMessage = { role?: unknown; createdAt?: unknown; content?: unknown };

/** A message a person sent: a web chat message or a channel arrival. */
function isUserAuthored(message: ListMessage): boolean {
  return message.role === "user" || message.role === "signal";
}

function fileParts(message: ListMessage): ListPart[] {
  const parts = (message.content as { parts?: unknown } | null | undefined)?.parts;
  return Array.isArray(parts) ? (parts as ListPart[]).filter((part) => part?.type === "file") : [];
}

function toMs(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.getTime() : null;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/**
 * What identifies a file across the stored message and the prompt built from
 * it. Core rewrites the data on the way (a URL string becomes a `URL`, a data
 * URL becomes bare base64 or bytes), so the key is the address for a URL and
 * the size plus leading bytes for anything carried inline.
 */
export function fileKey(data: unknown): string | null {
  const url = urlOf(data);
  if (url) return `url:${url.origin}${url.pathname}`;
  if (data instanceof Uint8Array) {
    return `bytes:${data.byteLength}:${Buffer.from(data.subarray(0, 24)).toString("base64")}`;
  }
  if (typeof data !== "string" || data.length === 0) return null;
  const payload = data.startsWith("data:") ? data.slice(data.indexOf(",") + 1) : data;
  const padding = payload.endsWith("==") ? 2 : payload.endsWith("=") ? 1 : 0;
  // 24 bytes are exactly 32 base64 characters, so both forms give the same key.
  return `bytes:${Math.floor((payload.length * 3) / 4) - padding}:${payload.slice(0, 32)}`;
}

type Provenance = {
  /** When each stored file's message arrived, by `fileKey`. */
  attachedAt: Map<string, number>;
  /** Files of the turn in progress. */
  current: Set<string>;
};

/**
 * Where each file in the prompt came from, read from the message list.
 *
 * The prompt itself cannot say: core stamps a channel arrival's parts with the
 * time of conversion, not of arrival. The turn in progress is this run's input
 * messages; a run resumed after an approval has none, so its turn is the
 * newest remembered message.
 */
function provenanceOf(messageList: ProcessLLMRequestArgs["messageList"]): Provenance {
  const provenance: Provenance = { attachedAt: new Map(), current: new Set() };
  if (!messageList) return provenance;
  const remembered = (messageList.get.remembered.db() as ListMessage[]).filter(isUserAuthored);
  const input = (messageList.get.input.db() as ListMessage[]).filter(isUserAuthored);
  const turn = input.length > 0 ? input : remembered.slice(-1);
  for (const message of turn) {
    for (const part of fileParts(message)) {
      const key = fileKey(part.data);
      if (key) provenance.current.add(key);
    }
  }
  for (const message of remembered) {
    const arrived = toMs(message.createdAt);
    for (const part of fileParts(message)) {
      const key = fileKey(part.data);
      const at = toMs(part.createdAt) ?? arrived;
      if (!key || at === null) continue;
      // The same file sent twice counts from its latest sending.
      provenance.attachedAt.set(key, Math.max(at, provenance.attachedAt.get(key) ?? 0));
    }
  }
  return provenance;
}

function collectUserFiles(prompt: Prompt, provenance: Provenance): FileRef[] {
  let lastUser = -1;
  prompt.forEach((message, index) => {
    if (message.role === "user") lastUser = index;
  });
  const files: FileRef[] = [];
  prompt.forEach((message, messageIndex) => {
    if (message.role !== "user") return;
    message.content.forEach((part, partIndex) => {
      if (part.type !== "file") return;
      const key = fileKey(part.data);
      files.push({
        messageIndex,
        partIndex,
        part,
        data: part.data,
        isImage: typeof part.mediaType === "string" && part.mediaType.startsWith("image/"),
        // The newest message is the turn in progress whatever the list says
        // (a file added at the prompt stage is in no stored message).
        current: messageIndex === lastUser || (key !== null && provenance.current.has(key)),
        attachedAt: key === null ? null : (provenance.attachedAt.get(key) ?? null),
        tokens: FLAT_IMAGE_TOKENS,
      });
    });
  });
  return files;
}

function droppedNote(count: number): string {
  return `[${count} earlier attachment${count === 1 ? " is" : "s are"} no longer shown to you here. If this message names a saved file, open that file to work with it again; otherwise ask the sender for it again.]`;
}

function withoutFiles(prompt: Prompt, dropped: FileRef[]): Prompt {
  if (dropped.length === 0) return prompt;
  const byMessage = new Map<number, Set<number>>();
  for (const file of dropped) {
    const parts = byMessage.get(file.messageIndex) ?? new Set<number>();
    parts.add(file.partIndex);
    byMessage.set(file.messageIndex, parts);
  }
  return prompt.map((message, messageIndex) => {
    const parts = byMessage.get(messageIndex);
    if (!parts || message.role !== "user") return message;
    const content: UserPart[] = message.content.filter((_, partIndex) => !parts.has(partIndex));
    content.push({ type: "text", text: droppedNote(parts.size) });
    return { ...message, content };
  });
}

// --- pictures and files a tool returned ------------------------------------------

/** Left where a tool's picture or file used to be. The tool's own text, naming the file, stays above it. */
export const TOOL_MEDIA_DROPPED_NOTE =
  "[A picture or file this tool returned is no longer shown to you here, so the conversation stays small. To look at it again, open the file named above again or run the tool again. When you read several, write down what you need from each before reading more.]";

/**
 * Left where a picture or file of the newest tool step would be when that step
 * returned more than one request carries. Unlike the note above, the model has
 * never seen this one, so the line says that and how to get it.
 */
export const TOOL_MEDIA_NOT_SENT_NOTE =
  "[This picture or file was NOT shown to you: the files read in this step are together larger than can be sent at once, and the ones before it used up the room. You have not seen it. Open the file named above again, with at most a few files in one step, and write down what you need from each before reading more.]";

type ToolResultEntry = { type?: unknown; data?: unknown; mediaType?: unknown };
type ToolResultPart = { type?: unknown; output?: { type?: unknown; value?: unknown } };

/** How many bytes a part carries inline, or null for an address or nothing. */
function inlineBytes(data: unknown): number | null {
  if (data instanceof Uint8Array) return data.byteLength;
  if (typeof data !== "string" || data.length === 0) return null;
  if (/^https?:\/\//i.test(data)) return null;
  const start = data.startsWith("data:") ? data.indexOf(",") + 1 : 0;
  const padding = data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor(((data.length - start) * 3) / 4) - padding);
}

function toolResultEntries(part: unknown): ToolResultEntry[] | null {
  const candidate = part as ToolResultPart | null | undefined;
  if (candidate?.type !== "tool-result") return null;
  const output = candidate.output;
  if (!output || output.type !== "content" || !Array.isArray(output.value)) return null;
  return output.value as ToolResultEntry[];
}

/** Where the turn in progress and its newest tool step begin in the prompt. */
function turnBounds(prompt: Prompt): { lastUser: number; freshFrom: number } {
  let lastUser = -1;
  prompt.forEach((message, index) => {
    if (message.role === "user") lastUser = index;
  });
  // The newest tool step is the run of tool messages that ends the prompt.
  let freshFrom = prompt.length;
  while (freshFrom > 0 && prompt[freshFrom - 1]?.role === "tool") freshFrom -= 1;
  return { lastUser, freshFrom };
}

/**
 * Every picture and file tools returned as bytes, in prompt order. Core hands
 * a tool's media to the model as entries of the result's content, next to its
 * text (`{ type: "media" | "image-data" | "file-data", data, mediaType }`).
 */
function collectToolMedia(prompt: Prompt): ToolMediaRef[] {
  const { lastUser, freshFrom } = turnBounds(prompt);

  const media: ToolMediaRef[] = [];
  prompt.forEach((message, messageIndex) => {
    if (message.role !== "tool" && message.role !== "assistant") return;
    const content = message.content as unknown;
    if (!Array.isArray(content)) return;
    content.forEach((part, partIndex) => {
      const entries = toolResultEntries(part);
      if (!entries) return;
      entries.forEach((entry, entryIndex) => {
        if (!entry || entry.type === "text") return;
        const bytes = inlineBytes(entry.data);
        if (bytes === null) return;
        media.push({
          messageIndex,
          partIndex,
          entryIndex,
          data: entry.data,
          isImage: typeof entry.mediaType === "string" && entry.mediaType.startsWith("image/"),
          bytes,
          current: messageIndex > lastUser,
          fresh: message.role === "tool" && messageIndex >= freshFrom,
          tokens: FLAT_IMAGE_TOKENS,
        });
      });
    });
  });
  return media;
}

/** A file stored as a pointer: the note in the prompt, and what it can be loaded from. */
type StoredFile = ToolMediaRef & { ref: StoredFileRef };

/**
 * Every file the prompt holds as a pointer's note, in prompt order, sized from
 * the pointer. An entry counts only while it still is that note at the place
 * the pointer names, so a result something else rewrote is left alone.
 */
function collectStoredFiles(prompt: Prompt, refsByCall: Map<string, StoredFileRef[]>): StoredFile[] {
  const { lastUser, freshFrom } = turnBounds(prompt);
  const stored: StoredFile[] = [];
  prompt.forEach((message, messageIndex) => {
    if (message.role !== "tool" && message.role !== "assistant") return;
    const content = message.content as unknown;
    if (!Array.isArray(content)) return;
    content.forEach((part, partIndex) => {
      const entries = toolResultEntries(part);
      const callId = (part as { toolCallId?: unknown } | null)?.toolCallId;
      const refs = entries && typeof callId === "string" ? refsByCall.get(callId) : undefined;
      if (!entries || !refs) return;
      for (const ref of refs) {
        const entry = entries[ref.entry] as { type?: unknown; text?: unknown } | undefined;
        if (entry?.type !== "text" || entry.text !== FILE_REF_NOTE) continue;
        stored.push({
          messageIndex,
          partIndex,
          entryIndex: ref.entry,
          data: null,
          isImage: ref.mediaType.startsWith("image/"),
          bytes: ref.size,
          current: messageIndex > lastUser,
          fresh: message.role === "tool" && messageIndex >= freshFrom,
          tokens: FLAT_IMAGE_TOKENS,
          ref,
        });
      }
    });
  });
  return stored;
}

function promptOrder(a: ToolMediaRef, b: ToolMediaRef): number {
  return a.messageIndex - b.messageIndex || a.partIndex - b.partIndex || a.entryIndex - b.entryIndex;
}

/** The prompt with each loaded file's bytes where its note was. */
function withLoadedFiles(prompt: Prompt, loaded: ReadonlyMap<StoredFile, string>): Prompt {
  if (loaded.size === 0) return prompt;
  const byMessage = new Map<number, Map<number, Map<number, { data: string; mediaType: string }>>>();
  for (const [file, data] of loaded) {
    const parts = byMessage.get(file.messageIndex) ?? new Map();
    const entries = parts.get(file.partIndex) ?? new Map();
    entries.set(file.entryIndex, { data, mediaType: file.ref.mediaType });
    parts.set(file.partIndex, entries);
    byMessage.set(file.messageIndex, parts);
  }
  return prompt.map((message, messageIndex) => {
    const parts = byMessage.get(messageIndex);
    if (!parts || !Array.isArray(message.content)) return message;
    const content = (message.content as unknown[]).map((part, partIndex) => {
      const files = parts.get(partIndex);
      const entries = files ? toolResultEntries(part) : null;
      if (!files || !entries) return part;
      const value = entries.map((entry, entryIndex) => {
        const file = files.get(entryIndex);
        // The shape core stores a tool's picture in, and sends on from here.
        return file ? { type: "media", data: file.data, mediaType: file.mediaType } : entry;
      });
      const result = part as { output: Record<string, unknown> };
      return { ...result, output: { ...result.output, value } };
    });
    return { ...message, content } as PromptMessage;
  });
}

/**
 * Which tool media go so the rest fit the byte caps. `turnBytes` is the most
 * one request carries, and nothing is exempt from it.
 *
 * The newest tool step's come first, in the order they were read: the model
 * has not seen them, so they take the room before anything older. When that
 * step alone is over the cap, the first ones that fit are kept and the rest
 * go, so the agent sees the start of what it asked for and is told which ones
 * to read again. Then the rest of the turn in progress, newest first, and then
 * earlier turns, newest first and up to `earlierBytes`. Once one is dropped,
 * every older one in its group goes too.
 */
function toolMediaOverBytes(
  media: ToolMediaRef[],
  turnBytes: number,
  earlierBytes: number,
): Set<ToolMediaRef> {
  const dropped = new Set<ToolMediaRef>();
  let spent = 0;
  let freshFull = false;
  for (const ref of media) {
    if (!ref.fresh) continue;
    if (freshFull || spent + ref.bytes > turnBytes) {
      freshFull = true;
      dropped.add(ref);
    } else {
      spent += ref.bytes;
    }
  }
  const turn = { full: freshFull };
  const earlier = { full: false, spent: 0 };
  // Newest first. The turn in progress is later in the prompt than earlier
  // turns, so all of it is weighed before any of them.
  for (let index = media.length - 1; index >= 0; index -= 1) {
    const ref = media[index]!;
    if (ref.fresh) continue;
    const group = ref.current ? turn : earlier;
    const overEarlier = !ref.current && earlier.spent + ref.bytes > earlierBytes;
    if (group.full || overEarlier || spent + ref.bytes > turnBytes) {
      group.full = true;
      dropped.add(ref);
    } else {
      spent += ref.bytes;
      if (!ref.current) earlier.spent += ref.bytes;
    }
  }
  return dropped;
}

function withoutToolMedia(prompt: Prompt, dropped: ReadonlySet<ToolMediaRef>): Prompt {
  if (dropped.size === 0) return prompt;
  // Per tool result: which entries go, and whether the model ever saw them.
  // A dropped one from the newest tool step was never sent at all.
  type Gone = { entries: Set<number>; neverSent: boolean };
  const byMessage = new Map<number, Map<number, Gone>>();
  for (const ref of dropped) {
    const parts = byMessage.get(ref.messageIndex) ?? new Map<number, Gone>();
    const gone = parts.get(ref.partIndex) ?? { entries: new Set<number>(), neverSent: false };
    gone.entries.add(ref.entryIndex);
    if (ref.fresh) gone.neverSent = true;
    parts.set(ref.partIndex, gone);
    byMessage.set(ref.messageIndex, parts);
  }
  return prompt.map((message, messageIndex) => {
    const parts = byMessage.get(messageIndex);
    if (!parts || !Array.isArray(message.content)) return message;
    const content = (message.content as unknown[]).map((part, partIndex) => {
      const gone = parts.get(partIndex);
      const entries = gone ? toolResultEntries(part) : null;
      if (!gone || !entries) return part;
      const value: unknown[] = [];
      let noted = false;
      entries.forEach((entry, entryIndex) => {
        if (!gone.entries.has(entryIndex)) {
          value.push(entry);
        } else if (!noted) {
          // One line per tool result, however many of its files went.
          value.push({
            type: "text",
            text: gone.neverSent ? TOOL_MEDIA_NOT_SENT_NOTE : TOOL_MEDIA_DROPPED_NOTE,
          });
          noted = true;
        }
      });
      const result = part as { output: Record<string, unknown> };
      return { ...result, output: { ...result.output, value } };
    });
    return { ...message, content } as PromptMessage;
  });
}

/** Newest first: later in the prompt is newer. */
function newestFirst(a: Weighed, b: Weighed): number {
  return (
    b.messageIndex - a.messageIndex ||
    b.partIndex - a.partIndex ||
    ((b as Partial<ToolMediaRef>).entryIndex ?? 0) - ((a as Partial<ToolMediaRef>).entryIndex ?? 0)
  );
}

// --- picture sizes -------------------------------------------------------------

const probeCache = new Map<string, { dims: ImageDimensions | null; at: number }>();

/** Clears remembered picture sizes. Tests only. */
export function resetImageProbeCache(): void {
  probeCache.clear();
}

function rememberProbe(key: string, dims: ImageDimensions | null, at: number): void {
  if (probeCache.size >= PROBE_CACHE_MAX) {
    const oldest = probeCache.keys().next().value;
    if (oldest !== undefined) probeCache.delete(oldest);
  }
  probeCache.set(key, { dims, at });
}

/** Reads the head of an attachment URL and returns the picture's size. */
export async function probeImageUrl(url: string): Promise<ImageDimensions | null> {
  const response = await fetch(url, {
    headers: { Range: `bytes=0-${PROBE_HEAD_BYTES - 1}` },
    redirect: "follow",
    signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
  });
  if (!response.ok || !response.body) return null;
  // A server that ignores Range sends the whole file: stop once the head is in.
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  try {
    while (received < PROBE_HEAD_BYTES) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      chunks.push(value);
      received += value.byteLength;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return readImageDimensions(Buffer.concat(chunks));
}

function headBytes(data: unknown): Uint8Array | null {
  if (data instanceof Uint8Array) return data.subarray(0, PROBE_HEAD_BYTES);
  if (typeof data !== "string") return null;
  const comma = data.startsWith("data:") ? data.indexOf(",") : -1;
  if (data.startsWith("data:") && comma < 0) return null;
  // Four base64 characters hold three bytes, so a whole number of quads decodes cleanly.
  const quads = Math.ceil(PROBE_HEAD_BYTES / 3) * 4;
  return Buffer.from(data.slice(comma + 1, comma + 1 + quads), "base64");
}

function urlOf(data: unknown): URL | null {
  if (data instanceof URL) return data;
  if (typeof data !== "string" || !/^https?:\/\//i.test(data)) return null;
  try {
    return new URL(data);
  } catch {
    return null;
  }
}

// --- the processor -------------------------------------------------------------

export class ContextBudget implements Processor<"context-budget"> {
  readonly id = "context-budget" as const;
  readonly name = "ContextBudget";

  private readonly recallMs: number;
  private readonly now: () => number;
  private readonly probe: ImageProbe;
  private readonly toolMediaTurnBytes: number;
  private readonly toolMediaEarlierBytes: number;

  constructor(private readonly options: ContextBudgetOptions) {
    this.toolMediaTurnBytes = options.toolMediaTurnBytes ?? TOOL_MEDIA_TURN_BYTES;
    this.toolMediaEarlierBytes = options.toolMediaEarlierBytes ?? TOOL_MEDIA_EARLIER_BYTES;
    this.recallMs = options.groupAttachmentRecallMs ?? GROUP_ATTACHMENT_RECALL_MS;
    this.now = options.now ?? Date.now;
    this.probe = options.probe ?? probeImageUrl;
  }

  /**
   * Callers that never reach the prompt stage (legacy generate, processor
   * workflows) get core's stored-message trimming. Core returns at once when
   * the prompt stage will run, so this never trims twice.
   */
  async processInputStep(args: ProcessInputStepArgs): Promise<void> {
    await new TokenLimiterProcessor(this.options.budget).processInputStep(args);
  }

  async processLLMRequest(args: ProcessLLMRequestArgs): Promise<ProcessLLMRequestResult> {
    let prompt = args.prompt;
    let limit = this.options.budget;
    try {
      prompt = await this.withStoredFiles(args);
    } catch (err) {
      // The notes stay: the model is told to open the files again.
      console.warn(
        "[context-budget] could not load the files this conversation points at:",
        err instanceof Error ? err.message : err,
      );
    }
    try {
      const shaped = await this.shape({ ...args, prompt } as ProcessLLMRequestArgs);
      prompt = shaped.prompt;
      limit = shaped.limit;
    } catch (err) {
      console.warn(
        "[context-budget] could not size this prompt's attachments; trimming by text only:",
        err instanceof Error ? err.message : err,
      );
    }
    const trimmed = await new TokenLimiterProcessor(limit).processLLMRequest({ ...args, prompt });
    if (trimmed?.prompt) return { prompt: trimmed.prompt };
    return prompt === args.prompt ? undefined : { prompt };
  }

  /**
   * Step 0: the prompt with the files it holds as pointers loaded back from
   * disk. They are weighed together with the bytes already in the prompt, by
   * the rule of step 2, and only the ones that rule keeps are read, so a
   * thread that points at 30 MB of pages reads a few MB of them. A file that
   * changed or is gone stays a note.
   */
  private async withStoredFiles(args: ProcessLLMRequestArgs): Promise<Prompt> {
    const root = this.options.filesRoot;
    if (!root || !args.messageList) return args.prompt;
    const refsByCall = fileRefsByToolCall(args.messageList.get.all.db() as unknown[]);
    if (refsByCall.size === 0) return args.prompt;
    const stored = collectStoredFiles(args.prompt, refsByCall);
    if (stored.length === 0) return args.prompt;

    const weighed: ToolMediaRef[] = [...collectToolMedia(args.prompt), ...stored].sort(promptOrder);
    const over = toolMediaOverBytes(weighed, this.toolMediaTurnBytes, this.toolMediaEarlierBytes);
    const loaded = new Map<StoredFile, string>();
    for (const file of stored) {
      if (over.has(file)) continue;
      const data = await loadFileRef(root, file.ref);
      if (data !== null) loaded.set(file, data);
    }
    return withLoadedFiles(args.prompt, loaded);
  }

  private async shape(args: ProcessLLMRequestArgs): Promise<{ prompt: Prompt; limit: number }> {
    const { budget } = this.options;
    const files = collectUserFiles(args.prompt, provenanceOf(args.messageList));
    const media = collectToolMedia(args.prompt);
    if (files.length === 0 && media.length === 0) return { prompt: args.prompt, limit: budget };

    const dropped: FileRef[] = [];
    let candidates = files;

    // 1. A group's older files leave. A file that cannot be traced to a stored
    //    message has no date and is kept: step 2 still bounds it.
    if (this.options.groupTurn) {
      const cutoff = this.now() - this.recallMs;
      candidates = [];
      for (const file of files) {
        if (!file.current && file.attachedAt !== null && file.attachedAt < cutoff) dropped.push(file);
        else candidates.push(file);
      }
    }

    // 2. What tools returned, by its size in bytes.
    const droppedMedia = toolMediaOverBytes(media, this.toolMediaTurnBytes, this.toolMediaEarlierBytes);

    // 3. Pictures at their real cost, newest first, within half the budget.
    let excess = 0;
    if (countsImagesByPatches(this.options.model, args.model)) {
      const imageBudget = Math.floor(budget / 2);
      const fileImages = candidates.filter((file) => file.isImage);
      const toolImages = media.filter((ref) => ref.isImage && !droppedMedia.has(ref));
      const fromTool = new Set<Weighed>(toolImages);
      const mine: Weighed[] = [
        ...fileImages.filter((file) => file.current),
        ...toolImages.filter((ref) => ref.fresh),
      ];
      await this.size(mine);
      let spent = mine.reduce((sum, picture) => sum + picture.tokens, 0);
      const earlier: Weighed[] = [
        ...fileImages.filter((file) => !file.current),
        ...toolImages.filter((ref) => !ref.fresh),
      ].sort(newestFirst);
      let full = false;
      for (let start = 0; start < earlier.length; start += PROBE_CONCURRENCY) {
        const batch = earlier.slice(start, start + PROBE_CONCURRENCY);
        // Once the budget is spent, older pictures go without being fetched.
        if (!full) await this.size(batch);
        for (const picture of batch) {
          if (full || spent + picture.tokens > imageBudget) {
            full = true;
            if (fromTool.has(picture)) droppedMedia.add(picture as ToolMediaRef);
            else dropped.push(picture as FileRef);
          } else {
            spent += picture.tokens;
          }
        }
      }
      const gone = new Set<Weighed>([...dropped, ...droppedMedia]);
      for (const picture of [...fileImages, ...toolImages]) {
        if (!gone.has(picture)) excess += Math.max(0, picture.tokens - FLAT_IMAGE_TOKENS);
      }
    }

    // 4. Text is trimmed against what is left after the pictures.
    const limit = Math.max(budget - excess, Math.floor(budget * MIN_TEXT_BUDGET_SHARE));
    return {
      prompt: withoutToolMedia(withoutFiles(args.prompt, dropped), droppedMedia),
      limit,
    };
  }

  /** Sets `tokens` on each picture from its size; an unreadable one gets the cautious default. */
  private async size(pictures: Weighed[]): Promise<void> {
    await Promise.all(
      pictures.map(async (picture) => {
        const dims = await this.dimensions(picture.data).catch(() => null);
        picture.tokens = dims ? imagePatchTokens(dims) : UNKNOWN_IMAGE_TOKENS;
      }),
    );
  }

  private async dimensions(data: unknown): Promise<ImageDimensions | null> {
    const url = urlOf(data);
    if (!url) {
      const head = headBytes(data);
      return head ? readImageDimensions(head) : null;
    }
    // Only the control plane's attachment URLs are fetched: the runtime never
    // follows an address just because a message carried it.
    if (!this.options.appOrigin || url.origin !== this.options.appOrigin) return null;
    const key = `${url.origin}${url.pathname}?variant=${url.searchParams.get("variant") ?? ""}`;
    const at = this.now();
    const cached = probeCache.get(key);
    if (cached && (cached.dims || at - cached.at < PROBE_RETRY_MS)) return cached.dims;
    const dims = await this.probe(url.toString()).catch(() => null);
    rememberProbe(key, dims, at);
    return dims;
  }
}
