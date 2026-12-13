import { mkdir, stat } from "node:fs/promises";
import { createWriteStream } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

import { sanitizeWorkspaceSegment, type RuntimeEnv } from "./config.js";

/**
 * Skip staging for any file larger than this. Kept in lockstep with the
 * control plane's chat upload cap (`MAX_CHAT_ATTACHMENT_BYTES` in
 * `src/lib/chat/attachment-limits.ts`) so every file a user is allowed to
 * upload can also be staged into the workspace and read by the agent.
 */
const MAX_STAGE_BYTES = 150 * 1024 * 1024;

/** Raw attachment shape as it arrives in `requestContext.attachments`. */
export type RawAttachmentRecord = {
  drive_object_id: string;
  filename: string;
  mime_type: string;
  size_bytes?: number | null;
  /** The original bytes — this is what gets staged into the workspace. */
  download_url: string;
  /**
   * What a model should read instead (an image over a provider's limits is
   * served downscaled here). Optional: older manifests don't carry it.
   */
  model_url?: string;
  current_turn?: boolean;
  staged_path?: string;
  staged_skipped_reason?: StagedSkippedReason;
};

export type StagedSkippedReason =
  | "too_large"
  | "fetch_failed"
  | "missing_download_url";

export type StagedAttachment = RawAttachmentRecord & {
  /** Workspace-relative path (e.g. `users/foo/workspace/<thread>/attachments/<id>/file.xlsx`). */
  staged_path?: string;
  staged_skipped_reason?: StagedSkippedReason;
};

export type StageAttachmentsInput = {
  env: RuntimeEnv;
  slug: string;
  /**
   * Identifier to bucket per-user files. Prefer email; fall back to user_id.
   * Sanitized via `sanitizeWorkspaceSegment` to match the rest of the runtime.
   */
  userIdentifier: string | null | undefined;
  threadId: string | null | undefined;
  attachments: RawAttachmentRecord[];
};

/**
 * Stage chat attachments into the per-thread workspace folder so the agent's
 * sandbox can read them from disk without curling authenticated Drive URLs.
 *
 * Layout:
 *   users/<user>/workspace/<threadId>/
 *   ├── attachments/<driveObjectId>/<filename>   raw bytes
 *   └── outputs/                               agent deliverables
 *
 * Idempotent: skips re-download when the staged file already exists.
 */
export async function stageThreadAttachments(
  input: StageAttachmentsInput,
): Promise<StagedAttachment[]> {
  const { env, slug, userIdentifier, threadId, attachments } = input;
  if (!attachments || attachments.length === 0) return [];

  const userSegment = sanitizeWorkspaceSegment(userIdentifier, "anonymous");
  const threadSegment = sanitizeWorkspaceSegment(threadId, "");
  const threadRelative = threadSegment
    ? `users/${userSegment}/workspace/${threadSegment}`
    : `users/${userSegment}/workspace`;
  const agentRoot = `${env.root}/agents/${slug}`;
  const threadAbsolute = join(agentRoot, threadRelative);

  await Promise.all([
    mkdir(join(threadAbsolute, "attachments"), { recursive: true }),
    mkdir(join(threadAbsolute, "outputs"), { recursive: true }),
  ]);

  const out: StagedAttachment[] = [];
  for (const att of attachments) {
    out.push(await stageOne(att, threadAbsolute, threadRelative));
  }
  return out;
}

async function stageOne(
  att: RawAttachmentRecord,
  threadAbsolute: string,
  threadRelative: string,
): Promise<StagedAttachment> {
  const idSegment = sanitizeWorkspaceSegment(att.drive_object_id, "unknown");
  const fileSegment = safeFilename(att.filename);
  const relRaw = `${threadRelative}/attachments/${idSegment}/${fileSegment}`;
  const absDir = join(threadAbsolute, "attachments", idSegment);
  const absRaw = join(absDir, fileSegment);

  await mkdir(absDir, { recursive: true });

  const augmented: StagedAttachment = { ...att };

  const rawStat = await statOrNull(absRaw);
  if (rawStat && rawStat.size > 0) {
    augmented.staged_path = relRaw;
    return augmented;
  }
  if (att.size_bytes != null && att.size_bytes > MAX_STAGE_BYTES) {
    augmented.staged_skipped_reason = "too_large";
    return augmented;
  }
  if (!att.download_url) {
    augmented.staged_skipped_reason = "missing_download_url";
    return augmented;
  }
  try {
    await downloadToFile(att.download_url, absRaw);
    augmented.staged_path = relRaw;
  } catch (error) {
    augmented.staged_skipped_reason = "fetch_failed";
    console.warn(
      `[attachment-staging] fetch_failed drive_object_id=${att.drive_object_id} filename=${att.filename} reason=${(error as Error).message}`,
    );
  }

  return augmented;
}

async function statOrNull(path: string): Promise<{ size: number; mtimeMs: number } | null> {
  try {
    const s = await stat(path);
    return { size: s.size, mtimeMs: s.mtimeMs };
  } catch {
    return null;
  }
}

async function downloadToFile(url: string, destPath: string): Promise<void> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} ${response.statusText}`);
  }
  if (!response.body) {
    throw new Error("response body missing");
  }
  const lengthHeader = response.headers.get("content-length");
  if (lengthHeader) {
    const length = Number(lengthHeader);
    if (Number.isFinite(length) && length > MAX_STAGE_BYTES) {
      throw new Error(`content-length ${length} exceeds ${MAX_STAGE_BYTES} cap`);
    }
  }
  const nodeStream = Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]);
  await pipeline(nodeStream, createWriteStream(destPath));
}

function safeFilename(name: string): string {
  const cleaned = name
    .replace(/[\\/]+/g, "_")
    .replace(/[\u0000-\u001f]/g, "")
    .trim();
  return cleaned.length > 0 ? cleaned.slice(0, 200) : "file";
}
