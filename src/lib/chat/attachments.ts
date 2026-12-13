import { serverEnv } from "@/env";
import { MAX_CHAT_ATTACHMENTS } from "@/lib/chat/attachment-limits";
import { resolveReadAccess } from "@/lib/drive/folder-access";
import { signAttachmentProxyUrl, withAttachmentVariant } from "@/lib/r2/attachment-proxy";
import { presignGet } from "@/lib/r2/client";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { DriveObjectRow } from "@/lib/supabase/types";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Pull `driveObjectId` strings out of the request body. The wire shape
 * mirrors what /api/chat/attachments returned to the client:
 *
 *   attachments: [{ driveObjectId: string, ... }, ...]
 *
 * We accept both the wrapped form and a bare `string[]` for forward
 * compatibility. Anything else is ignored — invalid attachment shapes
 * shouldn't block a user's text-only send.
 */
export function parseAttachmentIds(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const ids: string[] = [];
  for (const entry of input) {
    if (typeof entry === "string" && UUID_RE.test(entry)) {
      ids.push(entry);
      continue;
    }
    if (isRecord(entry)) {
      const id = entry.driveObjectId ?? entry.drive_object_id ?? entry.objectId;
      if (typeof id === "string" && UUID_RE.test(id)) {
        ids.push(id);
      }
    }
  }
  // De-dupe while preserving order; cap at MAX_CHAT_ATTACHMENTS to defend
  // against a runaway client. The composer already rejects over-limit batches,
  // so this is just a backstop.
  return Array.from(new Set(ids)).slice(0, MAX_CHAT_ATTACHMENTS);
}

export type VerifiedAttachment = {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number | null;
  /**
   * What a MODEL reads: the proxy's default variant, which serves an image
   * over a provider's hard limits as a downscaled rendition and everything
   * else as the original (`/api/attachments/[objectId]`). This is the URL
   * that goes into the message's image part — and so into the stored
   * history the provider re-downloads every turn.
   */
  downloadUrl: string;
  /**
   * The stored bytes, untouched (`variant=original`): what the runtime
   * stages into the agent workspace, where the user expects the file they
   * uploaded, not a rendition of it. Same as `downloadUrl` when the proxy
   * isn't configured and both are a direct R2 URL.
   */
  originalUrl: string;
};

export type UpstreamUserContent =
  | string
  | Array<
      | { type: "text"; text: string }
      | { type: "image"; image: string; mediaType?: string }
      | { type: "file"; data: string; mediaType: string; filename?: string }
    >;

// Direct R2 fallback TTL. Used only when the proxy isn't configured
// (`ATTACHMENT_PROXY_SECRET` unset, or `APP_URL` resolving to localhost
// — typical dev setup where the agent computer can't reach this app's
// public address). 7 days is the SigV4 query-auth maximum on R2/S3; it
// gives a usable session window when the proxy isn't in play.
//
// In production the proxy URL path is preferred: we hand OpenAI a
// stable `/api/attachments/<id>?sig=…` URL, and the redirect target
// gets re-presigned freshly on every replay. That keeps threads from
// wedging when the original signature ages out of Mastra's memory.
const ATTACHMENT_PRESIGN_TTL_SECONDS = 60 * 60 * 24 * 7;

/**
 * Resolve attachment ids → fully-validated metadata + a URL OpenAI's
 * server-side downloader can keep fetching even after this turn's
 * presigned signature would have expired.
 *
 * Anything that fails any check (wrong tenant, not a file, not ready,
 * trashed, missing r2_key, presign error) is dropped from the
 * returned list rather than throwing; the user message still goes
 * through with whatever survived.
 */
export async function loadAttachments(
  tenantId: string,
  userId: string,
  ids: string[],
  options?: { signAsOwner?: boolean; agentId?: string },
): Promise<VerifiedAttachment[]> {
  if (ids.length === 0) return [];
  const { data, error } = await supabaseAdmin()
    .from("drive_objects")
    .select("id, filename, mime_type, size_bytes, kind, status, r2_key, etag, trashed_at, owner_user_id, onboarding_id, onboarding_agent_slugs")
    .eq("tenant_id", tenantId)
    .in("id", ids);
  if (error || !data) return [];

  const byId = new Map<string, DriveObjectRow>(
    data.map((row) => [row.id as string, row as DriveObjectRow]),
  );
  const env = serverEnv();
  const proxyBaseUrl = resolveAttachmentProxyBaseUrl(env.appUrl);

  const out: VerifiedAttachment[] = [];
  let receivingAgent: { slug: string; owner_user_id: string | null; run_visibility: string } | null = null;
  if (data.some(row => row.onboarding_id) && options?.agentId) {
    let query = supabaseAdmin().from("agents").select("id, slug, owner_user_id, run_visibility, status").eq("tenant_id", tenantId);
    query = UUID_RE.test(options.agentId) ? query.eq("id", options.agentId) : query.eq("slug", options.agentId);
    const { data: found } = await query.maybeSingle();
    if (found?.status === "active" && found.owner_user_id === userId && found.run_visibility === "private") {
      const { count, error: grantError } = await supabaseAdmin().from("agent_members").select("user_id", { count: "exact", head: true })
        .eq("agent_id", found.id).neq("user_id", userId);
      if (!grantError && count === 0) receivingAgent = found;
    }
  }
  for (const id of ids) {
    const row = byId.get(id);
    if (!row) continue;
    if (row.kind !== "file") continue;
    if (row.status !== "ready") continue;
    if (row.trashed_at !== null) continue;
    if (!row.r2_key) continue;
    // Ids named by the person this turn come from the request, so they are
    // only theirs to attach when Drive would let them read the file (their
    // own, or shared with them). Without this any file id in the agent
    // computer was accepted, kept on the conversation, and on the next turn
    // signed as its owner and handed to the agent. The conversation's own
    // list (`signAsOwner`) holds only ids that passed here before.
    if (!options?.signAsOwner && row.owner_user_id !== userId) {
      const readable = await resolveReadAccess(supabaseAdmin(), { tenantId, userId, objectId: row.id }).catch(
        () => null,
      );
      if (!readable?.ok) continue;
    }
    if (row.onboarding_id && (row.owner_user_id !== userId || !receivingAgent ||
      receivingAgent.owner_user_id !== userId || receivingAgent.run_visibility !== "private" ||
      !row.onboarding_agent_slugs?.includes(receivingAgent.slug))) continue;

    if (proxyBaseUrl) {
      const signingUserId = options?.signAsOwner ? row.owner_user_id : userId;
      const signed = signingUserId
        ? signAttachmentProxyUrl({
            appUrl: proxyBaseUrl,
            claims: {
              objectId: row.id,
              userId: signingUserId,
              tenantId,
            },
          })
        : null;
      if (signed) {
        out.push({
          id: row.id,
          filename: row.filename,
          mimeType: row.mime_type ?? "application/octet-stream",
          sizeBytes: row.size_bytes,
          downloadUrl: signed.url,
          originalUrl: withAttachmentVariant(signed.url, "original"),
        });
        continue;
      }
      // fall through to the direct presigned URL when the secret
      // isn't configured — the dev-fallback path below.
    }

    try {
      const urls = await directAttachmentUrls({ ...row, r2_key: row.r2_key }, tenantId);
      out.push({
        id: row.id,
        filename: row.filename,
        mimeType: row.mime_type ?? "application/octet-stream",
        sizeBytes: row.size_bytes,
        ...urls,
      });
    } catch {
      // skip silently — see top-of-function comment
    }
  }
  return out;
}

type DirectUrlRow = Pick<DriveObjectRow, "id" | "filename" | "mime_type" | "etag" | "size_bytes"> & {
  r2_key: string;
};

/**
 * An attachment's two links when no proxy stands in front of storage: the
 * local edition (its file store is on the person's own computer) and a dev
 * loop on localhost.
 *
 * `originalUrl` is the stored file. `downloadUrl` is what a model reads, and
 * it keeps the promise the proxy keeps in the cloud: an image over a
 * provider's hard limits is read as its downscaled rendition
 * (`drive/model-rendition.ts`), everything else as the original. The proxy
 * decides that when the provider fetches; with no proxy it is decided here,
 * when the links are made. Until 2026-12-02 both links were the original, so
 * on a Mac a 48-megapixel photo went to the model as it was and the provider
 * refused it.
 *
 * Best-effort like the rendition itself: if it cannot be made or signed, the
 * model link is the original, which is what was sent before.
 */
export async function directAttachmentUrls(
  row: DirectUrlRow,
  tenantId: string,
  deps: {
    presign?: typeof presignGet;
    resolveModelSource?: typeof import("@/lib/drive/model-rendition").resolveModelSource;
  } = {},
): Promise<Pick<VerifiedAttachment, "downloadUrl" | "originalUrl">> {
  const presign = deps.presign ?? presignGet;
  const originalUrl = await presign(row.r2_key, {
    expiresIn: ATTACHMENT_PRESIGN_TTL_SECONDS,
    downloadFilename: row.filename,
  });
  if (!row.mime_type?.toLowerCase().startsWith("image/")) return { downloadUrl: originalUrl, originalUrl };
  try {
    // Loaded here, not at the top: the image library behind it is only needed
    // on this path, and every chat request loads this file.
    const rendition = await import("@/lib/drive/model-rendition");
    const source = await (deps.resolveModelSource ?? rendition.resolveModelSource)({
      id: row.id,
      tenant_id: tenantId,
      r2_key: row.r2_key,
      mime_type: row.mime_type,
      etag: row.etag,
      size_bytes: row.size_bytes,
    });
    if (!source.rendered) return { downloadUrl: originalUrl, originalUrl };
    const downloadUrl = await presign(source.key, {
      expiresIn: ATTACHMENT_PRESIGN_TTL_SECONDS,
      downloadFilename: rendition.modelRenditionFilename(row.filename, source.contentType),
    });
    return { downloadUrl, originalUrl };
  } catch (err) {
    console.warn("[attachments] no model rendition link, using the original", {
      objectId: row.id,
      message: err instanceof Error ? err.message : String(err),
    });
    return { downloadUrl: originalUrl, originalUrl };
  }
}

export function orderAttachmentsForRuntime(
  attachments: VerifiedAttachment[],
  currentAttachmentIds: Set<string>,
): VerifiedAttachment[] {
  const current: VerifiedAttachment[] = [];
  const older: VerifiedAttachment[] = [];
  for (const attachment of attachments) {
    if (currentAttachmentIds.has(attachment.id)) {
      current.push(attachment);
    } else {
      older.push(attachment);
    }
  }
  return [...current, ...older];
}

/**
 * Decide whether the proxy URL path is reachable from the upstream
 * LLM provider. OpenAI's server-side downloader runs in OpenAI's
 * infrastructure, so `localhost` / private IPs can't serve it — those
 * deploys (typical dev loops) fall back to direct R2 URLs with a long
 * TTL. Anything else is assumed to be a public hostname we can hit.
 */
export function resolveAttachmentProxyBaseUrl(appUrl: string | null): string | null {
  if (!appUrl) return null;
  let host: string;
  try {
    host = new URL(appUrl).hostname;
  } catch {
    return null;
  }
  if (host === "localhost" || host === "127.0.0.1" || host === "0.0.0.0") {
    return null;
  }
  // Heuristic for private/link-local ranges; anything that escapes
  // these checks is treated as public.
  if (host.startsWith("192.168.") || host.startsWith("10.") || host.startsWith("169.254.")) {
    return null;
  }
  return appUrl;
}

/**
 * Build the user turn we send to the runtime agent. We intentionally do
 * **not** persist PDFs (or other binaries) as `file` parts in chat history.
 * The runtime may supply small, current-turn PDFs directly to GPT at the
 * provider boundary, without changing memory. Other files and later turns
 * use workspace staging and the agent's own file/OCR tools.
 *
 * Mapping rules:
 *   - `image/*` → `image` part (vision-capable models only).
 *   - `application/pdf` and other non-image binaries → `text` reference
 *     with `drive_object_id` so the model reads it via its OCR / workspace tools.
 *   - text-like MIMEs are fetched and inlined up to `MAX_INLINE_TEXT_BYTES`.
 *
 * UI attachment chips after refresh are derived from the parts in this same
 * `upstreamContent` once Mastra writes the user row to memory:
 *   - `image` parts → chip from the image URL.
 *   - `text` parts matching `formatAttachmentToolReference` → chip from the
 *     embedded `drive_object_id`.
 * See `attachmentsFromParts` / `attachmentsFromGeneratedContent` in the
 * `/messages` hydration route.
 */
const MAX_INLINE_TEXT_BYTES = 512 * 1024; // 512 KiB

function formatAttachmentToolReference(att: VerifiedAttachment): string {
  const sizePart = att.sizeBytes ? `, ${att.sizeBytes} bytes` : "";
  // Tool-agnostic on purpose: the agent's own attachment manifest (rebuilt every
  // turn in the runtime) names the exact OCR/file tool it has — gpt_ocr,
  // zengin_ocr, or none — so naming a specific tool here would misdirect agents
  // that don't have it. Point at the manifest instead.
  const mime = att.mimeType.toLowerCase();
  // HEIC reaches this path precisely because no vision model would take it
  // inline, and no OCR tool accepts it either — so say the one thing that
  // actually unblocks the agent: convert, then OCR the converted file.
  const heicHint = isHeicMime(mime)
    ? " This file is HEIC, which vision models and OCR tools reject — convert it first (`sips -s format jpeg in.HEIC --out out.jpg`, or `magick`), then read the converted file by its workspace path."
    : "";
  // A recording can't be read as a file: point at the transcription tools
  // (the manifest repeats this with the staged path). A video is as often a
  // clip to post or edit as a meeting, so it isn't sent to transcription first.
  const recordingHint = mime.startsWith("audio/")
    ? " This is a recording: pass its workspace path from the attachment manifest to `transcribe_meeting` (a meeting, several speakers) or `transcribe_audio` (a short voice note), whichever you have."
    : mime.startsWith("video/")
      ? " This is a video: use it from its workspace path in the attachment manifest (post, upload or edit it with the tools you have). To know what is said in it, pass that path to `transcribe_meeting` (a meeting, several speakers) or `transcribe_audio` (a short clip), whichever you have."
      : null;
  const ocrHint =
    recordingHint ??
    (mime === "application/pdf" || mime.startsWith("image/")
      ? ` Read any supplied file content directly; otherwise use the workspace path / OCR tool named in your attachment manifest, using this drive_object_id (or exact filename).${heicHint}`
      : " Use workspace paths from the attachment manifest or appropriate tools — the bytes are not inlined here.");
  return (
    `Attached file: ${att.filename} (${att.mimeType}${sizePart})\n` +
    `drive_object_id: ${att.id}${ocrHint}`
  );
}

/**
 * HEIC/HEIF — Apple's photo format, what iPhones/Macs produce by default.
 * `startsWith` also catches the `-sequence` variants (Live Photos / bursts).
 */
function isHeicMime(mime: string): boolean {
  return mime.startsWith("image/heic") || mime.startsWith("image/heif");
}

/**
 * Whether a model can take a HEIC/HEIF image inline. Google Gemini's vision
 * API accepts `image/heic`/`image/heif`; OpenAI (incl. Codex) and Anthropic
 * reject them and fail the whole request. We default to "no" when the model is
 * unknown, so a stray HEIC degrades to a tool reference rather than erroring.
 */
function modelSupportsInlineHeic(model: string | null | undefined): boolean {
  return (
    typeof model === "string" && model.trim().toLowerCase().startsWith("gemini/")
  );
}

function isTextLikeMime(mime: string, filename: string): boolean {
  const lower = mime.toLowerCase();
  if (lower.startsWith("text/")) return true;
  if (lower === "application/json") return true;
  if (lower === "application/xml") return true;
  if (lower === "application/javascript") return true;
  if (lower === "application/x-yaml" || lower === "application/yaml") return true;
  if (lower === "application/x-ndjson") return true;
  const ext = filename.toLowerCase().split(".").pop() ?? "";
  return [
    "csv",
    "tsv",
    "txt",
    "md",
    "markdown",
    "json",
    "ndjson",
    "yaml",
    "yml",
    "xml",
    "log",
    "ini",
    "env",
    "toml",
    "html",
    "htm",
    "sql",
    "ts",
    "tsx",
    "js",
    "jsx",
  ].includes(ext);
}

async function fetchAttachmentAsText(
  att: VerifiedAttachment,
): Promise<{ text: string; truncated: boolean } | null> {
  try {
    const res = await fetch(att.downloadUrl);
    if (!res.ok) return null;
    const buf = await res.arrayBuffer();
    const truncated = buf.byteLength > MAX_INLINE_TEXT_BYTES;
    const clipped = truncated ? buf.slice(0, MAX_INLINE_TEXT_BYTES) : buf;
    // Most chat-uploaded text files are UTF-8 (the user's example was
    // even named `…_utf8.csv`). Use `fatal: false` so a stray non-UTF8
    // byte doesn't nuke the whole inline.
    const decoder = new TextDecoder("utf-8", { fatal: false });
    return { text: decoder.decode(clipped), truncated };
  } catch {
    return null;
  }
}

export async function composeUpstreamContent(
  text: string,
  attachments: VerifiedAttachment[],
  model?: string | null,
): Promise<UpstreamUserContent> {
  const trimmedText = text.trim();
  if (attachments.length === 0) return trimmedText;

  const parts: Exclude<UpstreamUserContent, string> = [];
  if (trimmedText.length > 0) {
    parts.push({ type: "text", text: trimmedText });
  }
  for (const att of attachments) {
    const mime = att.mimeType.toLowerCase();
    if (mime.startsWith("image/")) {
      // Most vision models (OpenAI, Codex, Anthropic) reject HEIC/HEIF and fail
      // the entire turn. Rather than send an image part the model can't read,
      // degrade to a tool reference telling the agent to convert the staged
      // file and OCR the result. Gemini-backed agents take HEIC inline.
      if (isHeicMime(mime) && !modelSupportsInlineHeic(model)) {
        parts.push({ type: "text", text: formatAttachmentToolReference(att) });
        continue;
      }
      parts.push({
        type: "image",
        image: att.downloadUrl,
        mediaType: att.mimeType,
      });
      continue;
    }
    if (mime === "application/pdf") {
      parts.push({ type: "text", text: formatAttachmentToolReference(att) });
      continue;
    }
    if (isTextLikeMime(mime, att.filename)) {
      const fetched = await fetchAttachmentAsText(att);
      if (fetched) {
        const header = `Attached file: ${att.filename} (${att.mimeType}${
          att.sizeBytes ? `, ${att.sizeBytes} bytes` : ""
        })`;
        const trailer = fetched.truncated
          ? `\n…[truncated to ${MAX_INLINE_TEXT_BYTES} bytes]`
          : "";
        parts.push({
          type: "text",
          text: `${header}\n\n\`\`\`\n${fetched.text}${trailer}\n\`\`\``,
        });
        continue;
      }
    }
    parts.push({ type: "text", text: formatAttachmentToolReference(att) });
  }
  return parts;
}
