import { createTool } from "@mastra/core/tools";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join, posix } from "node:path";
import { z } from "zod";

import { loadEnv } from "../config.js";
import {
  MAX_TRANSCRIBE_BYTES,
  TRANSCRIBE_MODEL,
  isAudioMimeType,
  transcribeAudio,
  type TranscribeSkipReason,
} from "../voice-transcribe.js";
import { assertSharedKeyUsable, callingAgentSlug } from "../shared-key-policy.js";
import { resolveContainedWorkspacePath } from "./common.js";

export const TRANSCRIBE_AUDIO_TOOL_ID = "transcribe_audio";

/** Inline preview bound. Voice notes are short, so this usually IS the full
 *  transcript; long memos overflow to `transcript_path` on disk. */
const TRANSCRIBE_TEXT_PREVIEW_CHARS = 2000;

// Extension → MIME for `workspacePath` inputs, where there is no stored
// attachment MIME type to read. Mirrors what the channels actually save
// (inbound-files.ts MIME_EXTENSIONS) plus the mp4/mov wrappers voice notes
// arrive in. An unmapped extension falls through to the `mimeType` input.
const AUDIO_MIME_BY_EXT: Record<string, string> = {
  ".aac": "audio/aac",
  ".amr": "audio/amr",
  ".flac": "audio/flac",
  ".m4a": "audio/mp4",
  ".mp3": "audio/mpeg",
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".oga": "audio/ogg",
  ".ogg": "audio/ogg",
  ".opus": "audio/opus",
  ".wav": "audio/wav",
  ".webm": "audio/webm",
};

export const transcribeAudioTool = createTool({
  id: TRANSCRIBE_AUDIO_TOOL_ID,
  description:
    "Convert speech in an audio file to text. Reads a file from the agent's own workspace: pass `workspacePath` (workspace-relative). Voice messages arriving over chat channels are saved to disk automatically and the message names the saved path — pass that exact path to read what the user said, then act on the transcript as if they had typed it. Also works on any other audio file on disk (a recording another tool downloaded, a meeting memo a user dropped in). Accepts m4a, mp3, ogg/opus, wav, webm, flac, and mp4/mov (a voice note's wrapper or a video's sound track), up to 25 MB. A raw .aac or .amr recording has to be converted to m4a or mp3 first. The transcript is written once next to the audio (`transcript-<name>.md`) and reused on later calls (`cached: true`, no model call), so calling twice is free. The inline `text` field is the full transcript for ordinary voice notes; for long recordings it is a preview — read `transcript_path` for the complete text. Requires the OPENAI_API_KEY runtime secret; transcription is billed per audio minute.",
  inputSchema: z.object({
    workspacePath: z
      .string()
      .min(1)
      .describe(
        "Workspace-relative path to the audio file, e.g. 'line-inbound/<id>/audio.m4a' exactly as given in a voice-message note, or any audio file the agent put on disk itself. Absolute paths and '../' escapes are rejected.",
      ),
    mimeType: z
      .string()
      .optional()
      .describe(
        "MIME type override for files whose extension does not identify them (e.g. a downloaded clip saved without an extension). Unneeded for the common formats — the extension decides.",
      ),
  }),
  outputSchema: z.object({
    // Full transcript for ordinary voice notes; preview for long recordings
    // (then read `transcript_path` for the complete text).
    text: z.string(),
    char_count: z.number().int().nonnegative(),
    // Workspace-relative path of the persisted transcript, next to the audio
    // file. Null only when persisting failed (the transcript is still inline).
    transcript_path: z.string().nullable(),
    // True when the transcript was reused from disk instead of re-calling the
    // model.
    cached: z.boolean(),
    model: z.literal(TRANSCRIBE_MODEL),
    // Echo of the resolved input path, so the tool-card UI shows which
    // recording was transcribed.
    workspace_path: z.string(),
  }),
  execute: async (input, context) => {
    const agentRoot = resolveAgentRoot(context);
    const relPath = input.workspacePath.trim();
    const absPath = resolveContainedWorkspacePath(agentRoot, relPath);
    const mimeType = resolveAudioMimeType(relPath, input.mimeType);

    const paths = transcriptPaths(relPath, agentRoot);

    // Idempotency: a voice note is transcribed once. A second call — same
    // agent re-reading the thread, or a retry after a crash — is a disk read.
    const cachedTranscript = await tryReadFileUtf8(paths.abs);
    if (cachedTranscript !== null) {
      return {
        text: buildPreview(cachedTranscript),
        char_count: cachedTranscript.length,
        transcript_path: paths.rel,
        cached: true,
        model: TRANSCRIBE_MODEL,
        workspace_path: relPath,
      };
    }

    // A transcript already on disk costs nothing, so only a real call is checked.
    if (process.env.OPENAI_API_KEY?.trim()) assertSharedKeyUsable("openai", callingAgentSlug(context));
    const bytes = await readAudioFile(absPath, relPath);
    const result = await transcribeAudio({ bytes, mimeType, label: basename(relPath) });
    if (!result.ok) throw new Error(describeFailure(result.reason, relPath, bytes.byteLength));

    const persisted = await writeTranscriptSafe(paths.abs, result.text, relPath);
    return {
      text: buildPreview(result.text),
      char_count: result.text.length,
      transcript_path: persisted ? paths.rel : null,
      cached: false,
      model: TRANSCRIBE_MODEL,
      workspace_path: relPath,
    };
  },
});

/**
 * The calling agent's workspace root (`<root>/agents/<slug>`) — the same base
 * the filesystem and shell tools use, so a path from a voice-message note
 * resolves unchanged here. Unlike gpt_ocr (which degrades to other input
 * modes), this tool has no input without it, so failure throws.
 */
function resolveAgentRoot(
  context: { agent?: { agentId?: string } } | undefined,
): string {
  const agentSlug =
    typeof context?.agent?.agentId === "string" && context.agent.agentId.length > 0
      ? context.agent.agentId
      : null;
  if (!agentSlug) {
    throw new Error(
      "transcribe_audio could not resolve the calling agent's workspace — the runtime did not provide an agent id. Report this; the audio file itself is untouched.",
    );
  }
  return join(loadEnv().root, "agents", agentSlug);
}

/**
 * Transcript lives NEXT TO the recording (`transcript-<stem>.md`), because the
 * path is the file's identity and the agent looks for results where the input
 * is — an `ls` of the voice note's folder shows whether it was ever heard.
 */
function transcriptPaths(relPath: string, agentRoot: string): { rel: string; abs: string } {
  // POSIX joins: the rel path is echoed back to the agent, so it must stay
  // slash-separated regardless of host.
  const posixRel = relPath.split("\\").join("/");
  const dirRel = posix.dirname(posixRel);
  const stem = basename(posixRel, extname(posixRel));
  const rel = dirRel === "." ? `transcript-${stem}.md` : posix.join(dirRel, `transcript-${stem}.md`);
  return { rel, abs: join(agentRoot, rel) };
}

function resolveAudioMimeType(relPath: string, explicit: string | undefined): string {
  const byExt = AUDIO_MIME_BY_EXT[extname(relPath).toLowerCase()];
  if (byExt) return byExt;
  if (explicit) {
    if (isAudioMimeType(explicit)) return explicit;
    throw new Error(
      `transcribe_audio only reads audio; "${explicit}" is not an audio MIME type. For an image or PDF use gpt_ocr; for text files read them directly.`,
    );
  }
  throw new Error(
    `Cannot tell the audio format of "${relPath}" from its extension. Supported extensions: ${Object.keys(AUDIO_MIME_BY_EXT).join(", ")}. Rename the file, or pass mimeType explicitly (e.g. "audio/mp4").`,
  );
}

async function readAudioFile(absPath: string, relPath: string): Promise<Buffer> {
  try {
    return await readFile(absPath);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") {
      throw new Error(
        `No file at workspace path "${relPath}". Pass the path exactly as given in the voice-message note — it is relative to the agent's workspace root, the same base your filesystem and shell tools use.`,
      );
    }
    if (code === "EISDIR") {
      throw new Error(`"${relPath}" is a directory, not a file. Pass the path of a single audio file.`);
    }
    throw new Error(`Unable to read "${relPath}": ${(error as Error).message}`);
  }
}

/** Turn a typed transcription failure into the sentence the agent acts on. */
function describeFailure(reason: TranscribeSkipReason, relPath: string, bytes: number): string {
  switch (reason) {
    case "no-credential":
      return "Transcription is unavailable: the OPENAI_API_KEY runtime secret is not set. Ask the agent computer owner to add an OpenAI API key on the Settings → Keychain page, then call transcribe_audio again. Until then, tell the user you could not listen to their recording and ask them to send text.";
    case "too-large":
      return `"${relPath}" is ${bytes} bytes, over the ${
        MAX_TRANSCRIBE_BYTES / (1024 * 1024)
      } MB transcription limit. Split the recording into shorter files and transcribe them separately.`;
    case "empty":
      return `Transcription returned no speech for "${relPath}" — the clip may be silent or contain only noise. Tell the user nothing was audible and ask them to re-record or send text.`;
    case "unsupported-format":
      return `Transcription failed for "${relPath}": the speech-to-text service does not accept this file's audio format. This is about the file, not the API key, so retrying the same file will fail again. Convert it to mp3 or m4a with a tool you have (a video or audio editing tool, or \`ffmpeg\` in a command), then call transcribe_audio on the converted file. If you cannot convert it, tell the user this recording's format is not supported and ask for an mp3, m4a, mp4 or wav file.`;
    case "failed":
      return `Transcription failed for "${relPath}" — the speech-to-text request errored. Retry once; if it fails again, the OPENAI_API_KEY runtime secret may be invalid or out of quota.`;
  }
}

/** Read a UTF-8 file or return null on ENOENT. Any other error is logged but
 *  also returns null, degrading to "treat as missing" and re-transcribe. */
async function tryReadFileUtf8(absPath: string): Promise<string | null> {
  try {
    return await readFile(absPath, "utf8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return null;
    console.warn(
      `[transcribe_audio] read_failed path=${absPath} reason=${(error as Error).message}`,
    );
    return null;
  }
}

/** Best-effort write. A persistence failure must not fail the call — the agent
 *  still gets the transcript inline; only the cache (and `transcript_path`)
 *  is lost. Returns whether the write landed. */
async function writeTranscriptSafe(
  absPath: string,
  text: string,
  label: string,
): Promise<boolean> {
  try {
    await mkdir(dirname(absPath), { recursive: true });
    await writeFile(absPath, text, "utf8");
    return true;
  } catch (error) {
    console.warn(
      `[transcribe_audio] persist_failed source=${label} path=${absPath} reason=${(error as Error).message}`,
    );
    return false;
  }
}

function buildPreview(text: string): string {
  if (text.length <= TRANSCRIBE_TEXT_PREVIEW_CHARS) return text;
  return `${text.slice(0, TRANSCRIBE_TEXT_PREVIEW_CHARS)}\n… [truncated — read transcript_path for the full text]`;
}
