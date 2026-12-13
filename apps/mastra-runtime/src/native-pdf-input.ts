import { execFile } from "node:child_process";
import { join } from "node:path";

import type {
  ProcessAPIErrorArgs,
  ProcessAPIErrorResult,
  ProcessLLMRequestArgs,
  ProcessLLMRequestResult,
  Processor,
} from "@mastra/core/processors";

import { readRawAttachmentRecords } from "./agent-request-context.js";
import { modelLane } from "./model-lanes.js";
import { readStagedAttachment } from "./staged-attachment-read.js";
import { resolveWorkspaceIdentity } from "./workspace-scope.js";

// Aggregate limits for one turn, not per file. Provider limits are higher;
// these keep automatic reading small. The normal token limiter uses at most
// half the catalog GPT models' context, leaving room for PDF page images.
export const NATIVE_PDF_MAX_BYTES = 10 * 1024 * 1024;
export const NATIVE_PDF_MAX_PAGES = 10;
export const NATIVE_PDF_MAX_TEXT_BYTES = 60_000;
const MAX_CANDIDATES = 10;

type Prompt = ProcessLLMRequestArgs["prompt"];
type PdfInput = { id: string; filename: string; bytes: Buffer };
type PdfState = { inputs: PdfInput[]; disabled?: boolean; sent?: boolean };
type PdfInspection = { pages: number; textBytes: number };

/** Only the catalog GPT lanes: custom/other-provider models keep file tools. */
export function supportsNativePdfInput(model: string): boolean {
  const lane = modelLane(model);
  return lane === "openai" || lane === "codex";
}

function supportsResolvedPdfInput(model: ProcessLLMRequestArgs["model"]): boolean {
  if (typeof model === "string") return supportsNativePdfInput(model);
  if (!model || typeof model !== "object") return false;
  const { provider, modelId } = model as { provider?: unknown; modelId?: unknown };
  return typeof provider === "string" && /^(openai|codex)(\.|$)/.test(provider) &&
    typeof modelId === "string" && supportsNativePdfInput(`openai/${modelId}`);
}

/** Poppler is baked into the image. No shell, bounded output and execution. */
function pdfCommand(command: string, args: string[], bytes: Buffer, maxBuffer: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(command, args, {
      encoding: "utf8", timeout: 5_000, maxBuffer,
      env: { ...process.env, LC_ALL: "C" },
    }, (error, stdout) => error ? reject(error) : resolve(stdout));
    // A rejected/invalid PDF can close stdin before all bytes are written.
    child.stdin?.on("error", () => {});
    child.stdin?.end(bytes);
  });
}

export async function inspectNativePdf(bytes: Buffer): Promise<PdfInspection> {
  const info = await pdfCommand("pdfinfo", ["-"], bytes, 64 * 1024);
  const pages = Number(/^Pages:\s+(\d+)\s*$/m.exec(info)?.[1]);
  if (!Number.isInteger(pages) || pages < 1 || pages > NATIVE_PDF_MAX_PAGES || /^Encrypted:\s+yes/m.test(info)) {
    throw new Error("PDF requires file tools");
  }
  // A compressed, text-heavy PDF can be tiny on disk but huge in context.
  // Empty text is valid: a scanned PDF is read through its page images.
  const text = await pdfCommand("pdftotext", ["-enc", "UTF-8", "-", "-"], bytes, NATIVE_PDF_MAX_TEXT_BYTES);
  return { pages, textBytes: Buffer.byteLength(text, "utf8") };
}

/**
 * Add PDF bytes only at the provider boundary. MessageList, saved memory,
 * attachment chips and old turns retain the stable Drive reference alone.
 * State is request-scoped: reuse the bytes across this turn's tool steps,
 * never across people/turns. No signed URL is passed to the model.
 *
 * Registered in errorProcessors: Mastra also invokes processLLMRequest there,
 * and a PDF-specific provider rejection can retry once using the file tools.
 */
export class NativePdfInput implements Processor<"native-pdf-input"> {
  readonly id = "native-pdf-input" as const;

  constructor(private readonly options: {
    root: string;
    slug: string;
    model: string;
    inspect?: (bytes: Buffer) => Promise<PdfInspection>;
  }) {}

  async processLLMRequest({ prompt, model, requestContext, state }: ProcessLLMRequestArgs): Promise<ProcessLLMRequestResult> {
    let pdf = state.nativePdf as PdfState | undefined;
    if (pdf) pdf.sent = false;
    // A subscription quota fallback may switch the actual chat model to
    // another provider. Recheck each call, not only the stored agent model.
    if (!supportsNativePdfInput(this.options.model) || !supportsResolvedPdfInput(model)) return;
    // Only web chat has this explicit current-turn manifest and thread id.
    // Channel adapters keep their existing attachment path in this release.
    if (!requestContext?.get("session_id") || requestContext.get("channel")) return;
    if (!pdf) {
      pdf = { inputs: await this.loadInputs(requestContext) };
      state.nativePdf = pdf;
    }
    if (!pdf.inputs.length) return;

    // Attach to the latest user message, ahead of any assistant tool calls /
    // tool results. Appending a new user message would disturb tool ordering.
    let index = prompt.length - 1;
    while (index >= 0 && prompt[index]?.role !== "user") index -= 1;
    const message = prompt[index];
    if (!message || message.role !== "user") return;
    const content = [...message.content];
    if (pdf.disabled) {
      content.push({ type: "text", text: "Direct PDF reading was unavailable for this turn. Read the original files using the staged paths and file/OCR tools in the attachment manifest." });
    } else {
      for (const input of pdf.inputs) {
        content.push(
          { type: "text", text: `Current-turn PDF content: ${input.filename} (drive_object_id: ${input.id}). Read its text and page images directly for this request. The original remains available through the attachment manifest for later questions.` },
          { type: "file", data: input.bytes, mediaType: "application/pdf", filename: input.filename },
        );
      }
      pdf.sent = true;
    }
    const next: Prompt = [...prompt];
    next[index] = { ...message, content };
    return { prompt: next };
  }

  processAPIError({ error, state }: ProcessAPIErrorArgs): ProcessAPIErrorResult | void {
    const pdf = state.nativePdf as PdfState | undefined;
    if (!pdf?.sent || pdf.disabled || !error || typeof error !== "object") return;
    const failure = error as { statusCode?: number; message?: string; responseBody?: string };
    if (![400, 413, 422].includes(failure.statusCode ?? 0)) return;
    const detail = `${failure.message ?? ""} ${failure.responseBody ?? ""}`;
    if (!/pdf|input_file|file_data|file.*(?:invalid|unsupported|limit)|context_length_exceeded/i.test(detail)) return;
    pdf.disabled = true;
    return { retry: true };
  }

  private async loadInputs(requestContext: ProcessLLMRequestArgs["requestContext"]): Promise<PdfInput[]> {
    const identity = resolveWorkspaceIdentity(requestContext);
    if (!identity?.threadId) return [];
    const agentRoot = join(this.options.root, "agents", this.options.slug);
    const attachments = readRawAttachmentRecords(requestContext?.get("attachments"))
      .filter((a) => a.current_turn && a.mime_type.toLowerCase() === "application/pdf")
      .slice(0, MAX_CANDIDATES);
    const inputs: PdfInput[] = [];
    const seen = new Set<string>();
    let totalBytes = 0;
    let totalPages = 0;
    let totalText = 0;
    for (const attachment of attachments) {
      if (!attachment.staged_path || seen.has(attachment.drive_object_id)) continue;
      seen.add(attachment.drive_object_id);
      try {
        // Only this manifest entry's staged bucket is read, also after symlink
        // resolution (staged-attachment-read.ts).
        const staged = await readStagedAttachment({
          agentRoot, identity, requestContext, attachment, maxBytes: NATIVE_PDF_MAX_BYTES - totalBytes,
        });
        if (!staged.ok) continue;
        const bytes = staged.bytes;
        if (!bytes.subarray(0, 1024).includes(Buffer.from("%PDF-"))) continue;
        const inspected = await (this.options.inspect ?? inspectNativePdf)(bytes);
        if (!Number.isInteger(inspected.pages) || inspected.pages < 1 ||
          !Number.isFinite(inspected.textBytes) || inspected.textBytes < 0 ||
          totalPages + inspected.pages > NATIVE_PDF_MAX_PAGES ||
          totalText + inspected.textBytes > NATIVE_PDF_MAX_TEXT_BYTES) continue;
        inputs.push({ id: attachment.drive_object_id, filename: attachment.filename, bytes });
        totalBytes += bytes.length;
        totalPages += inspected.pages;
        totalText += inspected.textBytes;
      } catch {
        // Missing parser, bad/oversized/encrypted file, or staging failure:
        // leave the existing manifest + OCR/file-tool path available.
      }
    }
    return inputs;
  }
}
