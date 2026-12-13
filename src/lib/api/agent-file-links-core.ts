import { normalizePublicationPath } from "./public-files-helpers";

/**
 * Pure rules for agent file links (docs/channels/file-links.md): links an
 * agent makes to something it wrote, which every member of the agent computer
 * can open after signing in, or anyone once it is made public. Two kinds, told
 * apart by the file's extension: an HTML page, which never expires; and a
 * downloadable file, which stops working after 30 days, public or not. No
 * server imports, so the runtime routes, the viewer and the tests share one
 * copy of each rule.
 */

/** A page is an answer, not an archive: 10 MB is generous for inline HTML. */
export const AGENT_FILE_LINK_MAX_BYTES = 10 * 1024 * 1024;

/** R2 prefix for link snapshots; counted in cloud storage, purged with the tenant. */
export const AGENT_FILE_LINK_PREFIX = "file-links/";

/** An HTML page: the long-answer format channels need. */
export const AGENT_FILE_LINK_CONTENT_TYPE = "text/html; charset=utf-8";

/** How long a downloadable file's link works. Pages don't expire. */
export const AGENT_FILE_LINK_FILE_TTL_DAYS = 30;

/** Downloadable file types by extension. No macro-enabled formats. */
const AGENT_FILE_LINK_FILE_TYPES: Readonly<Record<string, string>> = {
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  xls: "application/vnd.ms-excel",
  csv: "text/csv",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  pdf: "application/pdf",
  // Pictures: only a turn in another app's conversation links one
  // (docs/client-api.md), where a link is the only way a picture leaves. The
  // agent computer refuses them everywhere else (tools/file-link.ts). No SVG:
  // it can carry a script.
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
};

/** The content type of a downloadable file, or null when this type can't be linked as a file. */
function fileContentType(path: string): string | null {
  const dot = path.lastIndexOf(".");
  if (dot < 0) return null;
  const extension = path.slice(dot + 1).toLowerCase();
  return Object.hasOwn(AGENT_FILE_LINK_FILE_TYPES, extension) ? AGENT_FILE_LINK_FILE_TYPES[extension]! : null;
}

/** A null or missing expiry never expires. */
export function agentFileLinkExpired(expiresAt: string | null | undefined, now = Date.now()): boolean {
  return Boolean(expiresAt) && new Date(expiresAt!).getTime() <= now;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LINK_ID_RE = /^[A-Za-z0-9_-]{32}$/;
const AGENT_SLUG_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const PLATFORM_RE = /^[a-z0-9_-]{1,40}$/;
const HTML_PATH_RE = /\.html?$/i;

export function validAgentFileLinkId(id: string): boolean {
  return LINK_ID_RE.test(id);
}

/** The page a member opens. Under `/app`, a reserved slug, so no agent computer's URLs collide. */
export function agentFileLinkViewPath(linkId: string): string {
  return `/app/files/${linkId}`;
}

/** The sandboxed bytes the viewer frames. Member-gated like the page. */
export function agentFileLinkContentPath(linkId: string): string {
  return `/api/file-links/${linkId}`;
}

export function agentFileLinkKey(tenantId: string, objectId: string): string {
  return `${AGENT_FILE_LINK_PREFIX}${tenantId}/${objectId}`;
}

/**
 * Who can open a link. `members`: signed-in members of the agent computer
 * (the default). `public`: anyone with the URL, no sign-in, on the same URL.
 */
export type AgentFileLinkVisibility = "members" | "public";

/**
 * Why an agent made a link public: the sender's own words, quoted, and who
 * said them. The runtime checks the quote against what the sender actually
 * wrote (sender-words.ts); the control plane keeps it.
 */
export type AgentPublicRequest = { quote: string; senderId: string };

export type AgentFileLinkReservation = {
  tenantId: string;
  agentSlug: string;
  path: string;
  filename: string;
  title: string | null;
  sizeBytes: number;
  channelPlatform: string | null;
  visibility: AgentFileLinkVisibility;
  publicRequest: AgentPublicRequest | null;
  contentType: string;
  /** When a downloadable file's link stops working; null for a page. */
  expiresAt: string | null;
};

/** `public` needs the request that asked for it; `members` never carries one. */
function parseVisibility(record: Record<string, unknown>):
  | { visibility: AgentFileLinkVisibility; publicRequest: AgentPublicRequest | null }
  | { error: string } {
  const visibility = record.visibility ?? "members";
  if (visibility !== "members" && visibility !== "public") return { error: "visibility must be members or public" };
  if (visibility === "members") return { visibility, publicRequest: null };
  const raw = record.publicRequest && typeof record.publicRequest === "object"
    ? (record.publicRequest as Record<string, unknown>)
    : {};
  const quote = typeof raw.quote === "string" ? raw.quote.replace(/\s+/g, " ").trim().slice(0, 500) : "";
  const senderId = typeof raw.senderId === "string" ? raw.senderId.trim().slice(0, 200) : "";
  if (!quote || !senderId) return { error: "a public link needs the sender's request (quote and senderId)" };
  return { visibility, publicRequest: { quote, senderId } };
}

/** Validate a change of who can open a link, from the runtime. */
export function parseAgentVisibilityChange(body: unknown):
  | { tenantId: string; linkId: string; visibility: AgentFileLinkVisibility; publicRequest: AgentPublicRequest | null }
  | { error: string } {
  const record = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const tenantId = typeof record.tenantId === "string" ? record.tenantId : "";
  if (!UUID_RE.test(tenantId)) return { error: "tenantId required" };
  const linkId = typeof record.linkId === "string" ? record.linkId : "";
  if (!validAgentFileLinkId(linkId)) return { error: "linkId required" };
  if (record.visibility === undefined) return { error: "visibility required" };
  const parsed = parseVisibility(record);
  if ("error" in parsed) return parsed;
  return { tenantId, linkId, ...parsed };
}

/** One line, trimmed, capped; null when nothing is left. */
function cleanTitle(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const line = value.replace(/[\x00-\x1f\x7f]+/g, " ").replace(/\s+/g, " ").trim();
  return line ? line.slice(0, 200) : null;
}

/** Validate a runtime's reserve request, or say what is wrong with it. */
export function parseAgentFileLinkReservation(body: unknown, now = Date.now()): AgentFileLinkReservation | { error: string } {
  const record = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const tenantId = typeof record.tenantId === "string" ? record.tenantId : "";
  if (!UUID_RE.test(tenantId)) return { error: "tenantId required" };
  const agentSlug = typeof record.agentSlug === "string" ? record.agentSlug : "";
  if (!AGENT_SLUG_RE.test(agentSlug)) return { error: "agentSlug required" };
  const path = normalizePublicationPath(record.path);
  if (!path) return { error: "path must be a normalized agent-root-relative path" };
  const isPage = HTML_PATH_RE.test(path);
  const fileType = isPage ? null : fileContentType(path);
  if (!isPage && !fileType) return { error: "only .html pages and Excel, CSV, Word, PowerPoint or PDF files can be linked" };
  const filename = path.split("/").pop()!;
  if (filename.length > 255) return { error: "filename too long" };
  const sizeBytes = record.sizeBytes;
  if (typeof sizeBytes !== "number" || !Number.isSafeInteger(sizeBytes) || sizeBytes < 1) {
    return { error: "sizeBytes required" };
  }
  if (sizeBytes > AGENT_FILE_LINK_MAX_BYTES) return { error: `a linked ${isPage ? "page" : "file"} must be 10 MB or smaller` };
  const platform = record.channelPlatform;
  const channelPlatform = typeof platform === "string" && PLATFORM_RE.test(platform) ? platform : null;
  const sharing = parseVisibility(record);
  if ("error" in sharing) return sharing;
  return {
    tenantId, agentSlug, path, filename, title: cleanTitle(record.title), sizeBytes, channelPlatform, ...sharing,
    contentType: fileType ?? AGENT_FILE_LINK_CONTENT_TYPE,
    expiresAt: isPage ? null : new Date(now + AGENT_FILE_LINK_FILE_TTL_DAYS * 24 * 60 * 60 * 1000).toISOString(),
  };
}
