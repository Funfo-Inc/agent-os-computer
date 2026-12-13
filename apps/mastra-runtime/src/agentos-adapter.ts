// The `agentos` Chat SDK adapter: Agent OS's own conversations (HQ groups
// first, project discussions next) as a chat platform, so an agent answers
// there on the same channel path as in a Lark group
// (docs/plans/robust-group-chat.md).
//
// Transport: the control plane's turn dispatcher POSTs a turn delivery to
// `/api/agents/<slug>/channels/agentos/webhook` with the tenant's gateway
// secret (server.ts guards every non-public path with it; this one is not
// carved out). `handleWebhook` feeds the delivery into the Chat SDK pipeline
// as one inbound message and answers once core has accepted it: a run
// started, or the message joined the run already going (a follow-up
// redirects the turn in progress, like a Lark DM). Everything the agent
// writes back goes to `/api/runtime/turns/<id>/…`, keyed by the turn.
//
// What keeps it robust lives in agentos-turns.ts: one run per conversation,
// a redelivery of a turn already running is accepted without running it
// twice, heartbeats renew the turn's lease, and the turn's end is reported
// until the control plane has it. Chat SDK dedupe is bypassed on purpose
// (`deduplicate: false`): its keys survive a restart, and a redelivery after
// a lost run must not be dropped as a duplicate.
//
// The reply is the live card (live-card.ts with agentos-card.ts's sink): its
// writes carry their run's turn binding, so a card always lands on the turn
// its run belongs to, even across a redirect race.

import { randomUUID } from "node:crypto";

import { Message, parseMarkdown, stringifyMarkdown } from "chat";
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
import type { MastraCompositeStore } from "@mastra/core/storage";

import { AGENTOS_BODY_LIMIT, isAgentOsCardMessage, type AgentOsCard } from "./agentos-card.js";
import { agentosTurns, controlPlaneTurnApi, TurnBinding, type TurnApi, type TurnRegistry } from "./agentos-turns.js";
import { uploadChannelMedia } from "./channel-media.js";
import { outboundFileBuffer, outboundMimeType, type OutboundFile } from "./outbound-files.js";

export const AGENTOS_PLATFORM = "agentos";
/** Waits between attempts of one write when the control plane blips. */
const WRITE_RETRY_DELAYS_MS = [500, 1_500];
const THREAD_PREFIX = "agentos:";

/** The delivery body (src/lib/feed/turns/delivery.ts `TurnDeliveryBody`). */
export type AgentOsDelivery = {
  version: 1;
  type: "turn.deliver";
  turn: {
    id: string;
    agentSlug: string;
    attempt: number;
    redelivery: boolean;
    joinsRunningTurn: boolean;
    requestedBy: string | null;
    locale: string | null;
  };
  conversation: { key: string; surface: string; id: string; title: string };
  memory: { thread: string | null; resource: string };
  asker: { id: string; name: string | null; email: string | null } | null;
  requestContext: Record<string, string>;
  instructions: string;
  context: string | null;
  messages: {
    id: string;
    parentId: string | null;
    text: string;
    body: string;
    createdAt: string;
    author: { kind: "person" | "agent"; id: string | null; name: string | null };
    /** Files sent with the message. Only a conversation in another app sends them (0.307.0). */
    files?: AgentOsFile[];
  }[];
};

/**
 * A file sent with a message, at an address this agent computer downloads
 * from: the control plane's own copy, made for this delivery. Never an
 * address somebody outside wrote.
 */
export type AgentOsFile = { name: string; type: string | null; size: number | null; url: string };

/** Files one message may carry (the client API's own limit). */
const MAX_DELIVERY_FILES = 20;
/** The largest file taken, as for every other channel (adapter-attachments.ts). */
export const MAX_DELIVERY_FILE_BYTES = 20 * 1024 * 1024;
const DELIVERY_FILE_TIMEOUT_MS = 60_000;

function parseFiles(raw: unknown): AgentOsFile[] {
  if (!Array.isArray(raw)) return [];
  const files: AgentOsFile[] = [];
  for (const item of raw.slice(0, MAX_DELIVERY_FILES)) {
    const file = (item ?? {}) as Record<string, unknown>;
    if (!str(file.name) || !str(file.url) || !/^https:\/\//i.test(file.url)) continue;
    files.push({
      name: file.name,
      type: strOrNull(file.type),
      size: typeof file.size === "number" && Number.isFinite(file.size) && file.size >= 0 ? file.size : null,
      url: file.url,
    });
  }
  return files;
}

/** One delivered file's bytes. Refused past the cap whatever its headers said. */
export async function downloadDeliveryFile(url: string, fetchImpl: typeof fetch = fetch): Promise<Buffer> {
  const response = await fetchImpl(url, { signal: AbortSignal.timeout(DELIVERY_FILE_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`the file could not be downloaded (HTTP ${response.status})`);
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_DELIVERY_FILE_BYTES) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error("the file is larger than this agent computer takes");
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.byteLength > MAX_DELIVERY_FILE_BYTES) throw new Error("the file is larger than this agent computer takes");
  return bytes;
}

function attachmentKind(mimeType: string | null): "image" | "audio" | "video" | "file" {
  const family = mimeType?.split("/")[0]?.toLowerCase();
  return family === "image" || family === "audio" || family === "video" ? family : "file";
}

/**
 * The files of a delivery's messages as the chat pipeline reads them: each is
 * downloaded when the pipeline, or the hydrator before it
 * (adapter-attachments.ts), asks for its bytes.
 */
export function deliveryAttachments(delivery: AgentOsDelivery, fetchImpl: typeof fetch = fetch): Attachment[] {
  return delivery.messages.flatMap((message) =>
    (message.files ?? []).map((file): Attachment => ({
      type: attachmentKind(file.type),
      name: file.name,
      ...(file.type ? { mimeType: file.type } : {}),
      ...(file.size !== null ? { size: file.size } : {}),
      fetchData: () => downloadDeliveryFile(file.url, fetchImpl),
    })),
  );
}

/** What an inbound message carries as `raw`: the delivery, and the run binding it starts or joins. */
export type AgentOsInbound = { delivery: AgentOsDelivery; binding: TurnBinding };

export type AgentOsThreadId = { conversationKey: string };

const str = (value: unknown): value is string => typeof value === "string" && value.length > 0;
const strOrNull = (value: unknown): string | null => (typeof value === "string" && value.length > 0 ? value : null);

/** The delivery, validated, or null. */
export function parseDelivery(raw: unknown): AgentOsDelivery | null {
  if (!raw || typeof raw !== "object") return null;
  const body = raw as Record<string, unknown>;
  if (body.version !== 1 || body.type !== "turn.deliver") return null;
  const turn = body.turn as Record<string, unknown> | undefined;
  const conversation = body.conversation as Record<string, unknown> | undefined;
  const memory = body.memory as Record<string, unknown> | undefined;
  if (!turn || !str(turn.id) || !str(turn.agentSlug)) return null;
  if (!conversation || !str(conversation.key) || !str(conversation.id)) return null;
  if (!memory || !str(memory.resource)) return null;
  if (!Array.isArray(body.messages) || body.messages.length === 0) return null;
  const messages: AgentOsDelivery["messages"] = [];
  for (const item of body.messages) {
    const message = (item ?? {}) as Record<string, unknown>;
    const author = (message.author ?? {}) as Record<string, unknown>;
    if (!str(message.id) || typeof message.text !== "string") return null;
    const files = parseFiles(message.files);
    messages.push({
      ...(files.length > 0 ? { files } : {}),
      id: message.id,
      parentId: strOrNull(message.parentId),
      text: message.text,
      body: typeof message.body === "string" ? message.body : message.text,
      createdAt: typeof message.createdAt === "string" ? message.createdAt : new Date().toISOString(),
      author: {
        kind: author.kind === "agent" ? "agent" : "person",
        id: strOrNull(author.id),
        name: strOrNull(author.name),
      },
    });
  }
  const requestContext: Record<string, string> = {};
  for (const [key, value] of Object.entries((body.requestContext as Record<string, unknown> | undefined) ?? {})) {
    if (typeof value === "string") requestContext[key] = value;
  }
  const asker = body.asker as Record<string, unknown> | null | undefined;
  return {
    version: 1,
    type: "turn.deliver",
    turn: {
      id: turn.id,
      agentSlug: turn.agentSlug,
      attempt: typeof turn.attempt === "number" ? turn.attempt : 1,
      redelivery: turn.redelivery === true,
      joinsRunningTurn: turn.joinsRunningTurn === true,
      requestedBy: strOrNull(turn.requestedBy),
      locale: strOrNull(turn.locale),
    },
    conversation: {
      key: conversation.key,
      surface: typeof conversation.surface === "string" ? conversation.surface : "group",
      id: conversation.id,
      title: typeof conversation.title === "string" ? conversation.title : "",
    },
    memory: { thread: strOrNull(memory.thread), resource: memory.resource },
    asker: asker && str(asker.id) ? { id: asker.id, name: strOrNull(asker.name), email: strOrNull(asker.email) } : null,
    requestContext,
    instructions: typeof body.instructions === "string" ? body.instructions : "",
    context: strOrNull(body.context),
    messages,
  };
}

/**
 * The inbound text: the conversation since the agent last spoke, then the
 * message(s) the turn answers. Several messages (follow-ups that joined
 * before delivery) each name their sender; one message is just its text —
 * core attributes the sender itself.
 */
export function inboundText(delivery: AgentOsDelivery): string {
  const [only] = delivery.messages;
  const messages =
    delivery.messages.length === 1 && only
      ? only.text
      : delivery.messages
          .map((message) => `${message.author.name ?? "Someone"}: ${message.text}`)
          .join("\n\n");
  return delivery.context ? `${delivery.context}\n\n${messages}` : messages;
}

export function agentosThreadId(conversationKey: string): string {
  return `${THREAD_PREFIX}${conversationKey}`;
}

/** A card or reply too big for one group message, cut on paragraph boundaries where possible. */
export function chunkBody(text: string, limit: number = AGENTOS_BODY_LIMIT): string[] {
  if (text.length <= limit) return [text];
  const chunks: string[] = [];
  let rest = text;
  while (rest.length > limit) {
    const window = rest.slice(0, limit);
    const cut = Math.max(window.lastIndexOf("\n\n"), window.lastIndexOf("\n"));
    const at = cut > limit / 2 ? cut : limit;
    chunks.push(rest.slice(0, at).trimEnd());
    rest = rest.slice(at).trimStart();
  }
  if (rest) chunks.push(rest);
  return chunks;
}

export type AgentOsAdapterConfig = {
  agentSlug: string;
  userName: string;
  storage: MastraCompositeStore;
  turns?: TurnRegistry;
  api?: TurnApi;
};

type WriteResult = { ok: true } | { ok: false; status: number; detail: string };

export class AgentOsAdapter implements Adapter<AgentOsThreadId, AgentOsInbound> {
  readonly name = AGENTOS_PLATFORM;
  readonly userName: string;
  readonly lockScope = "thread" as const;

  readonly #agentSlug: string;
  readonly #storage: MastraCompositeStore;
  readonly #turns: TurnRegistry;
  readonly #api: TurnApi;
  #chat: ChatInstance | null = null;
  /** Conversations whose memory thread mapping is settled (adopted or created). */
  readonly #mapped = new Set<string>();

  constructor(config: AgentOsAdapterConfig) {
    this.#agentSlug = config.agentSlug;
    this.userName = config.userName;
    this.#storage = config.storage;
    this.#turns = config.turns ?? agentosTurns;
    this.#api = config.api ?? controlPlaneTurnApi(config.agentSlug);
  }

  async initialize(chat: ChatInstance): Promise<void> {
    // Delivery is pushed to us; nothing to open, nothing to leak on reload.
    this.#chat = chat;
  }

  async disconnect(): Promise<void> {}

  encodeThreadId(platformData: AgentOsThreadId): string {
    return agentosThreadId(platformData.conversationKey);
  }

  decodeThreadId(threadId: string): AgentOsThreadId {
    return { conversationKey: threadId.startsWith(THREAD_PREFIX) ? threadId.slice(THREAD_PREFIX.length) : threadId };
  }

  channelIdFromThreadId(threadId: string): string {
    return threadId;
  }

  isDM(): boolean {
    return false;
  }

  async handleWebhook(request: Request): Promise<Response> {
    const delivery = parseDelivery(await request.json().catch(() => null));
    if (!delivery) return json({ error: "not a turn delivery" }, 400);
    if (delivery.turn.agentSlug !== this.#agentSlug) return json({ error: "turn is for another agent" }, 404);
    if (!this.#chat) return json({ error: "agent is starting" }, 503);
    return this.#turns.exclusive(this.#agentSlug, delivery.conversation.key, () => this.#deliver(delivery));
  }

  /**
   * One delivery, with no other delivery for this conversation in flight.
   *
   * A start runs the turn unless it already runs here (a redelivery after a
   * lost answer or a quiet lease: accepted, never run twice). It never joins
   * a run that is still winding down (core is told to discard it, and the
   * dispatcher tries again a moment later).
   *
   * A follow-up only ever joins the run that is working on its turn and still
   * reading. Anything else answers 409 and the platform handles it: a turn
   * that is finishing carries the follow-up into a turn of its own once it
   * ends; a turn whose run this agent computer lost (a restart) goes quiet
   * and is redelivered whole, the first question included.
   */
  async #deliver(delivery: AgentOsDelivery): Promise<Response> {
    const chat = this.#chat;
    if (!chat) return json({ error: "agent is starting" }, 503);
    const { turn, conversation } = delivery;
    const turns = this.#turns;
    // We already ended this turn; its complete call settles it on the control plane.
    if (turns.ended(turn.id)) return json({ error: "turn has ended" }, 409);

    const running = turns.active(this.#agentSlug, conversation.key);
    const redirect = turn.joinsRunningTurn;
    if (redirect && (!running || running.turnId !== turn.id || running.closing)) {
      return json({ error: "that turn is not reading here" }, 409);
    }
    if (!redirect && running?.turnId === turn.id) return json({ status: "running" }, 200);
    if (!redirect && !(await turns.settle(this.#agentSlug, conversation.key, turn.id))) {
      return json({ error: "the previous turn is still finishing" }, 503);
    }

    const threadId = agentosThreadId(conversation.key);
    await this.#mapMemoryThread(threadId, delivery);
    const binding = new TurnBinding({
      turnId: turn.id,
      agentSlug: this.#agentSlug,
      conversationKey: conversation.key,
      redirect,
    });
    try {
      await chat.processMessage(this, threadId, this.#toMessage({ delivery, binding }), { deduplicate: false });
    } catch (err) {
      console.error(`[agentos] delivery_failed turn=${turn.id}`, err);
      return json({ error: "the agent could not take the message" }, 500);
    }

    const accepted = binding.accepted;
    if (!accepted) return json({ error: "the agent did not take the message" }, 500);
    if (redirect) {
      if (accepted.action !== "deliver" || !running) return json({ error: "the run had just ended" }, 409);
      const last = delivery.messages[delivery.messages.length - 1];
      const joined = running.addRedirect({
        signalId: accepted.signalId,
        cancel: accepted.cancel,
        messageIds: delivery.messages.map((message) => message.id),
        author: last?.author.kind === "person" ? last.author.id : null,
      });
      return joined ? json({ status: "redirected" }, 200) : json({ error: "the run had just ended" }, 409);
    }
    if (accepted.action !== "wake" || !accepted.run) {
      // Another run still holds the thread (core discarded this start).
      return json({ error: `the agent is busy in this conversation (${accepted.action})` }, 503);
    }
    turns.start(binding, accepted.run);
    return json({ status: "started" }, 200);
  }

  parseMessage(raw: AgentOsInbound): Message<AgentOsInbound> {
    return this.#toMessage(raw);
  }

  #toMessage(inbound: AgentOsInbound): Message<AgentOsInbound> {
    const { delivery } = inbound;
    // parseDelivery refuses a delivery without messages.
    const last = delivery.messages[delivery.messages.length - 1]!;
    const text = inboundText(delivery);
    const message = new Message<AgentOsInbound>({
      // The latest message's id: the live card and reply buttons key their
      // turn by it, and it is what the reply answers.
      id: last.id,
      threadId: agentosThreadId(delivery.conversation.key),
      text,
      formatted: parseMarkdown(text),
      raw: inbound,
      author: {
        userId: last.author.id ?? delivery.asker?.id ?? "",
        userName: last.author.name ?? "",
        fullName: last.author.name ?? "",
        isBot: last.author.kind === "agent",
        isMe: false,
      },
      metadata: { dateSent: new Date(last.createdAt), edited: false },
      attachments: deliveryAttachments(delivery),
    });
    // The control plane only delivers what mentioned this agent.
    message.isMention = true;
    return message;
  }

  /**
   * The memory thread for this conversation. The first delivery adopts the
   * thread the old engine kept for this agent here (same resource, so it
   * keeps what it knew); core finds it by the channel metadata after that.
   * Without one, core creates a thread under the delivery's resource
   * (channels.ts `resolveResourceId`).
   */
  async #mapMemoryThread(threadId: string, delivery: AgentOsDelivery): Promise<void> {
    if (this.#mapped.has(threadId)) return;
    try {
      const memoryStore = await this.#storage.getStore("memory");
      if (!memoryStore) return;
      const key = {
        channel_platform: AGENTOS_PLATFORM,
        channel_externalThreadId: threadId,
        channel_ownerId: this.#agentSlug,
      };
      const { threads } = await memoryStore.listThreads({ filter: { metadata: key }, perPage: 1 });
      if (threads[0]) {
        this.#mapped.add(threadId);
        return;
      }
      const legacy = delivery.memory.thread;
      if (!legacy) {
        this.#mapped.add(threadId);
        return;
      }
      const existing = await memoryStore.getThreadById({ threadId: legacy }).catch(() => null);
      if (!existing || existing.resourceId !== delivery.memory.resource) {
        this.#mapped.add(threadId);
        return;
      }
      await memoryStore.patchThread({
        id: legacy,
        metadata: { ...(existing.metadata ?? {}), ...key, channel_externalChannelId: threadId },
      });
      this.#mapped.add(threadId);
    } catch (err) {
      // Not fatal: core makes a fresh thread, and the next delivery tries again.
      console.warn(
        `[agentos] memory_thread_map_failed thread=${threadId} reason=${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  async postMessage(threadId: string, message: AdapterPostableMessage): Promise<RawMessage<AgentOsInbound>> {
    const id = randomUUID();
    await this.#write(threadId, id, message);
    return { id, threadId, raw: undefined as unknown as AgentOsInbound };
  }

  async editMessage(
    threadId: string,
    messageId: string,
    message: AdapterPostableMessage,
  ): Promise<RawMessage<AgentOsInbound>> {
    await this.#write(threadId, messageId, message);
    return { id: messageId, threadId, raw: undefined as unknown as AgentOsInbound };
  }

  /**
   * One group message write for the turn this message belongs to: a card
   * frame carries its run's binding; anything core posts by itself (an error,
   * a generated file) goes to the conversation's running turn. A reply too
   * long for one message continues in more. Throws when the control plane
   * refuses, so the live card stops writing.
   */
  async #write(threadId: string, messageId: string, message: AdapterPostableMessage): Promise<void> {
    const { conversationKey } = this.decodeThreadId(threadId);
    const card = isAgentOsCardMessage(message) ? message : null;
    const owner = card?.binding ?? this.#turns.active(this.#agentSlug, conversationKey);
    if (!owner) {
      // A run on this conversation's memory thread that no turn owns (one the
      // old engine started after a switch back to legacy, a Studio run): its
      // reply belongs to that engine, not to a group card.
      console.warn(`[agentos] write_without_turn conversation=${conversationKey}; dropped`);
      return;
    }

    const text = card ? card.markdown : await this.#plainText(message);
    const [head, ...rest] = chunkBody(text);
    const result = await this.#put(owner.turnId, messageId, head ?? "", card?.agentosCard ?? null, card ? card.final : true);
    if (!result.ok) throw new Error(`turn write refused (${result.status}): ${result.detail}`);
    for (const chunk of rest) {
      const more = await this.#put(owner.turnId, randomUUID(), chunk, null, true);
      if (!more.ok) throw new Error(`turn write refused (${more.status}): ${more.detail}`);
    }
  }

  /** One write, retried through a blip: a card whose first post fails is a dead card for the rest of the turn. */
  async #put(
    turnId: string,
    messageId: string,
    body: string,
    card: AgentOsCard | null,
    final: boolean,
  ): Promise<WriteResult> {
    let last: WriteResult = { ok: false, status: 0, detail: "not sent" };
    for (const delay of [0, ...WRITE_RETRY_DELAYS_MS]) {
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      try {
        const res = await this.#api.call(turnId, "messages", { messageId, body, card, final });
        if (res.ok) {
          await res.body?.cancel().catch(() => {});
          return { ok: true };
        }
        last = { ok: false, status: res.status, detail: (await res.text().catch(() => "")).slice(0, 300) };
        // A refusal (the turn ended, a bad write) won't change on a retry.
        if (res.status < 500 && res.status !== 429) return last;
      } catch (err) {
        last = { ok: false, status: 0, detail: err instanceof Error ? err.message : String(err) };
      }
    }
    return last;
  }

  /** What core posts outside the card, as group markdown; generated files become links. */
  async #plainText(message: AdapterPostableMessage): Promise<string> {
    const parts: string[] = [];
    if (typeof message === "string") parts.push(message);
    else if ("markdown" in message && typeof message.markdown === "string") parts.push(message.markdown);
    else if ("raw" in message && typeof message.raw === "string") parts.push(message.raw);
    else if ("ast" in message && message.ast) parts.push(stringifyMarkdown(message.ast));
    else if ("card" in message && message.card) {
      const fallback = (message as { fallbackText?: unknown }).fallbackText;
      if (typeof fallback === "string") parts.push(fallback);
    }
    const files = (message as { files?: unknown }).files;
    if (Array.isArray(files)) {
      for (const file of files as OutboundFile[]) {
        const bytes = await outboundFileBuffer(file.data);
        if (!bytes) continue;
        const upload = await uploadChannelMedia(bytes, outboundMimeType(file));
        const name = typeof file.filename === "string" && file.filename ? file.filename : "file";
        if (upload) parts.push(`[${name}](${upload.memberUrl})`);
      }
    }
    return parts.filter(Boolean).join("\n\n");
  }

  renderFormatted(content: FormattedContent): string {
    return stringifyMarkdown(content);
  }

  async deleteMessage(): Promise<void> {
    // Turn messages are only ever rewritten; nothing core does needs a delete.
  }

  async fetchMessages(_threadId: string, _options?: FetchOptions): Promise<FetchResult<AgentOsInbound>> {
    // The delivery already carries the conversation since the agent last
    // spoke (`context`); core's own first-mention history read gets nothing.
    return { messages: [] };
  }

  async fetchThread(threadId: string): Promise<ThreadInfo> {
    return { id: threadId, channelId: threadId, isDM: false, metadata: {} };
  }

  async addReaction(): Promise<void> {}

  async removeReaction(): Promise<void> {}

  async startTyping(): Promise<void> {
    // The live card is the indicator; heartbeats keep the turn's lease.
  }
}

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

export function createAgentOsAdapter(config: AgentOsAdapterConfig): AgentOsAdapter {
  return new AgentOsAdapter(config);
}
