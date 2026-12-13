import { validAgentFileLinkId } from "@/lib/api/agent-file-links-core";
import { parseReplyCard } from "@/lib/feed/turns/card";
import { imageRefSemver } from "@/lib/specialists/auto-update-logic";
import { compareSemver } from "@/lib/specialists/templates";
import type { Json } from "@/lib/supabase/types";

/**
 * The rules of files in a client's conversation (docs/client-api.md), both
 * ways. Pure: the routes, the prompt, the renderer and the tests use them.
 *
 * In: the client names a download address for each file sent with a message.
 * We download it once, when the message arrives, and keep a working copy for
 * a week; the agent computer gets that copy with the turn, never the client's
 * address. Out: a file or a page the agent links under its reply
 * (`file_link`, `html_link`) reaches the client as a file of that reply,
 * which its server downloads with its key. The client stores what its users
 * see; nobody there ever gets an address of ours.
 */

/** One file sent with a message. The agent computer takes no larger file from any channel. */
export const CLIENT_FILE_MAX_BYTES = 20 * 1024 * 1024;
/** All the files of one message together: what one request may make us hold in memory. */
export const CLIENT_MESSAGE_FILES_MAX_BYTES = 60 * 1024 * 1024;
/** How long one download may take. */
export const CLIENT_FILE_FETCH_TIMEOUT_MS = 20_000;
/** Redirects followed on a download, each checked like the first address. */
export const CLIENT_FILE_MAX_REDIRECTS = 3;
/** How long our working copy of a file sent with a message is kept. */
export const CLIENT_FILE_KEEP_DAYS = 7;
/** How long the address the agent computer downloads our copy from works. */
export const CLIENT_FILE_HANDOVER_SECONDS = 60 * 60;
/** The minute of each hour the cron sweeps copies past their keep. */
export const CLIENT_FILE_SWEEP_MINUTE = 7;
/** Counted in an agent computer's cloud storage and deleted with it (`cloudStoragePrefixes`). */
export const CLIENT_FILE_PREFIX = "client-files/";
/** The agent computer version that takes files with a turn and attaches the ones it links. */
export const CLIENT_FILES_MIN_RUNTIME = "0.307.0";
/** The request-context entry that tells the agent computer its file links become files of the reply. */
export const CLIENT_FILES_CONTEXT_KEY = "client_files";

/** A file sent with a message, as kept on the message. `key` is where our copy is; null when there is none. */
export type StoredClientFile = { name: string; type: string | null; size: number | null; key: string | null };

/** A file as the agent computer gets it with a message of the turn. */
export type DeliveryFile = { name: string; type: string | null; size: number | null; url: string };

/** Does an agent computer on this image take files? An unknown version reads as too old. */
export function runtimeTakesClientFiles(imageRef: string | null | undefined): boolean {
  const version = imageRefSemver(imageRef);
  return version !== null && compareSemver(version, CLIENT_FILES_MIN_RUNTIME) >= 0;
}

/** A name safe as the last part of a storage key. The name shown to the agent is the client's own. */
export function storageFileName(name: string): string {
  const cleaned = name
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N}._ -]+/gu, "_")
    .replace(/^\.+/, "")
    .trim();
  // By character, not by code unit: half of a letter outside the basic plane
  // is no text at all, and a key cannot hold it.
  return [...cleaned].slice(-120).join("").trim() || "file";
}

/** The day folder a copy goes in, UTC: what the sweep reads to know its age. */
export function clientFileDay(now: number = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

export function clientFileTenantPrefix(tenantId: string): string {
  return `${CLIENT_FILE_PREFIX}${tenantId}/`;
}

/** `client-files/<tenant>/<day>/<message>/<n>-<name>`. `message` is a hash: a client's ids never go in a key. */
export function clientFileKey(input: { tenantId: string; day: string; message: string; index: number; name: string }): string {
  return `${clientFileTenantPrefix(input.tenantId)}${input.day}/${input.message}/${input.index}-${storageFileName(input.name)}`;
}

/** The day a stored copy was made, from its key; null for a key that is not one of these. */
export function clientFileKeyDay(key: string): string | null {
  const match = /^client-files\/[0-9a-f-]{36}\/(\d{4}-\d{2}-\d{2})\//.exec(key);
  return match ? match[1]! : null;
}

/** Is a copy made on `day` past its keep? A day that does not parse is never swept. */
export function clientFileDayExpired(day: string, now: number = Date.now()): boolean {
  const made = Date.parse(`${day}T00:00:00Z`);
  if (!Number.isFinite(made)) return false;
  // The whole day it was made on counts as its first.
  return now - made >= (CLIENT_FILE_KEEP_DAYS + 1) * 24 * 60 * 60 * 1000;
}

const MIME = /^[\w.+-]+\/[\w.+-]+$/;
/** Types that say nothing: what storage answers for a file nobody labelled. */
const GENERIC_TYPES = new Set(["application/octet-stream", "binary/octet-stream", "application/unknown", "application/x-download"]);
const TYPE_ALIASES: Readonly<Record<string, string>> = { "image/jpg": "image/jpeg", "image/pjpeg": "image/jpeg", "image/x-png": "image/png" };
/** What a name's ending says, for the kinds an agent meets most. */
const EXTENSION_TYPES: Readonly<Record<string, string>> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", heic: "image/heic",
  pdf: "application/pdf", csv: "text/csv", txt: "text/plain", json: "application/json",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", xls: "application/vnd.ms-excel",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  mp3: "audio/mpeg", m4a: "audio/mp4", wav: "audio/wav", ogg: "audio/ogg", mp4: "video/mp4", mov: "video/quicktime",
};
/** The types an agent computer shows to the model as they are: a wrong one of these fails the turn at the model. */
const SHOWN_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "application/pdf"]);

/** What the first bytes say a file is, for the types whose label we never take on trust. */
export function sniffFileType(bytes: Uint8Array): string | null {
  const at = (offset: number, ...values: number[]) => values.every((value, index) => bytes[offset + index] === value);
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (at(0, 0xff, 0xd8, 0xff)) return "image/jpeg";
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return "image/webp";
  if (at(0, 0x47, 0x49, 0x46, 0x38)) return "image/gif";
  if (at(0, 0x25, 0x50, 0x44, 0x46, 0x2d)) return "application/pdf";
  return null;
}

function namedType(value: string | null): string | null {
  const type = value?.split(";")[0]?.trim().toLowerCase() ?? "";
  if (!MIME.test(type) || GENERIC_TYPES.has(type)) return null;
  return TYPE_ALIASES[type] ?? type;
}

/**
 * The type we store and hand over. A picture or a PDF is what its bytes say,
 * whatever it was called: the agent computer shows those to the model as they
 * are, and a file that only claims to be one would fail the turn there. For
 * the rest: the client's label, else the download's, else the name's ending.
 */
export function clientFileType(declared: string | null, header: string | null, name: string = "", bytes?: Uint8Array): string {
  const sniffed = bytes ? sniffFileType(bytes) : null;
  if (sniffed) return sniffed;
  const dot = name.lastIndexOf(".");
  const byName = dot >= 0 ? (EXTENSION_TYPES[name.slice(dot + 1).toLowerCase()] ?? null) : null;
  const type = namedType(declared) ?? namedType(header) ?? byName ?? "application/octet-stream";
  // The bytes were looked at and are not what the label says.
  return bytes && SHOWN_TYPES.has(type) ? "application/octet-stream" : type;
}

/** The files kept on a message; anything else reads as none. */
export function storedClientFiles(value: unknown): StoredClientFile[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const file = item as Partial<StoredClientFile>;
    if (typeof file.name !== "string" || file.name.length === 0) return [];
    return [
      {
        name: file.name,
        type: typeof file.type === "string" ? file.type : null,
        size: typeof file.size === "number" ? file.size : null,
        key: typeof file.key === "string" && file.key.startsWith(CLIENT_FILE_PREFIX) ? file.key : null,
      },
    ];
  });
}

// ---------------------------------------------------------------------------
// Out: the files of a reply

/**
 * A file under a reply. `url` is ours and takes the client's key, like every
 * other call. It answers for as long as we keep the reply (a week): the
 * client downloads the file when the event arrives and keeps it.
 */
export type PublicFile = {
  id: string;
  name: string;
  /** What the agent called it on its button, when it said. */
  label: string | null;
  type: string;
  size: number;
  url: string;
};

/**
 * What links made on a turn in a client's conversation are recorded under
 * (`CLIENT_FILES_PLATFORM` in apps/mastra-runtime/src/client-files.ts).
 */
export const CLIENT_FILES_PLATFORM = "agentos-client";

/** A stored link (`agent_file_links`), as far as a reply's file needs it. */
export type FileLinkRow = {
  link_id: string;
  tenant_id: string;
  agent_slug: string;
  channel_platform: string | null;
  created_at: string;
  filename: string;
  title: string | null;
  mime_type: string;
  size_bytes: number;
  status: string;
  expires_at: string | null;
  r2_key: string;
};

const FILE_ID = /^file_([0-9a-f]{32})([A-Za-z0-9_-]{32})$/;

/**
 * A reply file's id: the reply it is under and the link the agent made. The
 * reply is in the id so that a client can only ever download what is under a
 * reply of its own conversations, whatever link ids it has seen.
 */
export function publicFileId(messageId: string, linkId: string): string {
  return `file_${messageId.replace(/-/g, "").toLowerCase()}${linkId}`;
}

export function parseFileId(value: unknown): { messageId: string; linkId: string } | null {
  const match = typeof value === "string" ? FILE_ID.exec(value) : null;
  if (!match) return null;
  const hex = match[1]!;
  return {
    messageId: `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`,
    linkId: match[2]!,
  };
}

/** The link a button opens, when it is one of our file links (`/app/files/<id>` on an address of ours). */
export function buttonFileLinkId(url: string, ownOrigins: readonly string[]): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (!ownOrigins.includes(parsed.origin)) return null;
  const match = /^\/app\/files\/([^/]+)\/?$/.exec(parsed.pathname);
  return match && validAgentFileLinkId(match[1]!) ? match[1]! : null;
}

/** The file links under a stored reply, in the order of its buttons, each once. */
export function replyFileLinks(card: Json | null, ownOrigins: readonly string[]): { linkId: string; label: string }[] {
  const seen = new Set<string>();
  const found: { linkId: string; label: string }[] = [];
  for (const button of parseReplyCard(card)?.buttons ?? []) {
    const linkId = buttonFileLinkId(button.url, ownOrigins);
    if (!linkId || seen.has(linkId)) continue;
    seen.add(linkId);
    found.push({ linkId, label: button.label });
  }
  return found;
}

/** Can a stored link still be downloaded? */
export function fileLinkServable(row: Pick<FileLinkRow, "status" | "expires_at">, now: number = Date.now()): boolean {
  if (row.status !== "ready") return false;
  return !row.expires_at || new Date(row.expires_at).getTime() > now;
}

/** The turn a reply belongs to, as far as deciding its files needs it. */
export type ReplyTurn = { agentSlug: string; startedAt: string };

/**
 * Is this stored link a file of that reply? A button is not proof: an agent
 * can be talked into putting any address under its reply (`reply_buttons`
 * takes one), and every link of the agent computer sits in the same table,
 * the ones made for its members in a group or by a task among them. So the
 * link has to be one the replying agent made, on a turn in a client's
 * conversation, after this turn began. Nothing older, nothing another agent
 * made, and nothing made for members can come out this way.
 */
export function fileLinkOfReply(row: FileLinkRow, turn: ReplyTurn, now: number = Date.now()): boolean {
  if (!fileLinkServable(row, now)) return false;
  if (row.channel_platform !== CLIENT_FILES_PLATFORM || row.agent_slug !== turn.agentSlug) return false;
  const made = Date.parse(row.created_at);
  const started = Date.parse(turn.startedAt);
  return Number.isFinite(made) && Number.isFinite(started) && made >= started;
}

/**
 * What the bytes of a reply's file are sent with. Always a download, never a
 * page of ours: an agent's HTML carries scripts. The stored type keeps its
 * charset, which a page without one of its own is read by.
 */
export function clientFileHeaders(file: { contentType: string }, length: string | null): Record<string, string> {
  return {
    "Content-Type": file.contentType,
    "Cache-Control": "private, no-store",
    "Content-Disposition": "attachment",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "sandbox; default-src 'none'",
    ...(length ? { "Content-Length": length } : {}),
  };
}

export function renderFile(input: { messageId: string; row: FileLinkRow; label: string | null; origin: string }): PublicFile {
  const id = publicFileId(input.messageId, input.row.link_id);
  return {
    id,
    name: input.row.filename,
    label: input.label && input.label !== input.row.filename ? input.label : (input.row.title ?? null),
    type: input.row.mime_type.split(";")[0]!.trim(),
    size: input.row.size_bytes,
    url: `${input.origin}/api/v1/files/${id}`,
  };
}
