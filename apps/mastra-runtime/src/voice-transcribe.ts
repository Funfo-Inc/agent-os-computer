// Speech-to-text for audio files on the agent's workspace volume.
//
// Every messaging channel lets people send a voice note, and until now those
// arrived as a dead end: the bytes landed on the volume (inbound-files.ts) and
// the agent was told to "read it from there" — pointing at an opaque blob it
// cannot read. This module holds the transcription call the `transcribe_audio`
// TOOL (tools/transcribe-audio.ts) wraps: transcription is on-demand, decided
// by the agent, never automatic. The channel adapters only SAVE inbound voice
// notes and splice a note naming the saved path and the tool (describeAudio) —
// which keeps per-message cost at zero until an agent chooses to listen, and
// makes tool attachment the per-agent switch for the capability.
//
// WHY THERE IS NO SUBSCRIPTION LANE HERE (unlike ocr-lane.ts, which runs the
// same call on either the caller's ChatGPT subscription or the metered API
// key). Transcription cannot use the subscription, for two structural reasons
// that hold regardless of what the backend does at runtime:
//
//   1. Wrong route. The subscription lane is `createOpenAI({ baseURL:
//      "https://chatgpt.com/backend-api/codex" }).responses(...)` — it only
//      ever speaks the Responses API. Transcription is a different endpoint
//      (`POST /audio/transcriptions`, a multipart form). Nothing under the
//      codex backend serves it, so there is no lane to fall back to.
//   2. The Responses wire format has no audio part. `@ai-sdk/openai`'s
//      Responses converter maps `image/*` → `input_image` and
//      `application/pdf` → `input_file`, and throws
//      `UnsupportedFunctionalityError` on any other media type. (Its CHAT
//      COMPLETIONS converter does emit `input_audio` — but only for wav/mp3,
//      and the subscription lane can't reach that converter.)
//
// So transcription is single-lane: it needs OPENAI_API_KEY. The tool surfaces
// a missing key as an actionable error on the call — never as a failed
// inbound message.

import { openai } from "@ai-sdk/openai";
import { experimental_transcribe as transcribe } from "ai";

/**
 * Pinned, for the same reason OCR_MODEL is pinned: a transcript must not change
 * quality depending on which agent happened to receive the message.
 *
 * `gpt-transcribe` (released 2026-07-28) supersedes `gpt-4o-transcribe` on both
 * axes that matter to us — better WER and 25% cheaper ($0.0045/min vs $0.006) —
 * so there is no trade-off to weigh. It is the batch model; `gpt-live-transcribe`
 * is the streaming one, priced per minute of open session, which suits telephony
 * rather than voice notes.
 */
export const TRANSCRIBE_MODEL = "gpt-transcribe" as const;

/**
 * DO NOT add `providerOptions` to the transcribe() call below without re-checking
 * `@ai-sdk/openai`. Its transcription `getArgs` only attaches request options when
 * providerOptions is present, and it then picks `response_format` from a
 * HARDCODED model list — `["gpt-4o-transcribe", "gpt-4o-mini-transcribe"]` get
 * `json`, everything else gets `verbose_json` (`dist/index.mjs:6896-6901`).
 * `gpt-transcribe` is not on that list, so passing even `{ openai: { language:
 * "ja" } }` makes the SDK send `verbose_json` — which this model family does not
 * support — plus an unrequested `temperature` and `timestamp_granularities`.
 * Verified by capturing the outgoing FormData: a bare call sends only `model` and
 * `file`, which is why the call below is bare and correct.
 *
 * The same allow-list silently DROPS the features that make `gpt-transcribe`
 * interesting for us — `keywords` (literal terms: product names, acronyms) and
 * multiple language hints for code-switching audio, which is exactly our
 * JA/ZH/EN mix. Those become reachable when the SDK widens the allow-list; until
 * then there is nothing to pass.
 */

/**
 * Voice notes are short by nature; this bound is about cost and latency, not
 * capability. A message over it is saved to disk and described, not transcribed.
 */
export const MAX_TRANSCRIBE_BYTES = 25 * 1024 * 1024;

/** Does this MIME type name something we should try to transcribe? */
export function isAudioMimeType(mimeType: string | undefined | null): boolean {
  if (!mimeType) return false;
  const base = mimeType.split(";")[0]!.trim().toLowerCase();
  // Voice notes routinely arrive as video/* containers (LINE and Lark both
  // wrap short recordings in mp4), so accept those too — the transcription
  // endpoint demuxes them.
  return base.startsWith("audio/") || base === "video/mp4" || base === "video/quicktime";
}

export function hasTranscriptionCredential(
  envSource: NodeJS.ProcessEnv = process.env,
): boolean {
  return Boolean(envSource.OPENAI_API_KEY?.trim());
}

type TranscriptionModel = ReturnType<typeof openai.transcription>;

/**
 * The media type to label an upload with where the SDK's own guess is wrong,
 * or null to leave the guess alone.
 *
 * `transcribe()` picks the type from the file's first bytes, and its table
 * looks for MP4's `ftyp` at byte 0. Every real MP4-family file (m4a, mp4, mov)
 * has a 4-byte box size first and `ftyp` at byte 4, so none of them matched:
 * the SDK fell back to "audio/wav", the provider named the upload `audio.wav`,
 * and `gpt-transcribe` refuses a file whose name and contents disagree with
 * "This model does not support the format you provided". The same bytes named
 * `audio.m4a` transcribe, a video's sound track included (checked against the
 * live endpoint 2026-11-19, as were flac, mp3, ogg/opus, wav and webm, which
 * the SDK labels correctly).
 *
 * The provider turns "audio/mp4" into the file name `audio.m4a`. A `.mov` must
 * go under that name too: `audio.mov` is refused as an unsupported format.
 */
export function uploadMediaType(bytes: Uint8Array): string | null {
  const ftyp =
    bytes.length >= 8 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70;
  return ftyp ? "audio/mp4" : null;
}

/** `model`, with every upload labelled `mediaType`. The rest of the call is the model's own. */
function withUploadMediaType(model: TranscriptionModel, mediaType: string): TranscriptionModel {
  return {
    specificationVersion: model.specificationVersion,
    provider: model.provider,
    modelId: model.modelId,
    doGenerate: (options) => model.doGenerate({ ...options, mediaType }),
  };
}

/**
 * The endpoint's refusals of the file itself ("This model does not support
 * the format you provided", "Unsupported file format aac", "Audio file might
 * be corrupted or unsupported"), as opposed to the key, the quota or the
 * network. A raw `.aac` is one: no file name makes the endpoint take it.
 */
function isFormatRefusal(error: unknown): boolean {
  const cause = (error as { lastError?: unknown } | null)?.lastError ?? error;
  const status = (cause as { statusCode?: unknown } | null)?.statusCode;
  return status === 400 && cause instanceof Error && /format|corrupted|unsupported/i.test(cause.message);
}

/**
 * Why a given clip did not produce a transcript. The tool turns this into an
 * actionable error message, so the agent can say something truthful about
 * what went wrong instead of silently ignoring it.
 */
export type TranscribeSkipReason = "no-credential" | "too-large" | "unsupported-format" | "failed" | "empty";

export type TranscribeResult =
  | { ok: true; text: string }
  | { ok: false; reason: TranscribeSkipReason };

/**
 * Transcribe one clip. Never throws — failures come back as typed reasons so
 * the caller decides how loudly to fail (the tool throws; nothing else should).
 */
export async function transcribeAudio(input: {
  bytes: Buffer;
  mimeType: string;
  /** For log correlation only. */
  label?: string;
}): Promise<TranscribeResult> {
  if (!hasTranscriptionCredential()) return { ok: false, reason: "no-credential" };
  if (input.bytes.byteLength > MAX_TRANSCRIBE_BYTES) {
    return { ok: false, reason: "too-large" };
  }
  try {
    const model = openai.transcription(TRANSCRIBE_MODEL);
    const mediaType = uploadMediaType(input.bytes);
    const result = await transcribe({
      model: mediaType ? withUploadMediaType(model, mediaType) : model,
      audio: input.bytes,
    });
    const text = result.text.trim();
    return text ? { ok: true, text } : { ok: false, reason: "empty" };
  } catch (error) {
    console.warn(
      `[voice-transcribe] ${input.label ?? "clip"} (${input.mimeType}) failed: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return { ok: false, reason: isFormatRefusal(error) ? "unsupported-format" : "failed" };
  }
}

/** Round to a human duration ("0:07"), for the note. */
function formatDuration(seconds: number | undefined): string | null {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds <= 0) return null;
  const whole = Math.round(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/**
 * The line the channel adapters splice into the agent's prompt in place of the
 * old dead-end note. It deliberately does NOT contain a transcript — the agent
 * must call `transcribe_audio` to hear the clip, which is what makes tool
 * attachment the per-agent switch and keeps unheard messages free.
 *
 * The workspace path is ALWAYS included: it is both the tool's input and the
 * recording itself — an agent asked to forward or re-upload the original needs
 * the file either way (the same argument inbound-files.ts makes for images).
 * The fallback sentence keeps an agent WITHOUT the tool honest: it must say it
 * could not listen, not silently ignore a message the user spoke.
 */
export function describeAudio(input: {
  relPath: string;
  mimeType: string;
  bytes: number;
  durationSeconds?: number;
  /** Extra note text (e.g. the durable R2 link suffix) appended inside the brackets. */
  linkSuffix?: string;
}): string {
  const duration = formatDuration(input.durationSeconds);
  const stamp = `voice message${duration ? `, ${duration}` : ""}`;
  return `[${stamp} — audio saved to workspace path: ${input.relPath} (${input.mimeType}, ${input.bytes} bytes). Call the \`transcribe_audio\` tool with this workspacePath to read what was said before answering. If that tool is not available to you, tell the user you could not hear it and ask them to send text.${input.linkSuffix ?? ""}]`;
}
