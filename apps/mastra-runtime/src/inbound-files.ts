// Shared helpers for landing inbound channel media in the agent workspace.
//
// Every messaging channel (Lark, LINE, …) has the same two needs when a user
// sends a file: (1) images/PDFs become multimodal attachments so the model can
// SEE them, and (2) the ORIGINAL bytes must exist on disk so the agent can
// re-upload them somewhere (accounting evidence, drive, …) — seeing a receipt
// is not the same as having it. The per-channel hydrators (lark-attachments.ts,
// line-adapter.ts) own the download; this module owns naming + placement.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { loadEnv } from "./config.js";

// Mirror of @mastra/core channels DEFAULT_INLINE_MEDIA_TYPES: these become
// multimodal file parts in the agent prompt; everything else is disk-only —
// except audio, which takes a third path (voice-transcribe.ts turns it into
// text, since neither inlining nor a file on disk lets a model hear it).
export const INLINE_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "application/pdf",
]);

export const MIME_EXTENSIONS: Record<string, string> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/webp": ".webp",
  "application/pdf": ".pdf",
  "video/mp4": ".mp4",
  "audio/aac": ".aac",
  "audio/x-m4a": ".m4a",
  "audio/mp4": ".m4a",
  "audio/mpeg": ".mp3",
  // Lark/Feishu voice notes come back as Opus in an OGG container.
  "audio/ogg": ".ogg",
  "audio/opus": ".opus",
  "audio/webm": ".webm",
  "audio/wav": ".wav",
  "audio/x-wav": ".wav",
  "audio/amr": ".amr",
};

export function sanitizeFilename(name: string): string {
  const cleaned = name.replace(/[^\w.\- ]+/g, "_").trim();
  return cleaned || "file";
}

/**
 * Write an inbound resource into the agent workspace and return the
 * workspace-relative path (how the agent addresses files with its tools).
 * `channelDir` namespaces per platform (`lark-inbound`, `line-inbound`, …).
 */
export function saveInboundFile(
  agentSlug: string,
  channelDir: string,
  messageId: string,
  filename: string,
  bytes: Buffer,
): string {
  const env = loadEnv();
  const absDir = join(env.root, "agents", agentSlug, channelDir, messageId);
  mkdirSync(absDir, { recursive: true });
  writeFileSync(join(absDir, filename), bytes);
  return join(channelDir, messageId, filename);
}
