// iMessage channel over Photon (Spectrum Cloud) — per-agent webhook adapter.
//
// Apple has no public iMessage API, so the line is Photon's: the operator
// signs up at app.photon.codes and pastes the project's ID and secret. Photon
// hosts the numbers (a shared pool on Free/Pro, dedicated numbers on
// Business) and delivers inbound messages to a signed HTTPS webhook, so the
// agent computer can still scale to zero between conversations.
//
// The transport is Photon's own Chat SDK adapter
// (`@photon-ai/chat-adapter-imessage`, cloud mode): it verifies the
// `X-Spectrum-Signature` HMAC over the raw body, parses the `messages` event,
// rebuilds the conversation from its chat GUID and sends through spectrum-ts.
// This module adds what the Agent OS pipeline needs on top:
//
//   * Credentials are PER-AGENT secret-store keys (`PHOTON_*__<SLUG>`, the
//     `imessage` namespace). The project pair is read lazily, when the
//     adapter first talks to Photon, so a boot never waits on Photon.
//   * `initialize()` can't take the runtime down (Mastra calls it
//     fire-and-forget), and `disconnect()` stops the spectrum-ts instance so
//     a reload doesn't leave its token-renewal timer behind.
//   * Group chats are dropped (v1 is 1:1, same as LINE): pairing and memory
//     identity are per sender.
//   * Edits are refused, so a reply arrives as one message instead of a
//     bubble that keeps changing under an "Edited" label.
//   * Inbound pictures and files: the webhook carries only their metadata, so
//     `hydrateInboundAttachments` fetches the bytes through spectrum-ts and
//     hands them to the shared hydrator (adapter-attachments.ts).
//
// The REST half (project info, webhook registration, shared-pool contacts)
// is plain `fetch` against `https://spectrum.photon.codes` with HTTP Basic
// `projectId:projectSecret` — the register flow (imessage-register.ts) and
// the contacts route use it.
//
// Shared pool, the part that shapes the product: on Free/Pro, Photon only
// lets a project talk to people it has registered as users. Registering a
// phone number assigns it one of the pool's numbers, and that is the number
// the person texts (`registerPhotonContact`). Nobody can reach the agent
// before that, so the connected panel and the landing page register people
// first, then open Messages on their assigned number.

import { createiMessageAdapter, type iMessageAdapter } from "@photon-ai/chat-adapter-imessage";
import { imessage } from "@spectrum-ts/imessage";
import type { ChatInstance, Message, WebhookOptions } from "chat";

import type { HydratableMessage } from "./lark-attachments.js";

const DEFAULT_PHOTON_API = "https://spectrum.photon.codes";
const REQUEST_TIMEOUT_MS = 15_000;
const PROJECT_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const E164_RE = /^\+[1-9]\d{6,14}$/;

/** Photon's REST base. Overridable for tests and a future regional endpoint. */
export function photonApiBase(): string {
  return (process.env.PHOTON_API_URL?.trim() || DEFAULT_PHOTON_API).replace(/\/+$/, "");
}

export type PhotonCredentials = { projectId: string; projectSecret: string };

/** How the project's iMessage numbers work (see the module comment). */
export type PhotonLineType = "shared" | "dedicated";

/**
 * Secret-store key names for an agent's Photon project. Same slug→suffix
 * transform as `larkSecretKeys` (channels.ts) so the keys satisfy the env-key
 * grammar in secrets.ts.
 */
export function imessageSecretKeys(agentSlug: string): {
  projectId: string;
  projectSecret: string;
  webhookSecret: string;
  webhookId: string;
  lineType: string;
  phoneNumber: string;
} {
  const suffix = agentSlug.toUpperCase().replace(/[^A-Z0-9]+/g, "_");
  return {
    projectId: `PHOTON_PROJECT_ID__${suffix}`,
    projectSecret: `PHOTON_PROJECT_SECRET__${suffix}`,
    webhookSecret: `PHOTON_WEBHOOK_SECRET__${suffix}`,
    webhookId: `PHOTON_WEBHOOK_ID__${suffix}`,
    lineType: `PHOTON_LINE_TYPE__${suffix}`,
    phoneNumber: `PHOTON_PHONE_NUMBER__${suffix}`,
  };
}

/** A Photon REST call that came back with an error. */
export class PhotonApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "PhotonApiError";
  }
}

/**
 * Photon refused the pasted project ID / secret, or the project can't do
 * iMessage. The register route maps it to 422 so the connect form shows the
 * message instead of a generic failure.
 */
export class PhotonCredentialError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PhotonCredentialError";
  }
}

/**
 * Registering a person failed for a reason they (or the operator) can act on:
 * a malformed number, or a shared pool with no free slot. 422 at the route.
 */
export class PhotonContactError extends Error {
  constructor(
    readonly code: "invalid_number" | "pool_full" | "not_connected",
    message: string,
  ) {
    super(message);
    this.name = "PhotonContactError";
  }
}

function basicAuth(credentials: PhotonCredentials): string {
  return `Basic ${Buffer.from(`${credentials.projectId}:${credentials.projectSecret}`).toString("base64")}`;
}

async function photonRequest<T>(
  credentials: PhotonCredentials,
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<T> {
  const response = await fetch(`${photonApiBase()}${path}`, {
    method: init.method ?? "GET",
    headers: {
      Authorization: basicAuth(credentials),
      Accept: "application/json",
      ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const text = await response.text().catch(() => "");
  type Envelope = { succeed?: unknown; data?: unknown; code?: unknown; message?: unknown };
  let parsed: Envelope | null;
  try {
    parsed = text ? (JSON.parse(text) as Envelope) : null;
  } catch {
    parsed = null;
  }
  if (!response.ok || parsed?.succeed === false) {
    const code = typeof parsed?.code === "string" ? parsed.code : "UNKNOWN";
    const message =
      typeof parsed?.message === "string" && parsed.message
        ? parsed.message
        : text.slice(0, 300) || `HTTP ${response.status}`;
    throw new PhotonApiError(response.status, code, message);
  }
  return (parsed?.data ?? null) as T;
}

/** Validate the pasted pair's shape before anything leaves the box. */
export function assertPhotonCredentialShape(credentials: PhotonCredentials): void {
  if (!PROJECT_ID_RE.test(credentials.projectId)) {
    throw new PhotonCredentialError(
      "That project ID doesn't look right. Copy it from your project's settings at app.photon.codes (it looks like 1a2b3c4d-…).",
    );
  }
  if (!credentials.projectSecret) {
    throw new PhotonCredentialError("Paste the project secret from app.photon.codes.");
  }
}

function credentialErrorFrom(err: unknown): never {
  if (err instanceof PhotonApiError && (err.status === 401 || err.status === 403)) {
    throw new PhotonCredentialError(
      "Photon didn't accept that project ID and secret. Check both in your project's settings at app.photon.codes.",
    );
  }
  if (err instanceof PhotonApiError && err.status === 404) {
    throw new PhotonCredentialError(
      "Photon has no project with that ID. Check it in your project's settings at app.photon.codes.",
    );
  }
  throw err;
}

export type PhotonLineInfo = {
  type: PhotonLineType;
  /** Dedicated numbers (E.164). Empty on a shared pool, whose numbers are per person. */
  phoneNumbers: string[];
};

/**
 * The project's iMessage setup: shared pool or dedicated numbers. Also the
 * credential check — a wrong pair fails here with a PhotonCredentialError.
 */
export async function fetchPhotonLineInfo(credentials: PhotonCredentials): Promise<PhotonLineInfo> {
  assertPhotonCredentialShape(credentials);
  const info = await photonRequest<{ type?: unknown } | null>(
    credentials,
    `/projects/${credentials.projectId}/imessage/`,
  ).catch(credentialErrorFrom);
  const type: PhotonLineType = info?.type === "dedicated" ? "dedicated" : "shared";
  if (type === "shared") return { type, phoneNumbers: [] };
  const lines = await photonRequest<{ lines?: unknown } | null>(
    credentials,
    `/projects/${credentials.projectId}/lines/`,
  ).catch(credentialErrorFrom);
  const phoneNumbers = (Array.isArray(lines?.lines) ? lines.lines : [])
    .filter(
      (line): line is { platform: string; phoneNumber: string; status?: string } =>
        Boolean(line) &&
        typeof line === "object" &&
        (line as { platform?: unknown }).platform === "imessage" &&
        typeof (line as { phoneNumber?: unknown }).phoneNumber === "string",
    )
    .filter((line) => line.status !== "unavailable")
    .map((line) => line.phoneNumber);
  return { type, phoneNumbers };
}

type PhotonWebhook = { id: string; webhookUrl: string; signingSecret?: string };

/**
 * Register `webhookUrl` for the project's inbound messages and return the
 * legacy signing secret (the one Photon's adapter verifies). The secret is
 * only ever returned here, so a URL that is already registered (state lost
 * on this side) is deleted and registered again to get a fresh one.
 */
export async function registerPhotonWebhook(
  credentials: PhotonCredentials,
  webhookUrl: string,
): Promise<{ id: string; signingSecret: string }> {
  const create = () =>
    photonRequest<PhotonWebhook>(credentials, `/projects/${credentials.projectId}/webhooks/`, {
      method: "POST",
      body: {
        webhookUrl,
        schemaVersion: "normalized-events.v1",
        eventTypes: ["message.received"],
      },
    });
  let created: PhotonWebhook;
  try {
    created = await create();
  } catch (err) {
    if (!(err instanceof PhotonApiError) || err.status !== 409) credentialErrorFrom(err);
    const existing = await listPhotonWebhooks(credentials);
    for (const hook of existing.filter((entry) => entry.webhookUrl === webhookUrl)) {
      await deletePhotonWebhook(credentials, hook.id);
    }
    created = await create();
  }
  if (!created?.id || typeof created.signingSecret !== "string" || !created.signingSecret) {
    throw new Error("Photon registered the webhook but returned no signing secret");
  }
  return { id: created.id, signingSecret: created.signingSecret };
}

export async function listPhotonWebhooks(credentials: PhotonCredentials): Promise<PhotonWebhook[]> {
  const data = await photonRequest<unknown>(credentials, `/projects/${credentials.projectId}/webhooks/`);
  return (Array.isArray(data) ? data : []).filter(
    (entry): entry is PhotonWebhook =>
      Boolean(entry) &&
      typeof (entry as PhotonWebhook).id === "string" &&
      typeof (entry as PhotonWebhook).webhookUrl === "string",
  );
}

/** Delete a webhook. Already gone (404) counts as done. */
export async function deletePhotonWebhook(credentials: PhotonCredentials, webhookId: string): Promise<void> {
  try {
    await photonRequest(credentials, `/projects/${credentials.projectId}/webhooks/${encodeURIComponent(webhookId)}`, {
      method: "DELETE",
    });
  } catch (err) {
    if (err instanceof PhotonApiError && err.status === 404) return;
    throw err;
  }
}

export type PhotonContact = {
  /** The person's own number (E.164). */
  phoneNumber: string;
  /** The number they text to reach the agent. */
  textNumber: string;
  /** Photon's user id on a shared pool; null on a dedicated line. */
  userId: string | null;
};

/**
 * Make `phoneNumber` able to reach the agent, and say which number to text.
 * Shared pool: register (or re-find — Photon keys users by number) the person
 * and use their assigned pool number. Dedicated: everyone texts the line.
 */
export async function registerPhotonContact(
  credentials: PhotonCredentials,
  line: { type: PhotonLineType; phoneNumber: string | null },
  input: { phoneNumber: string; firstName?: string | null; lastName?: string | null },
): Promise<PhotonContact> {
  if (!E164_RE.test(input.phoneNumber)) {
    throw new PhotonContactError(
      "invalid_number",
      "Give the phone number with its country code, e.g. +81 90 1234 5678.",
    );
  }
  if (line.type === "dedicated") {
    if (!line.phoneNumber) {
      throw new PhotonContactError(
        "not_connected",
        "This Photon project has no dedicated iMessage number yet. Add one at app.photon.codes, then reconnect iMessage.",
      );
    }
    return { phoneNumber: input.phoneNumber, textNumber: line.phoneNumber, userId: null };
  }
  try {
    const user = await photonRequest<{ id?: unknown; assignedPhoneNumber?: unknown }>(
      credentials,
      `/projects/${credentials.projectId}/users/`,
      {
        method: "POST",
        body: {
          type: "shared",
          phoneNumber: input.phoneNumber,
          ...(input.firstName ? { firstName: input.firstName } : {}),
          ...(input.lastName ? { lastName: input.lastName } : {}),
        },
      },
    );
    if (typeof user?.assignedPhoneNumber !== "string" || !user.assignedPhoneNumber) {
      throw new Error("Photon registered the person but assigned no number");
    }
    return {
      phoneNumber: input.phoneNumber,
      textNumber: user.assignedPhoneNumber,
      userId: typeof user.id === "string" ? user.id : null,
    };
  } catch (err) {
    if (err instanceof PhotonApiError && (err.status === 401 || err.status === 403)) credentialErrorFrom(err);
    // 422 is a number Photon won't take; 409/402/429 and pool wording mean
    // there is no free slot (Free plans have 25, Pro 100).
    if (err instanceof PhotonApiError && err.status === 422) {
      throw new PhotonContactError("invalid_number", "Photon didn't accept that phone number.");
    }
    if (
      err instanceof PhotonApiError &&
      (err.status === 402 || err.status === 409 || /limit|max|quota|pool|available/i.test(`${err.code} ${err.message}`))
    ) {
      throw new PhotonContactError(
        "pool_full",
        "The Photon project has no free iMessage slot for another person. Remove someone in Photon or upgrade the plan.",
      );
    }
    throw err;
  }
}

/** An `sms:` link that opens Messages on `number` with `body` typed in. */
export function smsLink(number: string, body?: string | null): string {
  // `?&body=` is the form both iOS and Android read.
  return body ? `sms:${number}?&body=${encodeURIComponent(body)}` : `sms:${number}`;
}

// ---------------------------------------------------------------------------
// The adapter
// ---------------------------------------------------------------------------

/** Webhook payload fields this module reads (normalized-events.v1). */
type PhotonWebhookContent = {
  type?: string;
  id?: string;
  content?: PhotonWebhookContent;
  items?: Array<{ content?: PhotonWebhookContent }>;
};

type PhotonWebhookPayload = {
  space?: { id?: string; type?: string; phone?: string };
  message?: {
    space?: { phone?: string };
    content?: PhotonWebhookContent;
  };
};

/**
 * The attachment ids in a message's content, in the order Photon's adapter
 * lists the message's attachments (its `extractAttachments` walk), so index
 * `i` here belongs to `message.attachments[i]`.
 */
export function photonAttachmentIds(content: PhotonWebhookContent | undefined): Array<string | null> {
  const ids: Array<string | null> = [];
  const visit = (node: PhotonWebhookContent | undefined) => {
    if (!node) return;
    if (node.type === "attachment" || node.type === "voice") {
      ids.push(typeof node.id === "string" && node.id ? node.id : null);
    } else if (node.type === "reply") {
      visit(node.content);
    } else if (node.type === "group") {
      for (const item of node.items ?? []) visit(item.content);
    }
  };
  visit(content);
  return ids;
}

/** Photon's adapter members this module reaches past the public types for. */
type PhotonAdapterInternals = {
  ensureApp(): Promise<void>;
  routeWebhookMessage(payload: PhotonWebhookPayload, options?: WebhookOptions): void;
};

export type ImessageAdapterConfig = {
  agentSlug: string;
  /** Secret-store key NAMES (values are read from `process.env`). */
  envKeys: { projectId: string; projectSecret: string; webhookSecret: string };
  /** Bot display name (the agent's name). */
  userName: string;
  /** Test hook: how attachment bytes are fetched (default: spectrum-ts). */
  fetchAttachment?: PhotonAttachmentFetcher;
};

type PhotonAttachmentFile = { read(): Promise<Uint8Array | ArrayBuffer | Buffer> };

export type PhotonAttachmentFetcher = (
  app: NonNullable<iMessageAdapter["app"]>,
  guid: string,
  phone: string | undefined,
) => Promise<PhotonAttachmentFile | undefined>;

const spectrumAttachmentFetcher: PhotonAttachmentFetcher = (app, guid, phone) => {
  const platform = imessage(app as never) as unknown as {
    getAttachment(guid: string, phone?: string): Promise<PhotonAttachmentFile | undefined>;
  };
  return platform.getAttachment(guid, phone);
};

export type ImessageChannelAdapter = iMessageAdapter & {
  /** Fetch inbound attachment bytes so the shared hydrator can save and cap them. */
  hydrateInboundAttachments(message: HydratableMessage): Promise<void>;
  disconnect(): Promise<void>;
};

const connectErrors = new Map<string, string>();

/** The last failure to reach Photon for an agent, if the latest attempt failed. */
export function getImessageConnectError(agentSlug: string): string | null {
  return connectErrors.get(agentSlug) ?? null;
}

export function createImessageAdapter(config: ImessageAdapterConfig): ImessageChannelAdapter {
  const { agentSlug, envKeys } = config;
  const adapter = createiMessageAdapter({
    // Read when the adapter first talks to Photon, not at construction: the
    // register flow writes the pair, then reloads the agent.
    credentials: () => ({
      projectId: process.env[envKeys.projectId] ?? "",
      projectSecret: process.env[envKeys.projectSecret] ?? "",
    }),
    webhookSecret: process.env[envKeys.webhookSecret] ?? "",
  }) as ImessageChannelAdapter;
  // The SDK's field defaults to "" — name the bot after the agent like the
  // other channels do.
  (adapter as unknown as { userName: string }).userName = config.userName;

  const internals = adapter as unknown as PhotonAdapterInternals;

  // Mastra calls `initialize()` fire-and-forget. The SDK's version builds the
  // spectrum-ts instance right away (two Photon calls); a Photon outage or a
  // revoked secret must not escape as an unhandled rejection. The chat
  // instance is set before the network work, so webhooks still route, and the
  // SDK retries the build on the next send.
  const initialize = adapter.initialize.bind(adapter);
  adapter.initialize = async (chat: ChatInstance) => {
    try {
      await initialize(chat);
      connectErrors.delete(agentSlug);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      connectErrors.set(agentSlug, message);
      console.error(`[imessage] agent ${agentSlug}: could not reach Photon yet (will retry on the next message):`, message);
    }
  };

  // 1:1 only, like LINE: pairing and memory identity are per sender, and a
  // group thread would have the agent answer every member's message.
  const routeWebhookMessage = internals.routeWebhookMessage.bind(adapter);
  internals.routeWebhookMessage = (payload, options) => {
    if (payload?.space?.type === "group") return;
    routeWebhookMessage(payload, options);
  };

  // Every iMessage edit shows an "Edited" label, and the channel pipeline
  // streams a reply by editing its first bubble over and over. Refusing the
  // edit makes the pipeline fall back to one buffered post (LINE does the same).
  adapter.editMessage = async () => {
    throw new Error("iMessage replies are posted once, not edited (edits show an Edited label)");
  };

  // A reload builds a fresh adapter; stop the old spectrum-ts instance so its
  // token-renewal timer and clients go with it.
  adapter.disconnect = async () => {
    const app = adapter.app;
    adapter.app = null;
    await app?.stop().catch((err: unknown) => {
      console.warn(`[imessage] agent ${agentSlug}: stopping the Photon client failed:`, err);
    });
  };

  adapter.hydrateInboundAttachments = async (message: HydratableMessage) => {
    const attachments = message.attachments ?? [];
    if (attachments.length === 0) return;
    const raw = (message as unknown as Message<PhotonWebhookPayload["message"]>).raw;
    const ids = photonAttachmentIds(raw?.content);
    const phone = raw?.space?.phone;
    if (!ids.some(Boolean)) return;
    try {
      await internals.ensureApp();
    } catch (err) {
      console.warn(`[imessage] agent ${agentSlug}: can't fetch attachments, Photon unreachable:`, err);
      return;
    }
    const app = adapter.app;
    if (!app) return;
    const fetchAttachment = config.fetchAttachment ?? spectrumAttachmentFetcher;
    attachments.forEach((attachment, index) => {
      const id = ids[index];
      if (!id) return;
      let cached: Promise<Buffer> | null = null;
      (attachment as { fetchData?: () => Promise<Buffer> }).fetchData = () => {
        cached ??= (async () => {
          const file = await fetchAttachment(app, id, phone);
          if (!file) throw new Error(`Photon has no attachment ${id}`);
          const bytes = await file.read();
          return Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes as ArrayBuffer);
        })();
        return cached;
      };
    });
  };

  return adapter;
}
