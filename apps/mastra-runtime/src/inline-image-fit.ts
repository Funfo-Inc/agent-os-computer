// Cap the copy of an inbound channel image that gets inlined into the prompt.
//
// This is the FALLBACK lane. Normally the model never gets bytes from a
// channel hydrator at all: the Drive copy of the file comes back from the
// control plane with a signed URL (`modelUrl`, channel-media.ts), the
// hydrator sets it as the attachment's `url`, and core passes that through as
// a URL file part — the shape web chat sends — so the provider fetches the
// original itself and the stored message holds a URL, not pixels. What
// follows applies when no such URL exists (Drive registration failed, no
// proxy secret, a local app URL a provider cannot reach).
//
// Channel hydration (lark-attachments.ts, line-adapter.ts) then hands the
// bytes of an inbound image to the channel pipeline, which inlines them into
// the agent's message as a base64 data URL. That copy is not just prompt
// payload: it is written to memory with the message when the turn is saved,
// and a stored row runs about twice the base64 length (the payload lands in
// the row twice). Past roughly 2MB the write is refused — and because that
// save is what persists the INBOUND message, the user's message disappears
// whole. It never reaches the transcript, and the next turn's history has no
// trace of it, so the agent answers as if nothing had been sent. Nothing is
// logged; the turn otherwise looks healthy.
//
// Measured on one workspace, 2026-08-26: a 425KB image and a 278KB image both
// persisted; three phone screenshots of 1.17-1.30MB did not, three times out
// of three. So the inlined copy is capped here, well under the point where
// anything was observed to fail.
//
// The ORIGINAL is never touched: it still goes to the agent workspace and to
// Drive at full resolution, and the note in the message text still names that
// path. Only the copy the model reads is re-encoded, and only when it has to
// be. When it cannot be — no ffmpeg, a PDF, an image that stays too big even
// at the smallest step — this returns null and the caller inlines nothing at
// all. Losing the picture from one turn is bad; losing the whole message,
// silently and permanently, is much worse.

import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Byte cap for the inlined copy. Base64 is 4/3 of this and the stored row is
 * about twice the base64, so 400KB lands around a 1.07MB row — just under the
 * largest row observed to persist, and far under the ~3MB rows that vanished.
 */
export const INLINE_IMAGE_MAX_BYTES = 400 * 1024;

/**
 * The same ceiling, applied to a whole message rather than one picture.
 *
 * A per-image cap does not bound a message: Slack accepts ten files in one
 * post and Lark five, and they all land in ONE row — ten capped images would
 * clear every individual check and still sink the save, which is the exact
 * failure this module exists to prevent. One attachment gets the full budget,
 * so a single picture behaves precisely as it did before; a batch shares this
 * number instead of multiplying it.
 */
export const INLINE_MESSAGE_MAX_BYTES = INLINE_IMAGE_MAX_BYTES;

/**
 * Below this a share buys nothing: the encoder's smallest step won't reach it
 * for any real photograph, so the attachment would be dropped anyway after
 * four wasted ffmpeg runs. Past this point the budget simply says no.
 */
const MIN_INLINE_SHARE_BYTES = 64 * 1024;

/**
 * How many inline bytes each attachment of one message may spend.
 *
 * Shares are equal rather than first-come: the first picture in a batch is
 * not the important one any more often than the last, and an equal split is
 * the only rule that doesn't depend on attachment order.
 */
export type InlineBudget = {
  /** Bytes the next attachment may use; 0 once the message budget is spent. */
  allowance(): number;
  /** Record what was actually inlined, so the rest of the batch sees it. */
  spend(bytes: number): void;
};

export function createInlineBudget(
  inlineableCount: number,
  total: number = INLINE_MESSAGE_MAX_BYTES,
): InlineBudget {
  const share = Math.max(
    MIN_INLINE_SHARE_BYTES,
    Math.floor(total / Math.max(1, inlineableCount)),
  );
  let remaining = total;
  return {
    allowance: () => (remaining < MIN_INLINE_SHARE_BYTES ? 0 : Math.min(share, remaining)),
    spend: (bytes: number) => {
      remaining -= bytes;
    },
  };
}

/**
 * Tried in order, first result that fits wins. The first step alone handles a
 * phone screenshot; the rest are there for photographs, which carry far more
 * entropy per pixel. 2000px on the long side is already at or above what the
 * vision models resize to internally, so step 1 costs no legibility at all.
 *
 * Spend QUALITY before pixels. Most of what arrives here is a photograph of a
 * document — a receipt, a form, a meter — and printed text survives JPEG
 * artefacts far better than it survives downsampling: the artefacts blur the
 * strokes of a glyph, downsampling removes them. An earlier ladder dropped a
 * step in resolution for every step in quality and reached small sizes mostly
 * by throwing pixels away.
 *
 * Measured on the 3240x5760 receipt photo that motivated this (2026-09-14,
 * one 3,050-yen line misread out of a tenant's deposit report):
 *
 *   2000px q4  215,745 B    2000px q12  104,254 B    1600px q16  60,665 B
 *   2000px q8  135,853 B    2000px q18   80,911 B    1280px q20  ~40,000 B
 *
 * so quality alone spans nearly the whole useful range at full resolution:
 * 1600px/q11 came out at 79,385 B — within 2% of 2000px/q18 — while giving up
 * 20% of the linear detail for nothing. That picture had been inlined at
 * 1280px/q6 (86,110 B); at 2000px/q18, FEWER bytes, the kanji labels in the
 * block it got wrong go from illegible smudges to readable.
 *
 * The resolution steps at the end are the floor, not the plan: they only
 * matter for an image so large or so noisy that even q18 at 2000px overshoots
 * the smallest share the budget will hand out (MIN_INLINE_SHARE_BYTES).
 */
const SHRINK_STEPS: readonly ShrinkStep[] = [
  { maxDimension: 2000, quality: 4 },
  { maxDimension: 2000, quality: 8 },
  { maxDimension: 2000, quality: 12 },
  { maxDimension: 2000, quality: 18 },
  { maxDimension: 1600, quality: 16 },
  { maxDimension: 1280, quality: 20 },
];

const FFMPEG_TIMEOUT_MS = 20_000;

export type ShrinkStep = {
  /** Longest side of the output, in pixels. Never upscales. */
  maxDimension: number;
  /** ffmpeg `-q:v`, 2 (best) to 31 (worst). */
  quality: number;
};

/** Re-encode `input` to at most `step.maxDimension` on its long side. */
export type InlineImageEncoder = (input: Buffer, step: ShrinkStep) => Promise<Buffer>;

export type FittedInlineImage = {
  bytes: Buffer;
  mimeType: string;
  /** True when these are re-encoded bytes rather than the original. */
  reduced: boolean;
};

/**
 * The bytes to inline for `mimeType`, or null to inline nothing.
 *
 * Returns the original untouched when it is already within budget — the
 * common case, and the one that must stay free.
 */
export async function fitInlineImage(
  bytes: Buffer,
  mimeType: string,
  options: { encode?: InlineImageEncoder; maxBytes?: number } = {},
): Promise<FittedInlineImage | null> {
  const maxBytes = options.maxBytes ?? INLINE_IMAGE_MAX_BYTES;
  if (bytes.byteLength <= maxBytes) {
    return { bytes, mimeType, reduced: false };
  }
  // Only a raster image can be re-encoded smaller while staying the same
  // document. An oversized PDF goes un-inlined rather than mangled.
  if (!mimeType.startsWith("image/")) return null;

  const encode = options.encode ?? ffmpegEncodeJpeg;
  for (const step of SHRINK_STEPS) {
    let output: Buffer;
    try {
      output = await encode(bytes, step);
    } catch (err) {
      // A failure here is the encoder itself (missing binary, unreadable
      // input), not this particular step being too generous — the next step
      // would fail identically, so stop asking.
      console.warn(
        `[inline-image-fit] could not re-encode a ${bytes.byteLength}-byte ${mimeType}:`,
        err instanceof Error ? err.message : err,
      );
      return null;
    }
    if (output.byteLength > 0 && output.byteLength <= maxBytes) {
      return { bytes: output, mimeType: "image/jpeg", reduced: true };
    }
  }
  console.warn(
    `[inline-image-fit] a ${bytes.byteLength}-byte ${mimeType} still exceeded ${maxBytes} bytes at the smallest size; inlining nothing`,
  );
  return null;
}

/**
 * The tail added to the note that names the saved file, so the agent knows
 * whether what it is looking at is the full-resolution picture.
 */
export function inlineImageNoteSuffix(
  fitted: FittedInlineImage | null,
  reason: "size" | "budget" = "size",
): string {
  if (!fitted) {
    return reason === "budget"
      ? " — not shown directly because this message carries several files; open the saved file to work with it"
      : " — too large to show you directly, so open the saved file to work with it";
  }
  return fitted.reduced
    ? " — shown to you at reduced resolution; the saved file is the full-resolution original"
    : "";
}

/**
 * ffmpeg is baked into the image (it is already there for the browser and
 * video tools), so this needs no install and survives an image re-pull.
 * `force_original_aspect_ratio=decrease` fits the picture inside the box
 * without distorting it, and `min(...)` keeps it from upscaling something
 * that was already small.
 */
async function ffmpegEncodeJpeg(input: Buffer, step: ShrinkStep): Promise<Buffer> {
  const dir = mkdtempSync(join(tmpdir(), "inline-image-"));
  try {
    const inputPath = join(dir, "input");
    const outputPath = join(dir, "output.jpg");
    writeFileSync(inputPath, input);
    await runFfmpeg([
      "-y",
      "-loglevel",
      "error",
      "-i",
      inputPath,
      "-vf",
      `scale='min(${step.maxDimension},iw)':'min(${step.maxDimension},ih)':force_original_aspect_ratio=decrease`,
      "-q:v",
      String(step.quality),
      outputPath,
    ]);
    return readFileSync(outputPath);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Run the image's ffmpeg to completion, with the same time limit for every caller. */
export function runFfmpeg(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn("ffmpeg", args, { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    child.stderr?.on("data", (chunk) => {
      if (stderr.length < 2000) stderr += String(chunk);
    });
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`ffmpeg timed out after ${FFMPEG_TIMEOUT_MS}ms`));
    }, FFMPEG_TIMEOUT_MS);
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) {
        resolve();
        return;
      }
      reject(
        new Error(
          `ffmpeg exited ${code}${stderr.trim() ? `: ${stderr.trim().slice(0, 300)}` : ""}`,
        ),
      );
    });
  });
}
