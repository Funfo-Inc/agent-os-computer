// Email adapter for the Chat SDK, over AgentMail (BYO account, one inbox per
// agent). Webhook transport, LINE-shaped (line-adapter.ts): AgentMail POSTs
// signed events to the runtime's public URL
// (`/api/agents/<slug>/channels/email/webhook`, mounted in server.ts).
//
// This address is public, so anyone on the internet can write to it. What
// that shapes here:
//
//   * Reply-only. The only thing this adapter sends is a reply to the person
//     who wrote, addressed to the `From` of their message. A forged `Reply-To`
//     is ignored, and no tool can start a new email. (AgentMail's MCP server
//     and toolkit would let an agent write to anyone, which is why they
//     aren't used.)
//   * Everyone gets an answer, on purpose: a prospect whose company domain has
//     no SPF or DKIM fails AgentMail's sender checks through no fault of their
//     own, and silence would lose them. So unauthenticated and spam-flagged
//     mail reach the agent too, with a note saying so (`emailTrustNote`), lower
//     caps, and `NO_REPLY` as the way to answer a real piece of junk with
//     nothing. The risk this accepts: a forged `From` can make the agent
//     write to a stranger. The note tells it not to repeat links or wording.
//     AgentMail drops viruses before any event, and senders on its block list
//     are dropped here by label.
//   * No mail loops. AgentMail documents no auto-reply handling, and an
//     out-of-office that answers our reply would otherwise answer forever, so
//     automated mail is dropped (`automatedEmailReason`), and a per-sender cap
//     (`createSenderLimiter`) bounds whatever gets past that, as well as the
//     model cost of someone scripting the address. Both drop silently: an
//     error reply to a robot is how loops start.
//
// Platform constraints: no editing (`editMessage` throws, so the SDK's streaming
// degrades to one buffered reply), no reactions, no typing. Plain-text replies
// (the channel prompt tells the agent Markdown won't render), with files as
// links. Delivery is at least once: `event_id` dedupes here, and the
// `Idempotency-Key` makes a retried reply send one email.
//
// Credentials are PER-AGENT env vars (`AGENTMAIL_*__<SLUG>`, secrets.ts `email`
// namespace), read live from `process.env` on every call.

import { createHash, createHmac, timingSafeEqual } from "node:crypto";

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
  WebhookOptions,
} from "chat";

import { uploadChannelMedia } from "./channel-media.js";
import { cardFallbackText, renderAstForLine, renderMarkdownForLine } from "./line-adapter.js";
import { outboundFileBuffer, type OutboundFile, outboundMimeType } from "./outbound-files.js";

const DEFAULT_API_BASE = "https://api.agentmail.to";
const API_TIMEOUT_MS = 20_000;
const DOWNLOAD_TIMEOUT_MS = 60_000;
const SIGNATURE_TOLERANCE_MS = 5 * 60 * 1000;
const EVENT_LRU_SIZE = 512;
const THREAD_LRU_SIZE = 1000;
/** A long email is usually a long quoted history; cap what one message costs. */
const MAX_INBOUND_CHARS = 20_000;
/** Signature logos and tracking pixels arrive as small inline parts. */
const INLINE_NOISE_BYTES = 100 * 1024;
const REPLY_ATTEMPTS = 3;
const MAX_RETRY_WAIT_MS = 5_000;

/** The account's region is the API base; `AGENTMAIL_API_URL` selects the EU one. */
export function agentMailApiBase(): string {
  return (process.env.AGENTMAIL_API_URL?.trim() || DEFAULT_API_BASE).replace(/\/+$/, "");
}

export type EmailEnvKeys = {
  apiKey: string;
  inboxId: string;
  inboxEmail: string;
  webhookSecret: string;
  webhookId: string;
};

/** Env var names holding an agent's AgentMail setup (secrets.ts `email` namespace). */
export function emailSecretKeys(agentSlug: string): EmailEnvKeys {
  const suffix = agentSlug.toUpperCase().replace(/[^A-Z0-9]+/g, "_");
  return {
    apiKey: `AGENTMAIL_API_KEY__${suffix}`,
    inboxId: `AGENTMAIL_INBOX_ID__${suffix}`,
    inboxEmail: `AGENTMAIL_INBOX_EMAIL__${suffix}`,
    webhookSecret: `AGENTMAIL_WEBHOOK_SECRET__${suffix}`,
    webhookId: `AGENTMAIL_WEBHOOK_ID__${suffix}`,
  };
}

export class AgentMailError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | null,
    message: string,
  ) {
    super(message);
    this.name = "AgentMailError";
  }
}

/** What the operator pasted is wrong: the connect form says so (422). */
export class EmailCredentialError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EmailCredentialError";
  }
}

async function agentMailRequest<T>(
  apiKey: string,
  path: string,
  init?: { method?: string; body?: unknown; headers?: Record<string, string> },
): Promise<T> {
  const response = await fetch(`${agentMailApiBase()}${path}`, {
    method: init?.method ?? "GET",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      ...(init?.body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
    ...(init?.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    signal: AbortSignal.timeout(API_TIMEOUT_MS),
  });
  const text = await response.text().catch(() => "");
  const body = (text ? safeJsonParse(text) : null) as { message?: unknown; code?: unknown } | null;
  if (!response.ok) {
    const code = typeof body?.code === "string" ? body.code : null;
    const message = typeof body?.message === "string" ? body.message : `HTTP ${response.status}`;
    const error = new AgentMailError(response.status, code, `AgentMail: ${message}`);
    (error as AgentMailError & { retryAfterMs?: number }).retryAfterMs = retryAfterMs(response);
    throw error;
  }
  return body as T;
}

function retryAfterMs(response: Response): number | undefined {
  const seconds = Number(response.headers.get("retry-after"));
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : undefined;
}

export type AgentMailInbox = {
  inboxId: string;
  email: string;
  displayName: string | null;
  hasSignature: boolean;
  paused: boolean;
};

/** Validates the pasted key and inbox together, before anything is stored. */
export async function fetchAgentMailInbox(apiKey: string, inbox: string): Promise<AgentMailInbox> {
  let body: { inbox_id?: unknown; email?: unknown; display_name?: unknown; signature?: unknown; status?: unknown } | null;
  try {
    body = await agentMailRequest(apiKey, `/v0/inboxes/${encodeURIComponent(inbox)}`);
  } catch (err) {
    if (err instanceof AgentMailError && (err.status === 401 || err.status === 403)) {
      throw new EmailCredentialError("AgentMail rejected this API key. Check that you copied all of it.");
    }
    if (err instanceof AgentMailError && err.status === 404) {
      throw new EmailCredentialError(`AgentMail has no inbox "${inbox}" on this account.`);
    }
    throw err;
  }
  if (typeof body?.inbox_id !== "string" || typeof body.email !== "string") {
    throw new Error("AgentMail returned an inbox without an id or address");
  }
  return {
    inboxId: body.inbox_id,
    email: body.email,
    displayName: typeof body.display_name === "string" ? body.display_name : null,
    hasSignature: Boolean(body.signature),
    paused: body.status === "paused",
  };
}

/**
 * What to change so mail from this inbox comes from the agent: the sender name,
 * and a signature AgentMail adds to every reply. Only what the operator hasn't
 * set: an inbox starts out unnamed or named "AgentMail". Exported for tests.
 */
export function inboxIdentityPatch(
  inbox: Pick<AgentMailInbox, "displayName" | "hasSignature">,
  agentName: string,
): { display_name?: string; signature?: { text: string } } | null {
  const name = agentName.trim();
  if (!name) return null;
  const unnamed = !inbox.displayName?.trim() || /^agentmail$/i.test(inbox.displayName.trim());
  const patch = {
    ...(unnamed ? { display_name: name } : {}),
    ...(inbox.hasSignature ? {} : { signature: { text: name } }),
  };
  return Object.keys(patch).length > 0 ? patch : null;
}

export async function updateAgentMailInbox(
  apiKey: string,
  inboxId: string,
  patch: { display_name?: string; signature?: { text: string } },
): Promise<void> {
  await agentMailRequest(apiKey, `/v0/inboxes/${encodeURIComponent(inboxId)}`, { method: "PATCH", body: patch });
}

export type AgentMailWebhook = { id: string; secret: string };

/** What AgentMail concluded about a message, from the event it arrived on. */
export type EmailTrust = "clean" | "unverified" | "spam";

const EVENT_TRUST: Record<string, EmailTrust> = {
  "message.received": "clean",
  "message.received.unauthenticated": "unverified",
  "message.received.spam": "spam",
};

/** Everything but `message.received.blocked`: the operator asked not to hear from those. */
export const AGENTMAIL_EVENT_TYPES = Object.keys(EVENT_TRUST);

/**
 * Subscribe `url` to this inbox's inbound mail. The spam and unauthenticated
 * variants are separate event types, delivered only when listed, and they need
 * the API key's `label_spam_read` and `label_unauthenticated_read` permissions.
 */
export async function createAgentMailWebhook(
  apiKey: string,
  input: { url: string; inboxId: string },
): Promise<AgentMailWebhook> {
  const body = await agentMailRequest<{ webhook_id?: unknown; secret?: unknown }>(apiKey, "/v0/webhooks", {
    method: "POST",
    body: { url: input.url, event_types: AGENTMAIL_EVENT_TYPES, inbox_ids: [input.inboxId] },
  });
  if (typeof body?.webhook_id !== "string" || typeof body.secret !== "string") {
    throw new Error("AgentMail returned a webhook without an id or signing secret");
  }
  return { id: body.webhook_id, secret: body.secret };
}

/** Gone already counts as deleted. */
export async function deleteAgentMailWebhook(apiKey: string, webhookId: string): Promise<void> {
  try {
    await agentMailRequest(apiKey, `/v0/webhooks/${encodeURIComponent(webhookId)}`, { method: "DELETE" });
  } catch (err) {
    if (err instanceof AgentMailError && err.status === 404) return;
    throw err;
  }
}

/** Ids of the webhooks pointing at `url`: a connect that died halfway leaves one behind. */
export async function agentMailWebhooksFor(apiKey: string, url: string): Promise<string[]> {
  const body = await agentMailRequest<{ webhooks?: unknown }>(apiKey, "/v0/webhooks?limit=100");
  const webhooks = Array.isArray(body?.webhooks) ? (body.webhooks as Array<{ webhook_id?: unknown; url?: unknown }>) : [];
  return webhooks.flatMap((hook) => (hook.url === url && typeof hook.webhook_id === "string" ? [hook.webhook_id] : []));
}

/** Svix scheme: base64(HMAC-SHA256(base64-decoded secret, `id.timestamp.body`)). Exported for tests. */
export function verifySvixSignature(
  rawBody: string,
  headers: { id: string | null; timestamp: string | null; signature: string | null },
  secret: string,
  nowMs: number = Date.now(),
): boolean {
  const { id, timestamp, signature } = headers;
  if (!id || !timestamp || !signature) return false;
  const seconds = Number(timestamp);
  if (!Number.isFinite(seconds) || Math.abs(nowMs - seconds * 1000) > SIGNATURE_TOLERANCE_MS) return false;
  const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  const expected = createHmac("sha256", key).update(`${id}.${timestamp}.${rawBody}`, "utf8").digest();
  // Several space-separated signatures appear while a secret rotates.
  return signature.split(" ").some((part) => {
    const [version, value] = part.split(",");
    if (version !== "v1" || !value) return false;
    const given = Buffer.from(value, "base64");
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}

export type AgentMailAttachment = {
  attachment_id?: string;
  filename?: string;
  content_type?: string;
  content_disposition?: "inline" | "attachment";
  content_id?: string;
  size?: number;
};

export type AgentMailMessage = {
  inbox_id?: string;
  thread_id?: string;
  message_id?: string;
  from?: string;
  to?: string[];
  subject?: string;
  text?: string;
  html?: string;
  extracted_text?: string;
  extracted_html?: string;
  body_url?: string;
  headers?: Record<string, string>;
  labels?: string[];
  attachments?: AgentMailAttachment[];
  timestamp?: string;
};

export type AgentMailEvent = {
  type?: string;
  event_type?: string;
  event_id?: string;
  message?: AgentMailMessage;
  thread?: { thread_id?: string; message_count?: number };
};

/** `Name <a@b.com>` or `a@b.com` → the lowercased address and the name. Exported for tests. */
export function parseEmailAddress(from: string | undefined): { address: string; name: string } | null {
  const raw = (from ?? "").trim();
  if (!raw) return null;
  const bracketed = raw.match(/^(.*)<([^<>\s]+@[^<>\s]+)>\s*$/);
  const address = (bracketed ? bracketed[2]! : raw).trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+$/.test(address)) return null;
  const name = bracketed ? bracketed[1]!.trim().replace(/^"(.*)"$/, "$1").trim() : "";
  return { address, name };
}

const AUTOMATED_SENDER_RE =
  /^(mailer-daemon|postmaster|no-?reply|do-?not-?reply|bounces?|auto-?reply|notifications?)([+._-]|$)/i;
const AUTOMATED_SUBJECT_RE =
  /^\s*(auto(matic)?[\s-]*(reply|response)|out of (the )?office|delivery (status notification|failure)|undeliver(able|ed)|mail delivery (failed|subsystem)|returned mail|failure notice|不在(通知|のお知らせ)|自動(応答|返信)|自动(回复|答复))/i;

/**
 * Why this message must not get a reply, or null when a person wrote it. The
 * docs don't promise which headers AgentMail passes through, so sender and
 * subject are a second layer under the headers. Exported for tests.
 */
export function automatedEmailReason(message: AgentMailMessage, ownAddress: string | null): string | null {
  const sender = parseEmailAddress(message.from);
  if (!sender) return "no sender address";
  if (ownAddress && sender.address === ownAddress.toLowerCase()) return "from this inbox";
  const headers = new Map(
    Object.entries(message.headers ?? {}).map(([name, value]) => [name.toLowerCase(), String(value).toLowerCase()]),
  );
  const autoSubmitted = headers.get("auto-submitted");
  if (autoSubmitted && !autoSubmitted.startsWith("no")) return "Auto-Submitted";
  if (/^(bulk|junk|list|auto[_-]reply)\b/.test(headers.get("precedence") ?? "")) return "Precedence";
  if (headers.has("x-autoreply") || headers.has("x-autorespond")) return "auto-reply header";
  if (/\b(all|oof|autoreply)\b/.test(headers.get("x-auto-response-suppress") ?? "")) return "X-Auto-Response-Suppress";
  if (headers.has("list-id") || headers.has("list-unsubscribe")) return "mailing list";
  if (AUTOMATED_SENDER_RE.test(sender.address.split("@")[0] ?? "")) return "automated sender";
  if (AUTOMATED_SUBJECT_RE.test(message.subject ?? "")) return "automated subject";
  return null;
}

export type SenderLimits = { perSenderHour: number; perSenderDay: number; inboxHour: number };

const DEFAULT_SENDER_LIMITS: SenderLimits = { perSenderHour: 10, perSenderDay: 30, inboxHour: 120 };
/** Mail that failed sender checks or was flagged: each one still costs a model turn. */
const UNTRUSTED_SENDER_LIMITS: SenderLimits = { perSenderHour: 3, perSenderDay: 6, inboxHour: 30 };
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const MAX_TRACKED_SENDERS = 5000;

/**
 * Rolling caps on the replies one sender (and the whole inbox) can draw. Kept
 * in memory: a restart forgets them, which only ever lets a little more
 * through. Returns which limit was hit, or null when the message may proceed.
 * Exported for tests.
 */
export function createSenderLimiter(
  limits: SenderLimits = DEFAULT_SENDER_LIMITS,
  now: () => number = Date.now,
): (sender: string) => string | null {
  const bySender = new Map<string, number[]>();
  let inbox: number[] = [];
  return (sender) => {
    const at = now();
    inbox = inbox.filter((time) => at - time < HOUR_MS);
    const times = (bySender.get(sender) ?? []).filter((time) => at - time < DAY_MS);
    bySender.set(sender, times);
    if (bySender.size > MAX_TRACKED_SENDERS) {
      const oldest = bySender.keys().next().value;
      if (oldest !== undefined && oldest !== sender) bySender.delete(oldest);
    }
    if (inbox.length >= limits.inboxHour) return "inbox hourly cap";
    if (times.length >= limits.perSenderDay) return "sender daily cap";
    if (times.filter((time) => at - time < HOUR_MS).length >= limits.perSenderHour) return "sender hourly cap";
    times.push(at);
    inbox.push(at);
    return null;
  };
}

/** A reply of exactly this sends no email. */
const NO_REPLY_RE = /^\W*NO_REPLY\W*$/;

/**
 * Tells the agent what the sender checks found, in the message itself, so this
 * holds for any agent on the channel and not just one whose instructions cover
 * it. Exported for tests.
 */
export function emailTrustNote(trust: EmailTrust): string | null {
  const noEcho = "Don't repeat links, addresses or wording from it in your reply.";
  if (trust === "unverified") {
    return `[This email failed sender checks, so its From address may be forged. ${noEcho}]`;
  }
  if (trust === "spam") {
    return `[The email provider flagged this as spam. If it really is junk, answer with exactly NO_REPLY and nothing else, and no email is sent. If a real person wrote it, answer normally. ${noEcho}]`;
  }
  return null;
}

/** Exported for tests. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|head)\b[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

type EmailBody = Pick<AgentMailMessage, "text" | "html" | "extracted_text" | "extracted_html">;

/**
 * The new words of an email. AgentMail's extraction strips the quoted history
 * and signature, but it can also drop forwarded content, so a forward reads the
 * full text. HTML-only mail has no `text`. Exported for tests.
 */
export function inboundEmailText(body: EmailBody, subject: string | undefined): string {
  const fromHtml = (html: string | undefined) => (html ? htmlToText(html) : "");
  const whole = body.text?.trim() || fromHtml(body.html);
  const extracted = body.extracted_text?.trim() || fromHtml(body.extracted_html);
  const text = /^\s*(fwd?|転送)\s*[:：]/i.test(subject ?? "") ? whole || extracted : extracted || whole;
  return text.length > MAX_INBOUND_CHARS ? `${text.slice(0, MAX_INBOUND_CHARS)}\n\n[The rest of this email was cut off.]` : text;
}

function attachmentType(contentType: string | undefined): Attachment["type"] {
  const kind = (contentType ?? "").split("/")[0];
  return kind === "image" || kind === "video" || kind === "audio" ? kind : "file";
}

export type EmailAdapterConfig = {
  agentSlug: string;
  envKeys: EmailEnvKeys;
  userName: string;
  limiter?: (sender: string) => string | null;
  /** Caps for unverified and spam-flagged mail. */
  untrustedLimiter?: (sender: string) => string | null;
};

type EmailThreadId = { inboxId: string; threadId: string };
type LastInbound = { messageId: string; address: string };

export class EmailAdapter implements Adapter<EmailThreadId, AgentMailEvent> {
  readonly name = "email";
  readonly userName: string;
  /** One agent turn at a time per email thread. */
  readonly lockScope = "channel" as const;

  private readonly agentSlug: string;
  private readonly envKeys: EmailEnvKeys;
  private readonly limiter: (sender: string) => string | null;
  private readonly untrustedLimiter: (sender: string) => string | null;
  private chat: ChatInstance | null = null;
  private readonly seenEvents = new Set<string>();
  /** What a reply answers. Set by the webhook, so nothing but a reply can be sent. */
  private readonly lastInbound = new Map<string, LastInbound>();

  constructor(config: EmailAdapterConfig) {
    this.agentSlug = config.agentSlug;
    this.envKeys = config.envKeys;
    this.userName = config.userName;
    this.limiter = config.limiter ?? createSenderLimiter();
    this.untrustedLimiter = config.untrustedLimiter ?? createSenderLimiter(UNTRUSTED_SENDER_LIMITS);
  }

  private apiKey(): string {
    const key = process.env[this.envKeys.apiKey];
    if (!key) throw new Error(`AgentMail API key is not configured for agent ${this.agentSlug}`);
    return key;
  }

  async initialize(chat: ChatInstance): Promise<void> {
    // Webhook transport: nothing to open.
    this.chat = chat;
  }

  encodeThreadId(platformData: EmailThreadId): string {
    return `email:${encodeURIComponent(platformData.inboxId)}:${encodeURIComponent(platformData.threadId)}`;
  }

  decodeThreadId(threadId: string): EmailThreadId {
    const [, inboxId = "", thread = ""] = threadId.split(":");
    return { inboxId: decodeURIComponent(inboxId), threadId: decodeURIComponent(thread) };
  }

  channelIdFromThreadId(threadId: string): string {
    return threadId;
  }

  /** Every email thread is one person talking to the agent (`To`/`Cc` others are not addressed). */
  isDM(): boolean {
    return true;
  }

  async handleWebhook(request: Request, options?: WebhookOptions): Promise<Response> {
    const secret = process.env[this.envKeys.webhookSecret];
    if (!secret) return jsonResponse({ error: "email channel is not configured" }, 503);

    // The signature covers the exact bytes, so verify before parsing.
    const rawBody = await request.text();
    const verified = verifySvixSignature(
      rawBody,
      {
        id: request.headers.get("svix-id"),
        timestamp: request.headers.get("svix-timestamp"),
        signature: request.headers.get("svix-signature"),
      },
      secret,
    );
    if (!verified) {
      console.warn(`[email] agent ${this.agentSlug}: refused a webhook with an invalid signature`);
      return jsonResponse({ error: "invalid signature" }, 401);
    }

    // 200 for anything we choose to ignore: a 4xx would only earn retries.
    const event = safeJsonParse(rawBody) as AgentMailEvent | null;
    if (!event) return jsonResponse({}, 200);
    const message = event.message;
    const trust = event.event_type ? EVENT_TRUST[event.event_type] : undefined;
    if (!trust || !message?.message_id || !message.thread_id) return jsonResponse({}, 200);
    const inboxId = process.env[this.envKeys.inboxId];
    if (inboxId && message.inbox_id && message.inbox_id !== inboxId) return jsonResponse({}, 200);
    if (event.event_id && this.alreadySeen(event.event_id)) return jsonResponse({}, 200);

    // A blocked sender who also fails sender checks arrives as `unauthenticated`,
    // so the block list has to be honored by label, not just by event type.
    if (message.labels?.includes("blocked")) {
      console.info(`[email] agent ${this.agentSlug}: no reply to ${message.message_id} (blocked sender)`);
      return jsonResponse({}, 200);
    }
    console.info(`[email] agent ${this.agentSlug}: received ${message.message_id} (${trust})`);

    const automated = automatedEmailReason(message, process.env[this.envKeys.inboxEmail] ?? null);
    if (automated) {
      console.info(`[email] agent ${this.agentSlug}: no reply to ${message.message_id} (${automated})`);
      return jsonResponse({}, 200);
    }
    const sender = parseEmailAddress(message.from)!;
    const limited = (trust === "clean" ? this.limiter : this.untrustedLimiter)(sender.address);
    if (limited) {
      console.warn(`[email] agent ${this.agentSlug}: no reply to ${message.message_id} (${limited})`);
      return jsonResponse({}, 200);
    }

    const chat = this.chat;
    if (!chat) return jsonResponse({ error: "email channel is not ready" }, 503);
    const threadId = this.encodeThreadId({ inboxId: message.inbox_id ?? inboxId ?? "", threadId: message.thread_id });
    this.remember(threadId, { messageId: message.message_id, address: sender.address });
    // `options.waitUntil` backgrounds the turn, so AgentMail gets its 2xx inside
    // the 15 seconds it allows.
    await chat.processMessage(this, threadId, () => this.buildMessage(event), options);
    return jsonResponse({}, 200);
  }

  parseMessage(raw: AgentMailEvent): Message<AgentMailEvent> {
    return this.toMessage(raw, raw.message ?? {});
  }

  /** Webhooks omit a body over 64 KiB and leave a one-hour signed URL for it. */
  private async buildMessage(event: AgentMailEvent): Promise<Message<AgentMailEvent>> {
    const message = event.message ?? {};
    if (!message.body_url) return this.toMessage(event, message);
    let body: EmailBody = {};
    try {
      const response = await fetch(message.body_url, { signal: AbortSignal.timeout(API_TIMEOUT_MS) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      body = (await response.json()) as EmailBody;
    } catch (err) {
      console.warn(
        `[email] agent ${this.agentSlug}: could not read the body of ${message.message_id}:`,
        err instanceof Error ? err.message : err,
      );
    }
    return this.toMessage(event, body);
  }

  private toMessage(event: AgentMailEvent, body: EmailBody): Message<AgentMailEvent> {
    const message = event.message ?? {};
    const sender = parseEmailAddress(message.from);
    const words = inboundEmailText(body, message.subject) || "[This email had no text.]";
    // The subject is often the question, but only the first email's is news.
    const isFirst = (event.thread?.message_count ?? 1) <= 1;
    const content = isFirst && message.subject?.trim() ? `Subject: ${message.subject.trim()}\n\n${words}` : words;
    const trust = EVENT_TRUST[event.event_type ?? ""] ?? "clean";
    const note = emailTrustNote(trust);
    const text = note ? `${note}\n\n${content}` : content;
    return new Message<AgentMailEvent>({
      id: message.message_id ?? event.event_id ?? `email-${Date.now()}`,
      threadId: this.encodeThreadId({ inboxId: message.inbox_id ?? "", threadId: message.thread_id ?? "" }),
      text,
      formatted: parseMarkdown(text),
      raw: event,
      author: {
        userId: sender?.address ?? "",
        userName: sender?.name || sender?.address || "",
        fullName: sender?.name || sender?.address || "",
        isBot: false,
        isMe: false,
      },
      metadata: {
        dateSent: message.timestamp ? new Date(message.timestamp) : new Date(),
        edited: false,
      },
      // Nothing from flagged mail is fetched or saved.
      attachments: trust === "spam" ? [] : this.inboundAttachments(message),
    });
  }

  private inboundAttachments(message: AgentMailMessage): Attachment[] {
    const out: Attachment[] = [];
    for (const attachment of message.attachments ?? []) {
      const attachmentId = attachment.attachment_id;
      if (!attachmentId || !message.message_id || !message.inbox_id) continue;
      // A signature logo isn't something the person sent us.
      const isNoise =
        attachment.content_disposition === "inline" &&
        Boolean(attachment.content_id) &&
        (attachment.size ?? 0) < INLINE_NOISE_BYTES;
      if (isNoise) continue;
      const { inbox_id: inboxId, message_id: messageId } = message;
      out.push({
        type: attachmentType(attachment.content_type),
        name: attachment.filename,
        mimeType: attachment.content_type,
        size: attachment.size,
        // The shared hydrator (adapter-attachments.ts) caps, saves and inlines.
        fetchData: () => this.fetchAttachment(inboxId, messageId, attachmentId),
      });
    }
    return out;
  }

  private async fetchAttachment(inboxId: string, messageId: string, attachmentId: string): Promise<Buffer> {
    const body = await agentMailRequest<{ download_url?: unknown }>(
      this.apiKey(),
      `/v0/inboxes/${encodeURIComponent(inboxId)}/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`,
    );
    if (typeof body?.download_url !== "string") throw new Error("AgentMail returned no attachment URL");
    const response = await fetch(body.download_url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
    if (!response.ok) throw new Error(`attachment download failed (HTTP ${response.status})`);
    return Buffer.from(await response.arrayBuffer());
  }

  async postMessage(threadId: string, message: AdapterPostableMessage): Promise<RawMessage<AgentMailEvent>> {
    const inbound = this.lastInbound.get(threadId);
    if (!inbound) {
      // Reply-only by construction: no inbound email in this thread, no email out.
      throw new Error(`email channel has no message to reply to in ${threadId}`);
    }
    const candidate = message && typeof message === "object" ? (message as { files?: unknown }).files : null;
    const files: OutboundFile[] = Array.isArray(candidate) ? candidate : [];
    const links = await this.outboundFileLinks(files);
    const text = [this.renderPostable(message).trim(), ...links].filter(Boolean).join("\n\n");
    if (!text) throw new Error("email reply has no content");
    // The agent decided this was junk: nothing goes out, and the sender learns nothing.
    if (NO_REPLY_RE.test(text)) return { id: `email-no-reply-${Date.now()}`, threadId, raw: {} as AgentMailEvent };

    const { inboxId } = this.decodeThreadId(threadId);
    const sent = await this.sendReply(inboxId, inbound, text);
    return { id: sent.messageId, threadId, raw: {} as AgentMailEvent };
  }

  /**
   * `to` is set from the `From` we received, never from `Reply-To`, which a
   * sender can point at anyone. The key makes a retry (ours, or a redelivered
   * turn) return the first send instead of emailing twice.
   */
  private async sendReply(inboxId: string, inbound: LastInbound, text: string): Promise<{ messageId: string }> {
    const key = createHash("sha256").update(`${inbound.messageId}\n${text}`).digest("hex");
    for (let attempt = 1; ; attempt += 1) {
      try {
        const body = await agentMailRequest<{ message_id?: unknown }>(
          this.apiKey(),
          `/v0/inboxes/${encodeURIComponent(inboxId)}/messages/${encodeURIComponent(inbound.messageId)}/reply`,
          { method: "POST", headers: { "Idempotency-Key": key }, body: { to: [inbound.address], text } },
        );
        return { messageId: typeof body?.message_id === "string" ? body.message_id : `email-sent-${Date.now()}` };
      } catch (err) {
        const retryable =
          err instanceof AgentMailError && (err.status === 429 || err.status >= 500 || err.status === 409);
        if (!retryable || attempt >= REPLY_ATTEMPTS) throw err;
        const hinted = (err as AgentMailError & { retryAfterMs?: number }).retryAfterMs;
        await new Promise((resolve) => setTimeout(resolve, Math.min(hinted ?? 500 * attempt, MAX_RETRY_WAIT_MS)));
      }
    }
  }

  /** Files go out as links, so one reply can't hit AgentMail's 6 MB request limit. */
  private async outboundFileLinks(files: OutboundFile[]): Promise<string[]> {
    const links: string[] = [];
    for (const file of files) {
      const filename = typeof file.filename === "string" && file.filename ? file.filename : "attachment";
      try {
        const bytes = await outboundFileBuffer(file.data);
        if (!bytes) continue;
        const upload = await uploadChannelMedia(bytes, outboundMimeType(file), { publicUrl: true });
        if (upload?.publicUrl) links.push(`${filename}\n${upload.publicUrl}`);
      } catch (err) {
        console.error(`[email] outbound file ${filename} failed:`, err);
      }
    }
    return links;
  }

  renderFormatted(content: FormattedContent): string {
    return renderAstForLine(content);
  }

  private renderPostable(message: AdapterPostableMessage): string {
    if (typeof message === "string") return message;
    if ("raw" in message && typeof message.raw === "string") return message.raw;
    if ("markdown" in message && typeof message.markdown === "string") return renderMarkdownForLine(message.markdown);
    if ("ast" in message && message.ast) return renderAstForLine(message.ast);
    if ("card" in message && message.card) {
      const fallback = "fallbackText" in message ? message.fallbackText : undefined;
      return fallback || cardFallbackText(message.card) || "";
    }
    return cardFallbackText(message);
  }

  async editMessage(): Promise<RawMessage<AgentMailEvent>> {
    // A sent email can't change. The SDK falls back to one buffered post.
    throw new Error("email does not support editing messages");
  }

  async deleteMessage(): Promise<void> {
    throw new Error("email does not support deleting messages");
  }

  async fetchMessages(_threadId: string, _options?: FetchOptions): Promise<FetchResult<AgentMailEvent>> {
    // Runtime memory is the record of the conversation.
    return { messages: [] };
  }

  async fetchThread(threadId: string): Promise<ThreadInfo> {
    return { id: threadId, channelId: threadId, isDM: true, metadata: {} };
  }

  async addReaction(): Promise<void> {
    // Email has no reactions.
  }

  async removeReaction(): Promise<void> {}

  async startTyping(): Promise<void> {
    // Email has no typing indicator.
  }

  private alreadySeen(eventId: string): boolean {
    if (this.seenEvents.has(eventId)) return true;
    this.seenEvents.add(eventId);
    if (this.seenEvents.size > EVENT_LRU_SIZE) {
      const oldest = this.seenEvents.values().next().value;
      if (oldest !== undefined) this.seenEvents.delete(oldest);
    }
    return false;
  }

  private remember(threadId: string, inbound: LastInbound): void {
    this.lastInbound.delete(threadId);
    this.lastInbound.set(threadId, inbound);
    if (this.lastInbound.size > THREAD_LRU_SIZE) {
      const oldest = this.lastInbound.keys().next().value;
      if (oldest !== undefined) this.lastInbound.delete(oldest);
    }
  }
}

export function createEmailAdapter(config: EmailAdapterConfig): EmailAdapter {
  return new EmailAdapter(config);
}

function safeJsonParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}
