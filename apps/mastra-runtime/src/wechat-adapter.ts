// WeChat (ClawBot / iLink) adapter for the Chat SDK.
//
// One agent ↔ one personal WeChat: the member who connects scans a QR code
// in WeChat (wechat-register.ts), and a ClawBot chat in their WeChat now talks
// to this agent. 1-on-1 only — ClawBot has no group chats.
//
// Transport: iLink delivers messages by long-poll only (wechat-ilink.ts), so
// the adapter is registered with `gateway: true` and core runs
// `startGatewayListener` inside its reconnect loop. Unlike the Discord adapter
// (discord-gateway.ts) the loop here is ours, so it is built to the lifecycle
// core needs from the start:
//   * `disconnect()` aborts the in-flight poll and PARKS core's restart loop
//     for good — a reload must never leave a retired adapter polling (iLink
//     would hand each message to whichever poll asks first, and the stale
//     agent would answer with stale instructions).
//   * Failures back off inside the loop (2 s, then 30 s after three in a
//     row); a stale token (errcode -14 — the person must scan again) is
//     recorded for the control plane and retried hourly, like the reference
//     client.
//   * The `get_updates_buf` cursor and each sender's latest `context_token`
//     live on the volume (`<root>/channels/wechat/<slug>.json`), so a restart
//     neither drops nor replays messages, and the agent can still answer a
//     message that arrived just before it.
//
// Platform constraints that shape this adapter:
//   * Only the scanning WeChat user may talk to the agent: anything else is
//     dropped (the reference client's owner allow-list).
//   * Replies need the `context_token` of the person's last message, and
//     WeChat only honours it for ~24 hours — so the agent answers, it cannot
//     start conversations. A post with no token fails with a clear message.
//   * No markdown, no edits, no reactions → plain text (LINE's renderer),
//     `editMessage` throws (buffered post), the ack is the typing indicator
//     (kept alive every 5 s, as WeChat drops it quickly).
//
// Credentials are PER-AGENT env vars (`WECHAT_BOT_TOKEN__<SLUG>` etc.,
// secrets.ts `wechat` namespace), read live on every call.

import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

import { Message, parseMarkdown } from "chat";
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
} from "chat";

import { createAdapterAttachmentHydrator } from "./adapter-attachments.js";
import type { HydratableMessage } from "./lark-attachments.js";
import {
  cardFallbackText,
  chunkLineText,
  renderAstForLine,
  renderMarkdownForLine,
} from "./line-adapter.js";
import { outboundFileBuffer, outboundMimeType, type OutboundFile } from "./outbound-files.js";
import {
  downloadMedia,
  getTypingTicket,
  getUpdates,
  ILINK_BASE_URL,
  ItemType,
  MessageType,
  notifySession,
  sendMessage,
  sendTyping,
  STALE_TOKEN_ERRCODE,
  TypingStatus,
  UploadMediaType,
  uploadMedia,
  type CdnMedia,
  type IlinkAccount,
  type IlinkItem,
  type IlinkMessage,
} from "./wechat-ilink.js";
import { appendToMessage } from "./message-text.js";
import { voiceAudioFrom } from "./wechat-voice.js";

// WeChat caps a text message well above this; long answers read better split.
const TEXT_LIMIT = 1800;
const MAX_MEDIA_BYTES = 20 * 1024 * 1024;
const RETRY_DELAY_MS = 2_000;
const BACKOFF_DELAY_MS = 30_000;
const STALE_TOKEN_PAUSE_MS = 60 * 60_000;
const MAX_CONSECUTIVE_FAILURES = 3;
const TYPING_KEEPALIVE_MS = 5_000;
const TYPING_MAX_MS = 3 * 60_000;
const TYPING_TICKET_TTL_MS = 60 * 60_000;
// WeChat honours a context token for about a day; past that a reply fails.
const CONTEXT_TOKEN_TTL_MS = 24 * 60 * 60_000;
const SEEN_LRU_SIZE = 512;

export type WechatThreadId = { userId: string };

export type WechatAdapterConfig = {
  agentSlug: string;
  /** Env var NAMES (not values) holding the account credentials. */
  envKeys: { botToken: string; ownerId: string; baseUrl: string };
  /** Bot display name (the agent's name). */
  userName: string;
  /** Where the cursor + context tokens persist (the runtime volume). */
  stateFile: string;
};

/**
 * Env var names holding an agent's WeChat account. Same slug→suffix
 * transform as every other channel.
 */
export function wechatSecretKeys(agentSlug: string): {
  botToken: string;
  botId: string;
  ownerId: string;
  baseUrl: string;
} {
  const suffix = agentSlug.toUpperCase().replace(/[^A-Z0-9]+/g, "_");
  return {
    botToken: `WECHAT_BOT_TOKEN__${suffix}`,
    botId: `WECHAT_BOT_ID__${suffix}`,
    ownerId: `WECHAT_OWNER_ID__${suffix}`,
    baseUrl: `WECHAT_BASE_URL__${suffix}`,
  };
}

/** Where an agent's cursor + context tokens live on the volume. */
export function wechatStateFile(rootDir: string, agentSlug: string): string {
  return path.join(rootDir, "channels", "wechat", `${agentSlug}.json`);
}

/** Last receive failure per agent, for the control plane's card. */
const wechatConnectErrors = new Map<string, string>();

export function getWechatConnectError(agentSlug: string): string | null {
  return wechatConnectErrors.get(agentSlug) ?? null;
}

export function clearWechatConnectError(agentSlug: string): void {
  wechatConnectErrors.delete(agentSlug);
}

type PersistedState = {
  cursor: string;
  contextTokens: Record<string, { token: string; at: number }>;
};

/**
 * A voice note WeChat sent without its own transcript but with the recording
 * (wechat-voice.ts): the recording is downloaded and transcribed instead.
 */
function voiceRecording(item: IlinkItem): CdnMedia | null {
  if (item.type !== ItemType.VOICE || item.voice_item?.text?.trim()) return null;
  const media = item.voice_item?.media;
  return media && (media.encrypt_query_param || media.full_url) ? media : null;
}

/**
 * The agent-facing text of an inbound message. Exported for tests.
 * Text verbatim; a voice note as WeChat's own transcript when it sent one,
 * else as a bare marker that the saved recording's note follows (the
 * hydrator adds it); a quoted message as a short lead-in so the agent knows
 * what is answered.
 */
export function inboundText(items: IlinkItem[] | undefined): string {
  const parts: string[] = [];
  for (const item of items ?? []) {
    if (item.ref_msg) {
      const quoted = [item.ref_msg.title, item.ref_msg.message_item?.text_item?.text]
        .filter((value): value is string => Boolean(value?.trim()))
        .join(" | ");
      if (quoted) parts.push(`[replying to: ${quoted}]`);
    }
    if (item.type === ItemType.TEXT && item.text_item?.text) parts.push(item.text_item.text);
    if (item.type === ItemType.VOICE) {
      const transcript = item.voice_item?.text?.trim();
      parts.push(
        transcript
          ? `[voice message] ${transcript}`
          : voiceRecording(item)
            ? "[voice message]"
            : "[voice message — WeChat sent no transcript]",
      );
    }
  }
  return parts.join("\n").trim();
}

/** Magic-byte sniff for the image formats WeChat sends. */
function sniffImageMime(bytes: Buffer): string {
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return "image/png";
  if (bytes[0] === 0x47 && bytes[1] === 0x49) return "image/gif";
  if (bytes.subarray(8, 12).toString("ascii") === "WEBP") return "image/webp";
  return "image/jpeg";
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });
}

type TypingState = { timer: ReturnType<typeof setInterval>; stopAt: number; ticket: string };

export class WechatAdapter implements Adapter<WechatThreadId, IlinkMessage> {
  readonly name = "wechat";
  readonly userName: string;
  /** Per-channel lock: one agent turn at a time per WeChat chat. */
  readonly lockScope = "channel" as const;

  private readonly agentSlug: string;
  private readonly envKeys: WechatAdapterConfig["envKeys"];
  private readonly stateFile: string;
  private readonly retired = new AbortController();
  private readonly hydrator: (message: HydratableMessage) => Promise<void>;
  private chat: ChatInstance | null = null;
  private state: PersistedState | null = null;
  private readonly seen: string[] = [];
  private readonly seenSet = new Set<string>();
  private readonly typingTickets = new Map<string, { ticket: string; at: number }>();
  private readonly typing = new Map<string, TypingState>();
  private warnedStranger = false;

  constructor(config: WechatAdapterConfig) {
    this.agentSlug = config.agentSlug;
    this.envKeys = config.envKeys;
    this.userName = config.userName;
    this.stateFile = config.stateFile;
    this.hydrator = createAdapterAttachmentHydrator({ agentSlug: config.agentSlug, platform: "wechat" });
  }

  private account(): IlinkAccount {
    const token = process.env[this.envKeys.botToken];
    if (!token) throw new Error(`WeChat is not connected for agent ${this.agentSlug}`);
    return { token, baseUrl: process.env[this.envKeys.baseUrl] || ILINK_BASE_URL };
  }

  async initialize(chat: ChatInstance): Promise<void> {
    this.chat = chat;
  }

  async handleWebhook(): Promise<Response> {
    // iLink has no push delivery — everything arrives over the poll loop.
    return new Response(JSON.stringify({ error: "wechat has no webhook transport" }), {
      status: 404,
      headers: { "content-type": "application/json" },
    });
  }

  /**
   * Retire this adapter (reload / disconnect): cancel the in-flight poll,
   * stop typing, and make every later `startGatewayListener` park.
   */
  async disconnect(): Promise<void> {
    if (this.retired.signal.aborted) return;
    this.retired.abort();
    for (const userId of [...this.typing.keys()]) this.stopTyping(userId);
  }

  async startGatewayListener(
    options: { waitUntil?: (task: Promise<unknown>) => void },
    durationMs = 24 * 60 * 60_000,
    abortSignal?: AbortSignal,
  ): Promise<Response> {
    if (this.retired.signal.aborted) {
      // Parks core's reconnect loop for good: it waits on this forever.
      options.waitUntil?.(new Promise(() => {}));
      return new Response(JSON.stringify({ status: "disconnected" }), { status: 200 });
    }
    const session = AbortSignal.any([
      this.retired.signal,
      AbortSignal.timeout(durationMs),
      ...(abortSignal ? [abortSignal] : []),
    ]);
    options.waitUntil?.(this.runPollLoop(session));
    return new Response(JSON.stringify({ status: "listening" }), { status: 200 });
  }

  private async runPollLoop(signal: AbortSignal): Promise<void> {
    const state = await this.loadState();
    try {
      await notifySession(this.account(), "start");
    } catch {
      // Advisory only; the poll below reports anything that matters.
    }
    let failures = 0;
    while (!signal.aborted) {
      let account: IlinkAccount;
      try {
        account = this.account();
      } catch {
        // Disconnected underneath us; the reload retiring this adapter is on
        // its way. Wait rather than return: core restarts a listener that
        // ends at once, and an instant return would spin that loop.
        await sleep(BACKOFF_DELAY_MS, signal);
        continue;
      }
      try {
        const response = await getUpdates(account, state.cursor, { signal });
        if (signal.aborted) return;
        const code = response.errcode ?? response.ret ?? 0;
        if (code === STALE_TOKEN_ERRCODE) {
          wechatConnectErrors.set(
            this.agentSlug,
            "WeChat signed this connection out. Disconnect and scan the QR code again to reconnect.",
          );
          await sleep(STALE_TOKEN_PAUSE_MS, signal);
          continue;
        }
        if (code !== 0) throw new Error(`getupdates ret=${code} ${response.errmsg ?? ""}`.trim());
        failures = 0;
        wechatConnectErrors.delete(this.agentSlug);
        if (response.get_updates_buf) {
          state.cursor = response.get_updates_buf;
          await this.saveState();
        }
        for (const message of response.msgs ?? []) await this.receive(message);
      } catch (err) {
        if (signal.aborted) return;
        failures += 1;
        console.warn(
          `[wechat] agent ${this.agentSlug}: receive failed (${failures}):`,
          err instanceof Error ? err.message : err,
        );
        if (failures >= MAX_CONSECUTIVE_FAILURES) {
          wechatConnectErrors.set(
            this.agentSlug,
            `Can't reach WeChat: ${err instanceof Error ? err.message.slice(0, 160) : String(err)}`,
          );
          failures = 0;
          await sleep(BACKOFF_DELAY_MS, signal);
        } else {
          await sleep(RETRY_DELAY_MS, signal);
        }
      }
    }
  }

  /** Inbound filter + hand-off into the pipeline. Exported via the class for tests. */
  async receive(message: IlinkMessage): Promise<void> {
    if (message.message_type !== MessageType.USER || message.group_id) return;
    const from = message.from_user_id ?? "";
    const owner = process.env[this.envKeys.ownerId];
    if (!from || (owner && from !== owner)) {
      if (!this.warnedStranger) {
        this.warnedStranger = true;
        console.warn(`[wechat] agent ${this.agentSlug}: ignoring a message from someone other than the connected WeChat user`);
      }
      return;
    }
    const id = message.message_id ?? message.item_list?.find((item) => item.msg_id)?.msg_id;
    if (id && this.alreadySeen(id)) return;
    if (message.context_token) {
      const state = await this.loadState();
      state.contextTokens[from] = { token: message.context_token, at: Date.now() };
      await this.saveState();
    }
    const chat = this.chat;
    if (!chat) return;
    const threadId = this.encodeThreadId({ userId: from });
    await chat.processMessage(this, threadId, this.toMessage(message, id), {
      waitUntil: (task) =>
        void task.catch((err) => {
          console.error(`[wechat] agent ${this.agentSlug}: message processing failed:`, err);
        }),
    });
  }

  parseMessage(raw: IlinkMessage): Message<IlinkMessage> {
    return this.toMessage(raw, raw.message_id);
  }

  private toMessage(message: IlinkMessage, id: string | undefined): Message<IlinkMessage> {
    const from = message.from_user_id ?? "";
    const text = inboundText(message.item_list);
    return new Message<IlinkMessage>({
      id: id ?? `wechat-${message.create_time_ms ?? Date.now()}`,
      threadId: this.encodeThreadId({ userId: from }),
      text,
      formatted: parseMarkdown(text),
      raw: message,
      author: {
        userId: from,
        // iLink gives no profile name; the control plane knows which member
        // connected this account and labels the thread with it.
        userName: "",
        fullName: "",
        isBot: false,
        isMe: false,
      },
      metadata: {
        dateSent: message.create_time_ms ? new Date(message.create_time_ms) : new Date(),
        edited: false,
      },
      attachments: this.inboundAttachments(message.item_list),
    });
  }

  private inboundAttachments(items: IlinkItem[] | undefined): Attachment[] {
    const attachments: Attachment[] = [];
    for (const item of items ?? []) {
      if (item.type === ItemType.IMAGE && item.image_item?.media) {
        const media = item.image_item.media;
        const hexKey = item.image_item.aeskey;
        attachments.push({
          type: "image",
          fetchData: () => downloadMedia(media, { maxBytes: MAX_MEDIA_BYTES, ...(hexKey ? { hexKey } : {}) }),
        });
      } else if (item.type === ItemType.FILE && item.file_item?.media) {
        const media = item.file_item.media;
        const size = Number(item.file_item.len);
        attachments.push({
          type: "file",
          ...(item.file_item.file_name ? { name: item.file_item.file_name } : {}),
          ...(Number.isFinite(size) && size > 0 ? { size } : {}),
          fetchData: () => downloadMedia(media, { maxBytes: MAX_MEDIA_BYTES }),
        });
      } else if (item.type === ItemType.VIDEO && item.video_item?.media) {
        const media = item.video_item.media;
        attachments.push({
          type: "video",
          name: "video.mp4",
          mimeType: "video/mp4",
          fetchData: () => downloadMedia(media, { maxBytes: MAX_MEDIA_BYTES }),
        });
      }
      if (item.type === ItemType.VOICE && !item.voice_item?.text?.trim()) {
        // WeChat's transcript is optional. Without it, the recording (SILK/Opus)
        // is fetched here and decoded to WAV in hydrateInboundAttachments,
        // for the agent's `transcribe_audio`.
        const media = voiceRecording(item);
        console.log(
          `[wechat] agent ${this.agentSlug}: voice note without WeChat's transcript (recording ${media ? "present" : "missing"}, encode_type=${item.voice_item?.encode_type ?? "-"}, playtime_ms=${item.voice_item?.playtime ?? "-"})`,
        );
        if (media) {
          attachments.push({
            type: "audio",
            name: "voice.bin",
            fetchData: () => downloadMedia(media, { maxBytes: MAX_MEDIA_BYTES }),
          });
        }
      }
      // A voice note WITH WeChat's transcript is that text: no download.
    }
    return attachments;
  }

  /**
   * Inbound media hydration. Images arrive with no declared format, so each
   * one is fetched once here to read its real type before the shared
   * hydrator (adapter-attachments.ts) caps the inline copy and saves the
   * original to the workspace and Drive.
   */
  async hydrateInboundAttachments(message: HydratableMessage): Promise<void> {
    await this.decodeVoiceRecordings(message);
    for (const attachment of message.attachments) {
      if (attachment.type !== "image" || attachment.mimeType || !attachment.fetchData) continue;
      try {
        const bytes = await attachment.fetchData();
        attachment.mimeType = sniffImageMime(bytes);
        attachment.name ??= `image.${attachment.mimeType.split("/")[1]}`;
        attachment.fetchData = () => Promise.resolve(bytes);
      } catch (err) {
        console.warn(
          `[wechat] agent ${this.agentSlug}: image download failed (message ${message.id}):`,
          err instanceof Error ? err.message : err,
        );
      }
    }
    await this.hydrator(message);
  }

  /**
   * A voice recording (attached by inboundAttachments without a type) becomes
   * a WAV the shared hydrator saves and describes, pointing the agent at
   * `transcribe_audio`. One that can't be fetched or decoded leaves the list,
   * and the agent is told to ask for the words instead.
   */
  private async decodeVoiceRecordings(message: HydratableMessage): Promise<void> {
    for (let i = message.attachments.length - 1; i >= 0; i -= 1) {
      const attachment = message.attachments[i]!;
      if (attachment.type !== "audio" || attachment.mimeType || !attachment.fetchData) continue;
      try {
        const audio = await voiceAudioFrom(await attachment.fetchData());
        attachment.mimeType = audio.mimeType;
        attachment.name = audio.name;
        attachment.size = audio.bytes.byteLength;
        attachment.fetchData = () => Promise.resolve(audio.bytes);
        console.log(
          `[wechat] agent ${this.agentSlug}: voice recording ready (message ${message.id}, ${audio.mimeType}, ${audio.durationMs ?? "?"} ms)`,
        );
      } catch (err) {
        console.warn(
          `[wechat] agent ${this.agentSlug}: voice recording unusable (message ${message.id}):`,
          err instanceof Error ? err.message : err,
        );
        message.attachments.splice(i, 1);
        appendToMessage(
          message,
          "[the voice recording could not be opened, so you can't hear it: ask the person to type it or send it again]",
        );
      }
    }
  }

  encodeThreadId(platformData: WechatThreadId): string {
    return `wechat:${platformData.userId}`;
  }

  decodeThreadId(threadId: string): WechatThreadId {
    return { userId: threadId.replace(/^wechat:/, "") };
  }

  channelIdFromThreadId(threadId: string): string {
    return threadId;
  }

  isDM(): boolean {
    return true;
  }

  async openDM(userId: string): Promise<string> {
    return this.encodeThreadId({ userId });
  }

  async postMessage(
    threadId: string,
    message: AdapterPostableMessage,
  ): Promise<RawMessage<IlinkMessage>> {
    const { userId } = this.decodeThreadId(threadId);
    this.stopTyping(userId);
    const contextToken = await this.contextTokenFor(userId);
    if (!contextToken) {
      throw new Error(
        "WeChat only lets the agent reply within 24 hours of your last message — send it a message in the ClawBot chat first.",
      );
    }
    const account = this.account();
    const candidate =
      message && typeof message === "object" ? (message as { files?: unknown }).files : null;
    const files: OutboundFile[] = Array.isArray(candidate) ? candidate : [];
    const items: IlinkItem[] = [];
    for (const file of files) {
      const item = await this.outboundMediaItem(account, userId, file);
      if (item) items.push(item);
    }
    for (const chunk of chunkLineText(this.renderPostable(message), TEXT_LIMIT)) {
      items.push({ type: ItemType.TEXT, text_item: { text: chunk } });
    }
    if (items.length === 0) {
      if (files.length > 0) {
        throw new Error(`WeChat outbound post carried ${files.length} file(s), none could be sent`);
      }
      items.push({ type: ItemType.TEXT, text_item: { text: " " } });
    }
    // One item per call, like the reference client.
    let sentId: string | null = null;
    for (const item of items) {
      const id = await sendMessage(account, { to: userId, contextToken, items: [item] });
      sentId ??= id;
    }
    return { id: sentId ?? `wechat-sent-${Date.now()}`, raw: {} as IlinkMessage, threadId };
  }

  /**
   * Encrypt + upload one outgoing file through WeChat's CDN. Images go out as
   * photos, MP4s as videos, everything else as a file. Best-effort per file.
   */
  private async outboundMediaItem(
    account: IlinkAccount,
    userId: string,
    file: OutboundFile,
  ): Promise<IlinkItem | null> {
    const filename = typeof file.filename === "string" && file.filename ? file.filename : "attachment";
    try {
      const bytes = await outboundFileBuffer(file.data);
      if (!bytes) return null;
      if (bytes.byteLength > MAX_MEDIA_BYTES) {
        console.error(`[wechat-adapter] outbound file ${filename} exceeds the size cap; skipping`);
        return null;
      }
      const mimeType = outboundMimeType(file);
      if (mimeType.startsWith("image/")) {
        const uploaded = await uploadMedia(account, { bytes, toUserId: userId, mediaType: UploadMediaType.IMAGE });
        return { type: ItemType.IMAGE, image_item: { media: uploaded.media, mid_size: uploaded.cipherSize } };
      }
      if (mimeType === "video/mp4") {
        const uploaded = await uploadMedia(account, { bytes, toUserId: userId, mediaType: UploadMediaType.VIDEO });
        return { type: ItemType.VIDEO, video_item: { media: uploaded.media } };
      }
      const uploaded = await uploadMedia(account, { bytes, toUserId: userId, mediaType: UploadMediaType.FILE });
      return {
        type: ItemType.FILE,
        file_item: { media: uploaded.media, file_name: filename, len: String(uploaded.rawSize) },
      };
    } catch (err) {
      console.error(`[wechat-adapter] outbound file ${filename} failed to send:`, err);
      return null;
    }
  }

  private async contextTokenFor(userId: string): Promise<string | null> {
    const entry = (await this.loadState()).contextTokens[userId];
    if (!entry || Date.now() - entry.at > CONTEXT_TOKEN_TTL_MS) return null;
    return entry.token;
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
      // Approval cards render as inert text: the run stays suspended and is
      // approved from the web app — WeChat must never auto-approve.
      const fallback = "fallbackText" in message ? message.fallbackText : undefined;
      return fallback || cardFallbackText(message.card) || "[card]";
    }
    return cardFallbackText(message) || "[card]";
  }

  async editMessage(): Promise<RawMessage<IlinkMessage>> {
    throw new Error("WeChat does not support editing messages");
  }

  async deleteMessage(): Promise<void> {
    throw new Error("WeChat does not support deleting messages");
  }

  async fetchMessages(_threadId: string, _options?: FetchOptions): Promise<FetchResult<IlinkMessage>> {
    // Runtime memory is the record of the conversation.
    return { messages: [] };
  }

  async fetchThread(threadId: string): Promise<ThreadInfo> {
    return { id: threadId, channelId: threadId, isDM: true, metadata: {} };
  }

  async addReaction(): Promise<void> {}

  async removeReaction(): Promise<void> {}

  /**
   * The "working on it" ack: WeChat's typing indicator, refreshed every 5 s
   * (it lapses quickly) until the reply posts or 3 minutes pass. Cosmetic —
   * never lets a failure reach the turn.
   */
  async startTyping(threadId: string, status?: string): Promise<void> {
    const { userId } = this.decodeThreadId(threadId);
    // Core sends an empty status when a run ends, meaning "clear it". Treating it
    // as a start would keep "typing" alive for 3 minutes after the agent answered.
    if (status === "") {
      this.stopTyping(userId);
      return;
    }
    try {
      const ticket = await this.typingTicket(userId);
      if (!ticket) return;
      const account = this.account();
      const send = () =>
        void sendTyping(account, { userId, ticket, status: TypingStatus.TYPING }).catch(() => undefined);
      this.stopTyping(userId, { quiet: true });
      send();
      const stopAt = Date.now() + TYPING_MAX_MS;
      const timer = setInterval(() => {
        if (Date.now() > stopAt || this.retired.signal.aborted) this.stopTyping(userId);
        else send();
      }, TYPING_KEEPALIVE_MS);
      timer.unref?.();
      this.typing.set(userId, { timer, stopAt, ticket });
    } catch {
      // Cosmetic.
    }
  }

  private stopTyping(userId: string, options: { quiet?: boolean } = {}): void {
    const state = this.typing.get(userId);
    if (!state) return;
    clearInterval(state.timer);
    this.typing.delete(userId);
    if (options.quiet) return;
    try {
      void sendTyping(this.account(), { userId, ticket: state.ticket, status: TypingStatus.CANCEL }).catch(
        () => undefined,
      );
    } catch {
      // Not connected any more — nothing to cancel.
    }
  }

  private async typingTicket(userId: string): Promise<string | null> {
    const cached = this.typingTickets.get(userId);
    if (cached && Date.now() - cached.at < TYPING_TICKET_TTL_MS) return cached.ticket;
    const ticket = await getTypingTicket(this.account(), userId, (await this.contextTokenFor(userId)) ?? undefined);
    if (ticket) this.typingTickets.set(userId, { ticket, at: Date.now() });
    return ticket;
  }

  private async loadState(): Promise<PersistedState> {
    if (this.state) return this.state;
    try {
      const parsed = JSON.parse(await readFile(this.stateFile, "utf8")) as Partial<PersistedState>;
      this.state = {
        cursor: typeof parsed.cursor === "string" ? parsed.cursor : "",
        contextTokens:
          parsed.contextTokens && typeof parsed.contextTokens === "object" ? parsed.contextTokens : {},
      };
    } catch {
      this.state = { cursor: "", contextTokens: {} };
    }
    return this.state;
  }

  private async saveState(): Promise<void> {
    if (!this.state) return;
    try {
      await mkdir(path.dirname(this.stateFile), { recursive: true });
      // Atomic replace: a crash mid-write never leaves a half-written cursor.
      const tmp = `${this.stateFile}.${process.pid}.tmp`;
      await writeFile(tmp, JSON.stringify(this.state), "utf8");
      await rename(tmp, this.stateFile);
    } catch (err) {
      console.warn(
        `[wechat] agent ${this.agentSlug}: could not persist channel state:`,
        err instanceof Error ? err.message : err,
      );
    }
  }

  private alreadySeen(id: string): boolean {
    if (this.seenSet.has(id)) return true;
    this.seenSet.add(id);
    this.seen.push(id);
    if (this.seen.length > SEEN_LRU_SIZE) {
      const evicted = this.seen.shift();
      if (evicted) this.seenSet.delete(evicted);
    }
    return false;
  }
}

export function createWechatAdapter(config: WechatAdapterConfig): WechatAdapter {
  return new WechatAdapter(config);
}
