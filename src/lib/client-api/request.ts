import { MAX_DISCUSSION_MESSAGE_CHARS } from "@/lib/discussion/message-limits";

import { webhookTarget } from "./delivery-rules";
import { requestableModel } from "./model-prices";

/**
 * What a client may send to `POST …/conversations/{conversation}/messages`
 * (docs/client-api.md), checked before anything is stored. Pure, so every
 * refusal is testable without a database.
 */

/** The longest id a client may give us for one of its own things. */
export const CLIENT_ID_MAX_CHARS = 200;
export const CLIENT_NAME_MAX_CHARS = 200;
/** Agents one message may hand itself to. */
export const CLIENT_MAX_MENTIONS = 5;
/** Context messages sent beside the message itself. */
export const CLIENT_RECENT_MAX_MESSAGES = 50;
/** All the context text together. The prompt keeps the newest that fit its own budget. */
export const CLIENT_RECENT_MAX_CHARS = 200_000;
export const CLIENT_MAX_ATTACHMENTS = 20;
/** A file's download address. */
export const CLIENT_FILE_URL_MAX_CHARS = 8000;
/** The whole request, before parsing. */
export const CLIENT_REQUEST_MAX_BYTES = 1_500_000;

export type ClientConversationKind = "group" | "dm";

export type ClientRecentMessage = {
  id: string | null;
  text: string;
  author: { id: string | null; name: string | null };
  created_at: string | null;
};

/** A file sent with a message, as the agent is told of it when it cannot be opened. */
export type ClientAttachmentNote = { name: string; type: string | null; size: number | null };

/**
 * A file sent with a message, as the client describes it. `url` is where we
 * download it from, once, when the message arrives (files.ts); it is never
 * stored. Null: the client only named the file, and the agent cannot open it.
 */
export type ClientAttachmentInput = ClientAttachmentNote & { url: string | null };

export type PostMessageInput = {
  conversation: { kind: ClientConversationKind; title: string | null };
  message: {
    id: string;
    text: string;
    author: { id: string; name: string };
    createdAt: string;
    attachments: ClientAttachmentInput[];
  };
  mentions: string[];
  recent: ClientRecentMessage[];
  /**
   * The model the replies to this message run on, an id from `GET /models`.
   * Null: each agent answers on its own.
   */
  model: string | null;
};

export type RequestRefusal = { ok: false; status: 400 | 413; code: "invalid_request" | "too_large"; message: string };

export type PostMessageParse = { ok: true; input: PostMessageInput } | RequestRefusal;

function invalid(message: string): RequestRefusal {
  return { ok: false, status: 400, code: "invalid_request", message };
}

function tooLarge(message: string): RequestRefusal {
  return { ok: false, status: 413, code: "too_large", message };
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

const NUL = String.fromCharCode(0);
const CONTROL = /\p{Cc}|\p{Zl}|\p{Zp}/u;

/**
 * Text as Postgres can store it: without NUL, and with no half of a
 * surrogate pair (a chat app that cut an emoji in two when it clipped a
 * message). Left as it came, either one fails the write, and every retry
 * after it, for as long as the message stays in the client's `recent`.
 */
export function storableText(value: string): string {
  const wellFormed = (value as string & { toWellFormed?: () => string }).toWellFormed?.() ?? value;
  return wellFormed.includes(NUL) ? wellFormed.split(NUL).join("") : wellFormed;
}

/**
 * A title or a name on one line. The agent reads these inside its
 * instructions for the turn, where a line break would let whoever named the
 * group or themselves start a line of their own.
 */
export function singleLine(value: string): string {
  return storableText(value).replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ").replace(/\s+/g, " ").trim();
}

/** An id of the client's: 1 to 200 characters, with nothing in it that isn't text. */
export function isClientId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= CLIENT_ID_MAX_CHARS &&
    value === value.trim() &&
    !CONTROL.test(value) &&
    storableText(value) === value
  );
}

function clientId(value: unknown): string | null {
  const trimmed = typeof value === "string" ? value.trim() : value;
  return isClientId(trimmed) ? trimmed : null;
}

/** A name on one line, no longer than `max`; null when nothing is left of it. */
function boundedName(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const line = singleLine(value);
  return line.length > 0 && line.length <= max ? line : null;
}

function isoTime(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 64) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

export function parsePostMessage(raw: unknown): PostMessageParse {
  const body = record(raw);
  if (!body) return invalid("The request body must be a JSON object.");

  const conversation = record(body.conversation);
  if (!conversation) return invalid("conversation is required.");
  if (conversation.kind !== "group" && conversation.kind !== "dm") {
    return invalid('conversation.kind must be "group" or "dm".');
  }
  let title: string | null = null;
  if (conversation.title !== undefined && conversation.title !== null) {
    if (typeof conversation.title !== "string" || singleLine(conversation.title).length > CLIENT_NAME_MAX_CHARS) {
      return invalid(`conversation.title must be a string of at most ${CLIENT_NAME_MAX_CHARS} characters.`);
    }
    title = singleLine(conversation.title) || null;
  }

  const message = record(body.message);
  if (!message) return invalid("message is required.");
  const id = clientId(message.id);
  if (!id) return invalid(`message.id must be a string of 1 to ${CLIENT_ID_MAX_CHARS} characters.`);
  if (typeof message.text !== "string") return invalid("message.text is required.");
  const text = storableText(message.text);
  if (text.trim().length === 0) return invalid("message.text is required.");
  if (text.length > MAX_DISCUSSION_MESSAGE_CHARS) {
    return tooLarge(`message.text is longer than ${MAX_DISCUSSION_MESSAGE_CHARS} characters.`);
  }
  const author = record(message.author);
  const authorId = clientId(author?.id);
  const authorName = boundedName(author?.name, CLIENT_NAME_MAX_CHARS);
  if (!authorId) return invalid(`message.author.id must be a string of 1 to ${CLIENT_ID_MAX_CHARS} characters.`);
  if (!authorName) return invalid(`message.author.name must be a string of 1 to ${CLIENT_NAME_MAX_CHARS} characters.`);
  const createdAt = isoTime(message.created_at);
  if (!createdAt) return invalid("message.created_at must be an ISO 8601 time.");

  const attachments: ClientAttachmentInput[] = [];
  if (message.attachments !== undefined && message.attachments !== null) {
    if (!Array.isArray(message.attachments) || message.attachments.length > CLIENT_MAX_ATTACHMENTS) {
      return invalid(`message.attachments must be an array of at most ${CLIENT_MAX_ATTACHMENTS} files.`);
    }
    for (const item of message.attachments) {
      const file = record(item);
      const name = boundedName(file?.name, CLIENT_NAME_MAX_CHARS);
      if (!file || !name) return invalid("Every attachment needs a name.");
      let url: string | null = null;
      if (file.url !== undefined && file.url !== null) {
        // The same rule as the address events go to: https, a named public host.
        // Longer than a receiver's: a signed storage address carries a session token.
        const target = webhookTarget(typeof file.url === "string" ? file.url : null, { maxLength: CLIENT_FILE_URL_MAX_CHARS });
        if (!target) return invalid(`The url of attachment "${name}" must be a public https address.`);
        url = target.toString();
      }
      attachments.push({
        name,
        type: boundedName(file.type, CLIENT_NAME_MAX_CHARS),
        size: typeof file.size === "number" && Number.isFinite(file.size) && file.size >= 0 ? file.size : null,
        url,
      });
    }
  }

  if (!Array.isArray(body.mentions) || body.mentions.length === 0) {
    return invalid("mentions must name at least one agent.");
  }
  const mentions: string[] = [];
  for (const item of body.mentions) {
    const agent = clientId(item);
    if (!agent) return invalid("mentions must be an array of agent ids.");
    if (!mentions.includes(agent)) mentions.push(agent);
  }
  if (mentions.length > CLIENT_MAX_MENTIONS) {
    return invalid(`mentions may name at most ${CLIENT_MAX_MENTIONS} agents.`);
  }

  const recent: ClientRecentMessage[] = [];
  if (body.recent !== undefined && body.recent !== null) {
    if (!Array.isArray(body.recent)) return invalid("recent must be an array.");
    if (body.recent.length > CLIENT_RECENT_MAX_MESSAGES) {
      return tooLarge(`recent has more than ${CLIENT_RECENT_MAX_MESSAGES} messages.`);
    }
    let chars = 0;
    for (const item of body.recent) {
      const entry = record(item);
      if (!entry || typeof entry.text !== "string") return invalid("Every message in recent needs a text.");
      const entryText = storableText(entry.text);
      chars += entryText.length;
      if (chars > CLIENT_RECENT_MAX_CHARS) {
        return tooLarge(`recent holds more than ${CLIENT_RECENT_MAX_CHARS} characters of text.`);
      }
      const entryAuthor = record(entry.author);
      recent.push({
        id: clientId(entry.id),
        text: entryText,
        author: {
          id: clientId(entryAuthor?.id),
          name: boundedName(entryAuthor?.name, CLIENT_NAME_MAX_CHARS),
        },
        created_at: isoTime(entry.created_at),
      });
    }
  }

  let model: string | null = null;
  if (body.model !== undefined && body.model !== null) {
    if (typeof body.model !== "string" || !requestableModel(body.model)) {
      return invalid("model must be an id that GET /models lists, such as openai/gpt-6.1-sol.");
    }
    model = body.model;
  }

  return {
    ok: true,
    input: {
      conversation: { kind: conversation.kind, title },
      message: { id, text, author: { id: authorId, name: authorName }, createdAt, attachments },
      mentions,
      recent,
      model,
    },
  };
}

// ---------------------------------------------------------------------------
// Creating an agent computer

/** The agent computer's own limit on a display name (`/api/admin/tenants`). */
export const COMPUTER_NAME_MAX_CHARS = 64;
export const CLIENT_LOCALES = ["en", "ja", "zh-CN"] as const;
export type ClientLocale = (typeof CLIENT_LOCALES)[number];

/** The model providers a client can hand a key for, and the Keychain name each is stored under. */
export const MODEL_KEY_NAMES = {
  openai: "OPENAI_API_KEY",
  anthropic: "ANTHROPIC_API_KEY",
} as const;
export type ModelProvider = keyof typeof MODEL_KEY_NAMES;

export type CreateComputerInput = {
  externalId: string;
  name: string;
  locale: ClientLocale;
  owner: { email: string; name: string | null };
  /** Never stored by us: they go straight into the agent computer's Keychain. */
  modelKeys: Partial<Record<ModelProvider, string>>;
};

export type CreateComputerParse = { ok: true; input: CreateComputerInput } | RequestRefusal;

// Deliberately plain: one `@`, something on both sides, a dot in the domain,
// no spaces. Whether the mailbox exists is the client's to have checked.
const EMAIL = /^[^\s@<>()",;:\\]+@[^\s@<>()",;:\\]+\.[^\s@<>()",;:\\]{2,}$/;
const EMAIL_MAX_CHARS = 254;
const MODEL_KEY_MAX_CHARS = 500;

export function parseCreateComputer(raw: unknown): CreateComputerParse {
  const body = record(raw);
  if (!body) return invalid("The request body must be a JSON object.");

  const externalId = clientId(body.external_id);
  if (!externalId) return invalid(`external_id must be a string of 1 to ${CLIENT_ID_MAX_CHARS} characters.`);
  const name = boundedName(body.name, COMPUTER_NAME_MAX_CHARS);
  if (!name) return invalid(`name must be a string of 1 to ${COMPUTER_NAME_MAX_CHARS} characters.`);

  let locale: ClientLocale = "ja";
  if (body.locale !== undefined && body.locale !== null) {
    if (!CLIENT_LOCALES.includes(body.locale as ClientLocale)) {
      return invalid(`locale must be one of ${CLIENT_LOCALES.join(", ")}.`);
    }
    locale = body.locale as ClientLocale;
  }

  const owner = record(body.owner);
  const email = typeof owner?.email === "string" ? owner.email.trim().toLowerCase() : "";
  if (!email || email.length > EMAIL_MAX_CHARS || !EMAIL.test(email) || CONTROL.test(email)) {
    return invalid("owner.email must be an email address.");
  }
  let ownerName: string | null = null;
  if (owner?.name !== undefined && owner?.name !== null) {
    ownerName = boundedName(owner.name, CLIENT_NAME_MAX_CHARS);
    if (!ownerName) return invalid(`owner.name must be a string of 1 to ${CLIENT_NAME_MAX_CHARS} characters.`);
  }

  const keys = record(body.model_keys);
  if (!keys) return invalid("model_keys is required.");
  const modelKeys: Partial<Record<ModelProvider, string>> = {};
  for (const [provider, value] of Object.entries(keys)) {
    if (!(provider in MODEL_KEY_NAMES)) {
      return invalid(`model_keys.${provider} is not a provider we take a key for: ${Object.keys(MODEL_KEY_NAMES).join(", ")}.`);
    }
    if (value === null || value === undefined) continue;
    if (typeof value !== "string" || value.trim().length === 0 || value.length > MODEL_KEY_MAX_CHARS || CONTROL.test(value.trim())) {
      return invalid(`model_keys.${provider} must be the key as a string.`);
    }
    modelKeys[provider as ModelProvider] = value.trim();
  }
  if (Object.keys(modelKeys).length === 0) {
    return invalid("model_keys needs at least one key: agents cannot answer without a model.");
  }

  return { ok: true, input: { externalId, name, locale, owner: { email, name: ownerName }, modelKeys } };
}

const SLUG_MAX_CHARS = 24;

/**
 * The address of a new agent computer (`/<slug>` in the web app): what is
 * left of the name in lowercase letters and digits, and six characters that
 * make it this computer's alone. A name with nothing left (Japanese, say)
 * starts with `team`.
 */
export function computerSlug(name: string, unique: string): string {
  const tail = unique.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 6).padEnd(6, "0");
  const base = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, SLUG_MAX_CHARS - tail.length - 1)
    .replace(/-+$/g, "");
  return `${base || "team"}-${tail}`;
}

export type AddAgentParse = { ok: true; specialist: string } | RequestRefusal;

/** `POST …/agents`: which pre-built agent to add. Whether that id names one is the route's to say. */
export function parseAddAgent(raw: unknown): AddAgentParse {
  const body = record(raw);
  if (!body) return invalid("The request body must be a JSON object.");
  const specialist = typeof body.specialist === "string" ? body.specialist.trim() : "";
  if (!specialist || specialist.length > CLIENT_ID_MAX_CHARS) {
    return invalid("specialist must be the id of a pre-built agent, from GET /v1/specialists.");
  }
  return { ok: true, specialist };
}

export type OpenCardParse = { ok: true; user: { id: string; name: string | null } | null } | RequestRefusal;

/**
 * `POST /cards/{card}/open`: optionally, who pressed the card, by the client's
 * own id and name. Kept for the record and named to the agent when the card is
 * finished.
 */
export function parseOpenCard(raw: unknown): OpenCardParse {
  if (raw === null || raw === undefined) return { ok: true, user: null };
  const body = record(raw);
  if (!body) return invalid("The request body must be a JSON object.");
  if (body.user === undefined || body.user === null) return { ok: true, user: null };
  const user = record(body.user);
  const id = clientId(user?.id);
  if (!id) return invalid(`user.id must be a string of 1 to ${CLIENT_ID_MAX_CHARS} characters.`);
  let name: string | null = null;
  if (user?.name !== undefined && user?.name !== null) {
    name = boundedName(user.name, CLIENT_NAME_MAX_CHARS);
    if (!name) return invalid(`user.name must be a string of 1 to ${CLIENT_NAME_MAX_CHARS} characters.`);
  }
  return { ok: true, user: { id, name } };
}
