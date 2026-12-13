import { createTool } from "@mastra/core/tools";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join, posix } from "node:path";
import { z } from "zod";

import { loadEnv, sanitizeWorkspaceSegment } from "../config.js";
import { isRecord, resolveContainedWorkspacePath } from "./common.js";
import { resolveOcrLanes, runVisionText, type OcrLane } from "./ocr-lane.js";

/** Length of the inline `text` preview kept in the tool result. The full OCR
 *  body lives on disk at `ocr_path` so it does not bloat conversation memory. */
const OCR_TEXT_PREVIEW_CHARS = 500;

export const GPT_OCR_TOOL_ID = "gpt_ocr";

// The model is pinned in ocr-lane.ts and shared with zengin_ocr, so the two
// tools can never disagree about what a scan says. The point of this tool over
// a fast OCR model is faithful transcription: it is told to copy what is
// visibly on the page and mark anything unreadable [illegible] rather than
// invent plausible text. Which CREDENTIAL pays — the calling agent's ChatGPT
// subscription or the metered API key — is decided per call by the lane
// resolver from the caller's own model.

// MIME types OpenAI vision accepts as inline images, plus PDF (sent as a file
// part). HEIC/TIFF/BMP are NOT supported — convert to JPEG/PNG first
// (`sips -s format jpeg`, `magick`, or `pdftoppm -jpeg` for PDFs).
const SUPPORTED_IMAGE_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
]);
const PDF_MIME_TYPE = "application/pdf";

// Extension → MIME for `workspacePath` inputs, where there is no stored
// attachment MIME type to read. An unmapped extension falls through to the
// `mimeType` input, then to normalizeMimeType's rejection message.
const MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".pdf": PDF_MIME_TYPE,
};
const OPENAI_IMAGE_LIMIT_BYTES = 20 * 1024 * 1024;
const OPENAI_PDF_LIMIT_BYTES = 32 * 1024 * 1024;

// The faithful-transcription contract. Kept terse and absolute because the
// reason to reach for this tool is that a fast OCR model invents
// plausible-but-wrong text on noisy scans. "Transcribe, never guess" is the job.
const OCR_SYSTEM_PROMPT = [
  "You are a meticulous OCR engine. Transcribe the text in the file EXACTLY as it appears.",
  "Rules:",
  "- Output only the transcription — no commentary, no summary, no markdown fences.",
  "- Preserve reading order, line breaks, and table structure (use simple aligned columns or Markdown tables).",
  "- Transcribe every character, digit, identifier, and amount character-for-character. NEVER guess, infer, autocorrect, or 'tidy up' text you cannot actually read — a wrong character is worse than a gap.",
  "- If a character, word, or region is unreadable, write the token [illegible] in its place rather than guessing.",
  "- If the file contains no readable text at all, output exactly: [no text]",
  "- Do not translate. Keep the original language and script (including Japanese/CJK).",
].join("\n");

// Honesty contract for custom-prompt extractions: the extraction may
// restructure the content, but must never invent it.
const EXTRACTION_SYSTEM_PROMPT = [
  "You extract information from a document image or PDF, following the user's instructions.",
  "Rules:",
  "- Report only what is visibly present in the file. NEVER guess, infer, or fabricate values that are not readable on the page.",
  "- If a requested value is unreadable, write [illegible]; if it is absent from the file, say so explicitly.",
  "- Transcribe digits, identifiers, and amounts character-for-character.",
].join("\n");

/** Fixed default OCR user prompt. Lives at module scope so we never
 *  accidentally let a caller mutate the transcript cached at `ocr-gpt.md`. */
const DEFAULT_OCR_PROMPT = "Transcribe all text in this file.";

type ChatAttachment = {
  drive_object_id: string;
  filename: string;
  mime_type: string;
  size_bytes?: number | null;
  download_url: string;
  current_turn?: boolean;
};

export const gptOcrTool = createTool({
  id: GPT_OCR_TOOL_ID,
  description:
    "Faithfully transcribe an image or PDF with vision, on the calling agent's own model (an agent on codex/* or openai/* reads with that same model; agents on other providers read with GPT-5.6 Terra). Built for documents where OCR must honestly report what is on the page: the model transcribes character-for-character, marks anything unreadable [illegible], and never guesses or autocorrects. Reads TWO kinds of file: (1) a chat attachment — pick it from the per-turn attachment manifest in the Agent computer context (each entry shows index, filename, mime, size, drive_object_id) and pass `driveObjectId` or exact `filename` when several are in scope, `attachmentIndex` only when unambiguous; (2) any file already in the agent's own workspace — pass `workspacePath` (workspace-relative, e.g. the file you downloaded with a CLI or wrote yourself). Use `workspacePath` whenever the file is on disk rather than attached to the message; there is no need to ask the user to re-attach it. The canonical full-text OCR is written once per file (`attachments/<drive_object_id>/ocr-gpt.md` for attachments, `ocr-gpt-<name>.md` next to the file for workspace paths) and reused on later calls (`cached: true`, no model call). For counting, classification, or summarization, leave `prompt` empty and reason over `transcript_path` yourself by reading it from the agent computer filesystem. Use `prompt` only for structured extraction on top of the file (tables, per-row allocations, etc.); extraction output lands in a separate `extractions-gpt/<hash>.md` keyed by sha256 of the prompt, and never overwrites the transcript. Accepts PNG, JPEG, WebP, GIF, and PDF — convert HEIC/TIFF first (`sips -s format jpeg in.HEIC --out out.jpg`). Billing follows the calling agent: an agent on a `codex/*` model spends its ChatGPT subscription first and falls back to the OPENAI_API_KEY runtime secret; any other agent uses the key. The inline `text` field is a short preview only — read `ocr_path` from your agent computer filesystem when you need the complete body.",
  inputSchema: z
    .object({
      attachmentIndex: z
        .number()
        .int()
        .min(0)
        .optional()
        .describe("Zero-based index from the Agent computer context attachment manifest. Prefer driveObjectId when multiple attachments are listed."),
      driveObjectId: z
        .string()
        .uuid()
        .optional()
        .describe("Drive object id for a file listed in the Agent computer context attachment manifest. Preferred selector."),
      filename: z
        .string()
        .optional()
        .describe("Exact filename of a file listed in the Agent computer context attachment manifest. Use only when driveObjectId is unavailable."),
      workspacePath: z
        .string()
        .optional()
        .describe(
          "Workspace-relative path to a file on the agent's own disk, e.g. 'users/alice@example.com/workspace/<thread>/receipts/photo.jpg'. Use this for files the agent downloaded or wrote itself — they are NOT in the chat attachment manifest. Absolute paths and '../' escapes are rejected.",
        ),
      imageBase64: z
        .string()
        .optional()
        .describe("Base64-encoded image or PDF bytes. Do not include a data: URL prefix. Use only when bytes are explicitly available."),
      mimeType: z
        .string()
        .optional()
        .describe("MIME type for explicit imageBase64 input. Attached files use their stored MIME type automatically."),
      prompt: z
        .string()
        .optional()
        .describe(
          "OPTIONAL. Provide ONLY for structured extraction on top of the full-text OCR (e.g. 'list invoice totals per vendor as a Markdown table'). The full transcription always runs and is cached at ocr-gpt.md; your extraction output goes to a separate extractions-gpt/<hash>.md file keyed by sha256 of this prompt. For counting / classification / summarization tasks, leave this empty and read `transcript_path` afterward — do NOT ask the model to count or classify here.",
        ),
    })
    .refine((value) => Boolean(
      value.attachmentIndex !== undefined ||
      value.driveObjectId ||
      value.filename ||
      value.workspacePath ||
      value.imageBase64,
    ), {
      message: "Provide workspacePath, attachmentIndex, driveObjectId, filename, or imageBase64.",
    }),
  outputSchema: z.object({
    // Short preview only (~500 chars). The full body lives at `ocr_path`.
    text: z.string(),
    // Full character length of this call's result body. When a custom
    // `prompt` was supplied this is the extraction length, not the
    // transcript length — read the transcript via `transcript_path`.
    char_count: z.number().int().nonnegative(),
    // Workspace-relative path to the persisted body for *this* call.
    // - No `prompt`: points at the canonical transcript.
    // - Custom `prompt`: points at the per-prompt extraction file
    //   (`extractions-gpt/<hash>.md` beside the transcript).
    // Null in raw imageBase64 mode, which has no file to bucket under.
    ocr_path: z.string().nullable(),
    // Always the canonical full-text transcript path for this file, even
    // when this call ran a custom-prompt extraction. Null in raw
    // imageBase64 mode.
    transcript_path: z.string().nullable(),
    // True when the canonical transcript was reused from disk instead of
    // re-calling the model for the default OCR. Independent of whether a
    // custom-prompt extraction was run on this turn.
    cached: z.boolean(),
    // The OpenAI model id that produced this call's body — the primary lane's
    // when everything was served from cache.
    model: z.string(),
    // Echo the chat attachment so the agent (and the tool-card UI) can
    // verify which file was actually OCR'd. Null for the other two input
    // modes (`workspacePath`, raw `imageBase64`) — for a workspace file the
    // path itself is the identity, echoed as `workspace_path`.
    workspace_path: z.string().nullable(),
    attachment: z
      .object({
        drive_object_id: z.string(),
        filename: z.string(),
        mime_type: z.string(),
        size_bytes: z.number().nullable(),
        current_turn: z.boolean(),
      })
      .nullable(),
  }),
  execute: async (input, context) => {
    // Lane order follows the CALLING agent: a codex/* agent spends its own
    // ChatGPT subscription first and falls back to the metered key; everyone
    // else goes straight to the key. Throws only when neither is usable.
    const lanes = resolveOcrLanes(context, GPT_OCR_TOOL_ID);

    // Three input modes, one pipeline: a chat attachment (fetched from
    // Drive), a file on the agent's own disk, or raw bytes.
    const agentRoot = resolveAgentRoot(context, "gpt_ocr");
    const source = resolveSource(
      input,
      context?.requestContext?.get("attachments"),
      agentRoot,
    );
    const mimeType = normalizeMimeType(resolveMimeType(source, input.mimeType));
    const customPrompt = input.prompt?.trim() || null;
    const label = sourceLabel(source);

    const paths = resolveOutputPaths(source, agentRoot, context, customPrompt);

    // Raw mode (inline bytes, or path resolution failed): single model call
    // with whatever prompt the agent provided, no persistence.
    if (!paths) {
      const bytes = await loadFileBytes(input, source, mimeType);
      const call = customPrompt
        ? await runGptExtractionCall(lanes, customPrompt, bytes, mimeType, label)
        : await runGptOcrCall(lanes, DEFAULT_OCR_PROMPT, bytes, mimeType, label);
      const text = call.text;
      if (!text) throw new Error("GPT OCR returned no text.");
      return {
        text: buildPreview(text, OCR_TEXT_PREVIEW_CHARS),
        char_count: text.length,
        ocr_path: null,
        transcript_path: null,
        cached: false,
        model: call.modelId,
        workspace_path: source.kind === "workspace" ? source.relPath : null,
        attachment: source.kind === "attachment"
          ? serializeAttachment(source.attachment)
          : null,
      };
    }

    // 1. Canonical transcript: read cache if present, otherwise OCR with
    //    the fixed default prompt and persist it. We never let a custom
    //    prompt touch the transcript file so the audit trail is stable.
    let transcript = await tryReadFileUtf8(paths.abs.ocrMd);
    const transcriptCached = transcript !== null;
    // The model behind this call's body; stays the primary lane's when both
    // the transcript and the extraction came from disk.
    let usedModel = lanes[0]!.modelId;

    // 2. Custom-prompt extraction cache lookup. Same prompt twice =
    //    same file = no model call needed.
    let extraction: string | null = null;
    if (customPrompt && paths.abs.extractionFile) {
      extraction = await tryReadFileUtf8(paths.abs.extractionFile);
    }

    // 3. Fetch the file bytes only when either the transcript or the
    //    extraction still needs building. Both cached ⇒ no download at all.
    const needTranscriptCall = transcript === null;
    const needExtractionCall = customPrompt !== null && extraction === null;
    let bytes: Buffer | null = null;
    if (needTranscriptCall || needExtractionCall) {
      bytes = await loadFileBytes(input, source, mimeType);
    }

    if (needTranscriptCall && bytes) {
      const call = await runGptOcrCall(lanes, DEFAULT_OCR_PROMPT, bytes, mimeType, label);
      transcript = call.text;
      usedModel = call.modelId;
      if (!transcript) throw new Error("GPT OCR returned no text.");
      await writeFileSafe(paths.abs.ocrMd, transcript, label);
    }
    if (!transcript) throw new Error("GPT OCR returned no text.");

    if (needExtractionCall && bytes && customPrompt && paths.abs.extractionFile) {
      const call = await runGptExtractionCall(lanes, customPrompt, bytes, mimeType, label);
      extraction = call.text;
      usedModel = call.modelId;
      if (!extraction) {
        throw new Error("GPT OCR returned no text for the custom extraction prompt.");
      }
      await writeFileSafe(paths.abs.extractionFile, extraction, label);
    }

    const body = customPrompt && extraction !== null ? extraction : transcript;
    const bodyPath = customPrompt && paths.relPath.extractionFile
      ? paths.relPath.extractionFile
      : paths.relPath.ocrMd;

    return {
      text: buildPreview(body, OCR_TEXT_PREVIEW_CHARS),
      char_count: body.length,
      ocr_path: bodyPath,
      transcript_path: paths.relPath.ocrMd,
      cached: transcriptCached,
      model: usedModel,
      workspace_path: source.kind === "workspace" ? source.relPath : null,
      attachment: source.kind === "attachment"
        ? serializeAttachment(source.attachment)
        : null,
    };
  },
});

type VisionCallResult = { text: string; modelId: string };

/** One vision call under the faithful-transcription contract. */
async function runGptOcrCall(
  lanes: OcrLane[],
  prompt: string,
  bytes: Buffer,
  mimeType: string,
  filename: string | undefined,
): Promise<VisionCallResult> {
  return await runGptVisionCall(lanes, OCR_SYSTEM_PROMPT, prompt, bytes, mimeType, filename);
}

/** One vision call under the honest-extraction contract. */
async function runGptExtractionCall(
  lanes: OcrLane[],
  prompt: string,
  bytes: Buffer,
  mimeType: string,
  filename: string | undefined,
): Promise<VisionCallResult> {
  return await runGptVisionCall(lanes, EXTRACTION_SYSTEM_PROMPT, prompt, bytes, mimeType, filename);
}

async function runGptVisionCall(
  lanes: OcrLane[],
  system: string,
  prompt: string,
  bytes: Buffer,
  mimeType: string,
  filename: string | undefined,
): Promise<VisionCallResult> {
  const { text, modelId } = await runVisionText({
    lanes,
    system,
    prompt,
    bytes,
    mimeType,
    filename,
    toolId: GPT_OCR_TOOL_ID,
  });
  return { text, modelId };
}

type AttachmentPaths = {
  /** Workspace-relative paths (returned to the agent in the tool result). */
  relPath: {
    ocrMd: string;
    extractionFile: string | null;
  };
  /** Absolute filesystem paths (for disk IO). */
  abs: {
    ocrMd: string;
    extractionFile: string | null;
  };
};

/**
 * Resolve the workspace paths used to cache this call's OCR output.
 *
 * - Chat attachment: bucketed by drive_object_id under the thread's
 *   `attachments/` folder, so re-attaching the same file anywhere reuses the
 *   transcript.
 * - Workspace file: written NEXT TO the file (`ocr-gpt-<name>.md`), because
 *   the path is the file's identity and the agent looks for results where it
 *   put the input.
 *
 * Filenames carry a `-gpt` marker so this tool never reads another OCR
 * tool's cached transcript — another tool's transcript must not be served
 * as this tool's result.
 *
 * Returns `null` for raw inline bytes (nothing to key a cache on), or when
 * the runtime root cannot be resolved — the caller then falls back to
 * non-persisted single-call behaviour.
 *
 * `customPrompt` is hashed (sha256, 16-char prefix) to derive a stable
 * extraction filename so the same prompt is naturally idempotent.
 */
function resolveOutputPaths(
  source: OcrSource,
  agentRoot: string | null,
  context: { requestContext?: { get?: (key: string) => unknown }; agent?: { agentId?: string } } | undefined,
  customPrompt: string | null,
): AttachmentPaths | null {
  if (source.kind === "inline") return null;
  if (!agentRoot) return null;

  if (source.kind === "workspace") {
    return workspaceOutputPaths(source.relPath, agentRoot, customPrompt);
  }
  const attachment = source.attachment;

  const userIdentifier =
    (context?.requestContext?.get?.("user_email") as string | undefined) ??
    (context?.requestContext?.get?.("user_id") as string | undefined) ??
    null;
  const threadId =
    (context?.requestContext?.get?.("session_id") as string | undefined) ?? null;

  const userSegment = sanitizeWorkspaceSegment(userIdentifier, "anonymous");
  const threadSegment = sanitizeWorkspaceSegment(threadId, "");
  const idSegment = sanitizeWorkspaceSegment(attachment.drive_object_id, "unknown");
  const threadRelative = threadSegment
    ? `users/${userSegment}/workspace/${threadSegment}`
    : `users/${userSegment}/workspace`;
  const attachmentRelative = `${threadRelative}/attachments/${idSegment}`;
  const ocrMdRel = `${attachmentRelative}/ocr-gpt.md`;

  let extractionFileRel: string | null = null;
  if (customPrompt) {
    const hash = createHash("sha256").update(customPrompt).digest("hex").slice(0, 16);
    extractionFileRel = `${attachmentRelative}/extractions-gpt/${hash}.md`;
  }

  return {
    relPath: {
      ocrMd: ocrMdRel,
      extractionFile: extractionFileRel,
    },
    abs: {
      ocrMd: join(agentRoot, ocrMdRel),
      extractionFile: extractionFileRel ? join(agentRoot, extractionFileRel) : null,
    },
  };
}

/**
 * Cache layout for a `workspacePath` input: transcript beside the file as
 * `ocr-gpt-<stem>.md`, extractions in a sibling `extractions-gpt/` folder
 * keyed by `<stem>-<prompt hash>`. Keeping them next to the source file is
 * what makes the result discoverable — the agent already knows that
 * directory, and a `ls` after the call shows the transcript.
 */
function workspaceOutputPaths(
  relPath: string,
  agentRoot: string,
  customPrompt: string | null,
): AttachmentPaths {
  // POSIX joins: `relPath` is a workspace path the agent typed and gets
  // echoed back to it, so it must stay slash-separated regardless of host.
  const dirRel = posix.dirname(toPosixPath(relPath));
  const stem = basename(relPath, extname(relPath));
  const inDir = (name: string) => (dirRel === "." ? name : posix.join(dirRel, name));

  const ocrMdRel = inDir(`ocr-gpt-${stem}.md`);
  let extractionFileRel: string | null = null;
  if (customPrompt) {
    const hash = createHash("sha256").update(customPrompt).digest("hex").slice(0, 16);
    extractionFileRel = inDir(posix.join("extractions-gpt", `${stem}-${hash}.md`));
  }

  return {
    relPath: { ocrMd: ocrMdRel, extractionFile: extractionFileRel },
    abs: {
      ocrMd: join(agentRoot, ocrMdRel),
      extractionFile: extractionFileRel ? join(agentRoot, extractionFileRel) : null,
    },
  };
}

function toPosixPath(value: string): string {
  return value.split("\\").join("/");
}

/**
 * The calling agent's workspace root (`<root>/agents/<slug>`) — the same base
 * the filesystem and execute_command tools use, so a path the agent wrote
 * resolves unchanged here. Null (never throws) when the slug or runtime env
 * is unavailable: for attachments that just means "skip caching", and
 * `resolveSource` turns it into a clear error for workspace paths, which
 * genuinely cannot proceed without it.
 */
function resolveAgentRoot(
  context: { agent?: { agentId?: string } } | undefined,
  toolId: string,
): string | null {
  const agentSlug =
    typeof context?.agent?.agentId === "string" && context.agent.agentId.length > 0
      ? context.agent.agentId
      : null;
  if (!agentSlug) {
    console.warn(`[${toolId}] no agent slug in context; workspace paths unavailable`);
    return null;
  }
  try {
    return join(loadEnv().root, "agents", agentSlug);
  } catch (error) {
    console.warn(`[${toolId}] loadEnv failed: ${(error as Error).message}`);
    return null;
  }
}

/** Read a UTF-8 file or return null on ENOENT. Any other error is logged
 *  but also returns null so we degrade to "treat as missing" and re-OCR. */
async function tryReadFileUtf8(absPath: string): Promise<string | null> {
  try {
    return await readFile(absPath, "utf8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return null;
    console.warn(
      `[gpt_ocr] read_failed path=${absPath} reason=${(error as Error).message}`,
    );
    return null;
  }
}

/** Best-effort write. Logs and swallows errors so a persistence failure
 *  doesn't fail the tool call — the agent still gets the OCR text in the
 *  inline `text` field. */
async function writeFileSafe(
  absPath: string,
  text: string,
  label: string | undefined,
): Promise<void> {
  try {
    await mkdir(dirname(absPath), { recursive: true });
    await writeFile(absPath, text, "utf8");
  } catch (error) {
    console.warn(
      `[gpt_ocr] persist_failed source=${label ?? "unknown"} path=${absPath} reason=${(error as Error).message}`,
    );
  }
}

/** Read/fetch/decode the file bytes for a model call. Reused across the
 *  default (transcript) and custom (extraction) calls within a single
 *  `execute`, so the bytes are only loaded once. */
async function loadFileBytes(
  input: { imageBase64?: string },
  source: OcrSource,
  mimeType: string,
): Promise<Buffer> {
  const bytes = source.kind === "inline"
    ? Buffer.from(normalizeBase64(input.imageBase64 ?? ""), "base64")
    : source.kind === "workspace"
      ? await readWorkspaceFile(source)
      : await fetchBytes(source.attachment.download_url);
  validateInlineSize(bytes, mimeType);
  return bytes;
}

async function readWorkspaceFile(
  source: Extract<OcrSource, { kind: "workspace" }>,
): Promise<Buffer> {
  try {
    return await readFile(source.absPath);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") {
      throw new Error(
        `No file at workspace path "${source.relPath}". List the directory first — the path is relative to the agent's workspace root, the same base your filesystem and shell tools use.`,
      );
    }
    if (code === "EISDIR") {
      throw new Error(
        `"${source.relPath}" is a directory, not a file. Pass the path of a single image or PDF.`,
      );
    }
    throw new Error(`Unable to read "${source.relPath}": ${(error as Error).message}`);
  }
}

/** MIME types are validated up front so an unsupported attachment fails with
 *  a "convert it first" message instead of an opaque provider error. */
function normalizeMimeType(mimeType: string): string {
  const normalized = mimeType.trim().toLowerCase();
  if (SUPPORTED_IMAGE_MIME_TYPES.has(normalized) || normalized === PDF_MIME_TYPE) {
    return normalized;
  }
  throw new Error(
    `gpt_ocr does not support ${mimeType}. Supported inputs: PNG, JPEG, WebP, GIF, PDF. Convert the file first — HEIC → JPEG with \`sips -s format jpeg in.HEIC --out out.jpg\`, PDF pages → JPEG with \`pdftoppm -jpeg -r 300 in.pdf page\` — then OCR the converted file by workspacePath.`,
  );
}

function serializeAttachment(attachment: ChatAttachment) {
  return {
    drive_object_id: attachment.drive_object_id,
    filename: attachment.filename,
    mime_type: attachment.mime_type,
    size_bytes: attachment.size_bytes ?? null,
    current_turn: attachment.current_turn === true,
  };
}

/** Where this call's bytes come from. */
type OcrSource =
  | { kind: "attachment"; attachment: ChatAttachment }
  | { kind: "workspace"; relPath: string; absPath: string }
  | { kind: "inline" };

/**
 * Pick the input mode. `workspacePath` and `imageBase64` name their bytes
 * directly and never touch the chat attachment manifest — which is the whole
 * point: a file the agent downloaded onto its own disk is not, and will never
 * be, in that manifest.
 */
function resolveSource(
  input: {
    attachmentIndex?: number;
    driveObjectId?: string;
    filename?: string;
    workspacePath?: string;
    imageBase64?: string;
  },
  rawAttachments: unknown,
  agentRoot: string | null,
): OcrSource {
  if (input.workspacePath) {
    if (!agentRoot) {
      throw new Error(
        "gpt_ocr could not resolve the calling agent's workspace, so workspacePath cannot be read. Retry with a chat attachment, or report this — the runtime did not provide an agent id.",
      );
    }
    const relPath = input.workspacePath.trim();
    return {
      kind: "workspace",
      relPath,
      absPath: resolveContainedWorkspacePath(agentRoot, relPath),
    };
  }
  if (input.imageBase64) return { kind: "inline" };
  return { kind: "attachment", attachment: resolveChatAttachment(input, rawAttachments) };
}

function resolveMimeType(source: OcrSource, explicit: string | undefined): string {
  if (source.kind === "attachment") return source.attachment.mime_type;
  if (source.kind === "workspace") {
    const byExt = MIME_BY_EXT[extname(source.relPath).toLowerCase()];
    if (byExt) return byExt;
    if (explicit) return explicit;
    throw new Error(
      `Cannot tell the file type of "${source.relPath}" from its extension. Pass mimeType explicitly, or rename/convert the file to .jpg, .png, .webp, .gif, or .pdf.`,
    );
  }
  return explicit || "image/png";
}

/** Human-readable name of the input, used for model prompts and log lines. */
function sourceLabel(source: OcrSource): string | undefined {
  if (source.kind === "attachment") return source.attachment.filename;
  if (source.kind === "workspace") return basename(source.relPath);
  return undefined;
}

function resolveChatAttachment(input: {
  attachmentIndex?: number;
  driveObjectId?: string;
  filename?: string;
}, rawAttachments: unknown): ChatAttachment {
  const attachments = parseChatAttachments(rawAttachments);
  if (attachments.length === 0) {
    throw new Error(
      "No chat attachments are available for OCR. If the file is already in the agent's workspace (downloaded or written by a tool), call gpt_ocr again with workspacePath — no attachment needed. Otherwise attach an image or PDF and select it with driveObjectId, filename, or attachmentIndex from the Agent computer context attachment manifest.",
    );
  }

  if (input.attachmentIndex !== undefined) {
    const attachment = attachments[input.attachmentIndex];
    if (!attachment) {
      throw new Error(`No chat attachment exists at index ${input.attachmentIndex}.`);
    }
    return attachment;
  }

  if (input.driveObjectId) {
    const attachment = attachments.find((item) => item.drive_object_id === input.driveObjectId);
    if (!attachment) {
      throw new Error(`No attachment in requestContext.attachments matches driveObjectId ${input.driveObjectId}.`);
    }
    return attachment;
  }

  if (input.filename) {
    const lowerFilename = input.filename.toLowerCase();
    const attachment = attachments.find((item) => item.filename.toLowerCase() === lowerFilename);
    if (!attachment) {
      throw new Error(`No attachment in requestContext.attachments matches filename ${input.filename}.`);
    }
    return attachment;
  }

  if (attachments.length === 1) return attachments[0]!;

  throw new Error(
    `Multiple chat attachments are available (${attachments.map((item, index) => `${index}: ${item.filename}${item.current_turn ? " [current_turn]" : ""}`).join(", ")}). Call gpt_ocr with driveObjectId, filename, or an unambiguous attachmentIndex from the Agent computer context attachment manifest.`,
  );
}

function parseChatAttachments(rawAttachments: unknown): ChatAttachment[] {
  if (!Array.isArray(rawAttachments)) return [];
  return rawAttachments.flatMap((item) => {
    if (!isRecord(item)) return [];
    const driveObjectId = item.drive_object_id;
    const filename = item.filename;
    const mimeType = item.mime_type;
    const downloadUrl = item.download_url;
    if (
      typeof driveObjectId !== "string" ||
      typeof filename !== "string" ||
      typeof mimeType !== "string" ||
      typeof downloadUrl !== "string"
    ) {
      return [];
    }
    const sizeBytes = item.size_bytes;
    const currentTurn = item.current_turn;
    return [{
      drive_object_id: driveObjectId,
      filename,
      mime_type: mimeType,
      size_bytes: typeof sizeBytes === "number" ? sizeBytes : null,
      download_url: downloadUrl,
      current_turn: currentTurn === true,
    }];
  });
}

function describeOpenAiSdkError(error: unknown, fallback: string): string {
  if (!(error instanceof Error)) return fallback;
  const sdkError = error as Error & { statusCode?: unknown; status?: unknown };
  const status = typeof sdkError.statusCode === "number"
    ? sdkError.statusCode
    : typeof sdkError.status === "number"
      ? sdkError.status
      : undefined;
  if (status === 429) {
    return `GPT OCR quota exhausted — ${error.message}`;
  }
  if (status === 401 || status === 403) {
    return `GPT OCR authentication failed — check the OPENAI_API_KEY runtime secret. ${error.message}`;
  }
  return error.message || fallback;
}

async function fetchBytes(url: string): Promise<Buffer> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Unable to fetch OCR input from URL: HTTP ${response.status}`);
  }
  const arrayBuffer = await response.arrayBuffer();
  return Buffer.from(arrayBuffer);
}

function normalizeBase64(value: string): string {
  return value.replace(/^data:[^;]+;base64,/, "");
}

function validateInlineSize(bytes: Buffer, mimeType: string): void {
  const limit =
    mimeType === PDF_MIME_TYPE ? OPENAI_PDF_LIMIT_BYTES : OPENAI_IMAGE_LIMIT_BYTES;
  if (bytes.byteLength > limit) {
    throw new Error(
      `Input is larger than the ${Math.floor(limit / 1024 / 1024)} MB payload limit for ${mimeType}. For a large PDF, split it into page images first (\`pdftoppm -jpeg -r 300 input.pdf page\`) and OCR the pages.`,
    );
  }
}

/**
 * Build a short preview to keep in conversation history. We cut at
 * `maxChars` and append a marker when truncated so the agent doesn't
 * silently think it has the full text.
 */
function buildPreview(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars)}\n… [truncated — read ocr_path for the full text]`;
}
