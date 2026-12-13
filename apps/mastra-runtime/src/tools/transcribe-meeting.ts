import { createTool } from "@mastra/core/tools";
import { openAsBlob } from "node:fs";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join, posix } from "node:path";
import { z } from "zod";

import { loadEnv } from "../config.js";
import { isAudioMimeType } from "../voice-transcribe.js";
import { assertSharedKeyUsable, callingAgentSlug } from "../shared-key-policy.js";
import { resolveContainedWorkspacePath } from "./common.js";

// Meeting recordings → a transcript with speaker labels and timestamps.
//
// `transcribe_audio` (OpenAI gpt-transcribe) stays the voice-note tool: it
// returns text only, with no speakers and no timestamps, and takes 25 MB per
// request. Minutes need to know who said what and roughly when, over recordings
// of one to three hours, so this tool runs on ElevenLabs Scribe instead: one
// request takes up to 15 h of audio, labels up to 32 speakers and times every
// word. OpenAI's only diarizing model (gpt-4o-transcribe-diarize) shuts down on
// 2027-02-26, which is why this is a second provider rather than an option on
// the first (docs/meeting-minutes.md has the comparison).
//
// The key is the agent computer's own ELEVENLABS_API_KEY (Settings → Keychain),
// so the owner's ElevenLabs account pays, like OPENAI_API_KEY for voice notes.
// It is a shared server-side key: the tool reads it here and it never reaches
// the agent's commands.
//
// Speaker labels are anonymous ("Speaker 1", "Speaker 2" in order of first
// speaking). Turning them into names is the agent's job, from the attendee list
// and what people say — the `meeting-minutes` skill covers how.

export const TRANSCRIBE_MEETING_TOOL_ID = "transcribe_meeting";

/**
 * Pinned so a transcript doesn't change quality with the vendor's default.
 * Scribe v3 is ElevenLabs' model for recorded audio and the only one that takes
 * `secondary_language_codes` (Japanese meetings with English in them).
 */
export const MEETING_TRANSCRIBE_MODEL = "scribe_v3" as const;

const ELEVENLABS_STT_URL = "https://api.elevenlabs.io/v1/speech-to-text";

/**
 * ElevenLabs takes files up to 5 GB; this cap is Drive's per-upload limit, and a
 * bigger file is almost always a video whose audio should be pulled out first.
 */
export const MAX_MEETING_BYTES = 1024 ** 3;

/** A 3-hour recording uploads and transcribes in minutes; this only bounds a hang. */
const REQUEST_TIMEOUT_MS = 30 * 60_000;

/** Inline preview. A meeting transcript is long; the file holds all of it. */
const PREVIEW_CHARS = 4000;

/**
 * ElevenLabs accepts 1000 terms but bills a 20-second minimum on any request
 * carrying more than 100, and a meeting's names and terms fit well under that.
 */
export const MAX_KEYTERMS = 100;
const MAX_KEYTERM_CHARS = 50;
const MAX_KEYTERM_WORDS = 5;
const KEYTERM_FORBIDDEN = /[<>{}[\]\\]/g;

/** A new transcript line after this much silence, even from the same speaker. */
const PAUSE_SPLIT_SECONDS = 20;
/** A long monologue gets a fresh timestamp at the next sentence end after this. */
const LONG_TURN_SECONDS = 90;

const AUDIO_MIME_BY_EXT: Record<string, string> = {
  ".aac": "audio/aac",
  ".aif": "audio/aiff",
  ".aiff": "audio/aiff",
  ".amr": "audio/amr",
  ".flac": "audio/flac",
  ".m4a": "audio/mp4",
  ".mp3": "audio/mpeg",
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".mpeg": "audio/mpeg",
  ".mpga": "audio/mpeg",
  ".oga": "audio/ogg",
  ".ogg": "audio/ogg",
  ".opus": "audio/opus",
  ".wav": "audio/wav",
  ".webm": "audio/webm",
  ".weba": "audio/webm",
};

const languageCode = z
  .string()
  .trim()
  .regex(/^[A-Za-z]{2,3}$/, "Use an ISO 639-1 or 639-3 code such as 'ja', 'en' or 'zh'.");

export const transcribeMeetingTool = createTool({
  id: TRANSCRIBE_MEETING_TOOL_ID,
  description:
    "Transcribe a meeting recording with speaker labels and timestamps, for minutes. Reads an audio or video file from the agent's workspace (`workspacePath`, e.g. the `raw:` path of a chat attachment) — m4a, mp3, wav, webm, ogg/opus, aac, flac, mp4, mov — up to 1 GB and 15 hours, in one call. Writes `transcript-<name>.speakers.md` next to the recording (one line per speaker turn: `[H:MM:SS] Speaker N: …`) plus the word-level JSON, and reuses them on later calls (`cached: true`, no charge) unless `retranscribe` is true. Speakers are numbered in order of first speaking; they are labels, not names — work out who is who from the attendee list and what is said. Pass `numSpeakers` when you know how many people spoke, `language` (e.g. 'ja') and `otherLanguages` (e.g. ['en']) for mixed-language meetings, and `keyterms` for names and terms that must be spelled right (people, companies, products). Runs on the agent computer's ElevenLabs API key (Settings → Keychain); billed to that ElevenLabs account per audio hour. For a short voice note without speakers, use transcribe_audio instead.",
  inputSchema: z.object({
    workspacePath: z
      .string()
      .min(1)
      .describe(
        "Workspace-relative path to the recording, e.g. the `raw:` path of a chat attachment from your attachment manifest. Absolute paths and '../' escapes are rejected.",
      ),
    mimeType: z
      .string()
      .optional()
      .describe(
        "MIME type override for a file whose extension doesn't identify it (e.g. 'audio/mp4'). Unneeded for the common formats.",
      ),
    numSpeakers: z
      .number()
      .int()
      .min(1)
      .max(32)
      .optional()
      .describe(
        "How many different people speak, when you know it (count the attendees who talk). Leave it out when unsure: a wrong number forces wrong merges or splits.",
      ),
    language: languageCode
      .optional()
      .describe("The meeting's main language as an ISO code ('ja', 'en', 'zh'). Leave out to detect it."),
    otherLanguages: z
      .array(languageCode)
      .max(4)
      .optional()
      .describe("Other languages people switch into during the meeting, e.g. ['en'] for a Japanese meeting with English."),
    keyterms: z
      .array(z.string())
      .max(200)
      .optional()
      .describe(
        `Names and terms to spell right: attendees, companies, products, project names, jargon — as they should appear in the transcript (e.g. "田中", "Agent OS"). Up to ${MAX_KEYTERMS}; each at most ${MAX_KEYTERM_CHARS} characters and ${MAX_KEYTERM_WORDS} words. Adds a small per-hour charge.`,
      ),
    retranscribe: z
      .boolean()
      .optional()
      .describe("Transcribe again even though a transcript exists (e.g. with better keyterms). Billed again."),
  }),
  outputSchema: z.object({
    // The first part of the transcript; read `transcript_path` for all of it.
    text: z.string(),
    truncated: z.boolean(),
    transcript_path: z.string().nullable(),
    words_path: z.string().nullable(),
    speakers: z.number().int().nonnegative(),
    duration_seconds: z.number().nullable(),
    language: z.string().nullable(),
    cached: z.boolean(),
    model: z.literal(MEETING_TRANSCRIBE_MODEL),
    workspace_path: z.string(),
    // Terms ElevenLabs would reject, left out so the rest still go through.
    keyterms_dropped: z.array(z.string()),
  }),
  execute: async (input, context) => {
    const agentRoot = resolveAgentRoot(context);
    const relPath = input.workspacePath.trim();
    const absPath = resolveContainedWorkspacePath(agentRoot, relPath);
    const mimeType = resolveMeetingMimeType(relPath, input.mimeType);
    const paths = meetingTranscriptPaths(relPath, agentRoot);
    const { terms, dropped } = sanitizeKeyterms(input.keyterms ?? []);

    if (!input.retranscribe) {
      const cached = await tryReadFileUtf8(paths.abs);
      if (cached !== null) {
        const meta = readTranscriptMeta(cached);
        const preview = buildPreview(transcriptBody(cached));
        return {
          ...preview,
          transcript_path: paths.rel,
          words_path: (await exists(paths.wordsAbs)) ? paths.wordsRel : null,
          speakers: meta?.speakers ?? 0,
          duration_seconds: meta?.duration ?? null,
          language: meta?.language ?? null,
          cached: true,
          model: MEETING_TRANSCRIBE_MODEL,
          workspace_path: relPath,
          keyterms_dropped: dropped,
        };
      }
    }

    const apiKey = process.env.ELEVENLABS_API_KEY?.trim();
    if (!apiKey) throw new Error(NO_KEY_MESSAGE);
    assertSharedKeyUsable("elevenlabs", callingAgentSlug(context));

    const size = await fileSize(absPath, relPath);
    if (size > MAX_MEETING_BYTES) {
      throw new Error(
        `"${relPath}" is ${formatMegabytes(size)}, over the 1 GB limit. Pull the audio out first — \`ffmpeg -i "<file>" -vn -ac 1 -b:a 64k "<file>.m4a"\` in your shell — and transcribe the .m4a.`,
      );
    }
    if (size === 0) throw new Error(`"${relPath}" is empty. Ask the person to upload the recording again.`);

    const response = await requestScribe({
      apiKey,
      absPath,
      fileName: basename(relPath),
      mimeType,
      numSpeakers: input.numSpeakers,
      language: input.language,
      otherLanguages: input.otherLanguages ?? [],
      keyterms: terms,
    });

    const transcript = renderTranscript(response, relPath);
    const wroteTranscript = await writeFileSafe(paths.abs, transcript.markdown, relPath);
    const wroteWords = await writeFileSafe(paths.wordsAbs, JSON.stringify(response), relPath);
    return {
      ...buildPreview(transcript.body),
      transcript_path: wroteTranscript ? paths.rel : null,
      words_path: wroteWords ? paths.wordsRel : null,
      speakers: transcript.speakers,
      duration_seconds: transcript.duration,
      language: transcript.language,
      cached: false,
      model: MEETING_TRANSCRIBE_MODEL,
      workspace_path: relPath,
      keyterms_dropped: dropped,
    };
  },
});

const NO_KEY_MESSAGE =
  "Meeting transcription needs an ElevenLabs API key, and this agent computer has none. Tell the person: the agent computer's owner adds one under Settings → Keychain → ElevenLabs (create it at elevenlabs.io → Developers → API keys, with Speech to Text access); ElevenLabs bills that account about $0.20 per audio hour. Then call transcribe_meeting again. Don't make up a transcript meanwhile.";

// ---------------------------------------------------------------------------
// The ElevenLabs call

export type ScribeWord = {
  text: string;
  start?: number | null;
  end?: number | null;
  type?: "word" | "spacing" | "audio_event" | string;
  speaker_id?: string | null;
};

export type ScribeResponse = {
  language_code?: string | null;
  language_probability?: number | null;
  text?: string;
  words?: ScribeWord[];
  audio_duration_secs?: number | null;
  transcription_id?: string | null;
};

type ScribeRequest = {
  apiKey: string;
  absPath: string;
  fileName: string;
  mimeType: string;
  numSpeakers?: number;
  language?: string;
  otherLanguages: string[];
  keyterms: string[];
  fetchImpl?: typeof fetch;
};

/** Exported for tests: builds the multipart form exactly as sent. */
export async function buildScribeForm(request: Omit<ScribeRequest, "apiKey" | "fetchImpl">): Promise<FormData> {
  const form = new FormData();
  form.set("model_id", MEETING_TRANSCRIBE_MODEL);
  form.set("diarize", "true");
  form.set("timestamps_granularity", "word");
  form.set("tag_audio_events", "false");
  if (request.numSpeakers) form.set("num_speakers", String(request.numSpeakers));
  if (request.language) form.set("language_code", request.language.toLowerCase());
  const main = request.language?.toLowerCase();
  for (const code of new Set(request.otherLanguages.map((c) => c.toLowerCase()))) {
    if (code !== main) form.append("secondary_language_codes", code);
  }
  for (const term of request.keyterms) form.append("keyterms", term);
  // File-backed Blob: the upload streams from disk, so a long recording never
  // sits in memory on a small agent computer.
  form.set("file", await openAsBlob(request.absPath, { type: request.mimeType }), request.fileName);
  return form;
}

export async function requestScribe(request: ScribeRequest): Promise<ScribeResponse> {
  const form = await buildScribeForm(request);
  let response: Response;
  try {
    response = await (request.fetchImpl ?? fetch)(ELEVENLABS_STT_URL, {
      method: "POST",
      headers: { "xi-api-key": request.apiKey },
      body: form,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    throw new Error(
      timedOut
        ? "ElevenLabs didn't finish within 30 minutes. Try once more; if it times out again, tell the person and offer to split the recording with ffmpeg."
        : `Couldn't reach ElevenLabs (${error instanceof Error ? error.message : String(error)}). Retry once; if it fails again, tell the person.`,
    );
  }
  if (!response.ok) throw new Error(await describeScribeFailure(response));
  const body = (await response.json()) as ScribeResponse;
  if (!Array.isArray(body.words) || body.words.length === 0) {
    throw new Error(
      "ElevenLabs heard no speech in this recording. It may be silent, the wrong file, or only noise — tell the person and ask them to check it.",
    );
  }
  return body;
}

/**
 * The sentence the agent acts on. Provider bodies are trimmed to their status
 * code and message: an auth failure echoes nothing, since error bodies can
 * carry key fragments.
 */
export async function describeScribeFailure(response: Response): Promise<string> {
  const status = response.status;
  let detail = "";
  if (status !== 401 && status !== 403) {
    try {
      const body = (await response.json()) as { detail?: unknown };
      detail = scribeErrorDetail(body.detail);
    } catch {
      detail = "";
    }
  } else {
    await response.body?.cancel().catch(() => undefined);
  }
  const suffix = detail ? ` ElevenLabs said: ${detail}` : "";
  if (status === 401 || status === 403) {
    return `ElevenLabs refused the API key (HTTP ${status}). Tell the person: the agent computer's owner should check the ElevenLabs key under Settings → Keychain — it must be current and allowed to use Speech to Text.`;
  }
  if (status === 402 || status === 429) {
    return `ElevenLabs turned the request down (HTTP ${status}) — usually the account is out of credits or busy.${suffix} Tell the person; the owner can check the ElevenLabs account's usage. Retry later, not in a loop.`;
  }
  if (status === 400 || status === 413 || status === 422) {
    return `ElevenLabs rejected the request (HTTP ${status}).${suffix} Fix what it names (a keyterm, a language code, the file) and call again once.`;
  }
  return `ElevenLabs failed (HTTP ${status}).${suffix} Retry once; if it fails again, tell the person.`;
}

function scribeErrorDetail(detail: unknown): string {
  let text = "";
  if (typeof detail === "string") text = detail;
  else if (Array.isArray(detail)) {
    text = detail
      .map((item) => (item && typeof item === "object" && "msg" in item ? String((item as { msg: unknown }).msg) : ""))
      .filter(Boolean)
      .join("; ");
  } else if (detail && typeof detail === "object") {
    const record = detail as { status?: unknown; message?: unknown };
    text = [record.status, record.message].filter((part) => typeof part === "string" && part).join(": ");
  }
  return text.replace(/\s+/g, " ").trim().slice(0, 300);
}

// ---------------------------------------------------------------------------
// Turning words into a readable transcript

export type SpeakerTurn = { speaker: string; start: number | null; text: string };

/**
 * Group Scribe's word stream into speaker turns. A turn ends when the speaker
 * changes, after a long pause, or — for a long monologue — at the next sentence
 * end, so every line carries a usable timestamp. Japanese and Chinese words come
 * with no spacing tokens, so plain concatenation is right for every language.
 */
export function buildSpeakerTurns(words: readonly ScribeWord[]): { turns: SpeakerTurn[]; speakers: number } {
  const labels = new Map<string, string>();
  const labelFor = (id: string | null | undefined): string => {
    if (!id) return "Speaker ?";
    let label = labels.get(id);
    if (!label) {
      label = `Speaker ${labels.size + 1}`;
      labels.set(id, label);
    }
    return label;
  };

  const turns: SpeakerTurn[] = [];
  let current: (SpeakerTurn & { lastEnd: number | null }) | null = null;
  for (const word of words) {
    if (word.type === "spacing") {
      if (current) current.text += word.text;
      continue;
    }
    const speaker = labelFor(word.speaker_id);
    const start = typeof word.start === "number" ? word.start : null;
    const paused = current?.lastEnd != null && start != null && start - current.lastEnd > PAUSE_SPLIT_SECONDS;
    const longTurn =
      current?.start != null && start != null && start - current.start > LONG_TURN_SECONDS && /[。．.!?！？]\s*$/.test(current.text);
    if (!current || current.speaker !== speaker || paused || longTurn) {
      if (current) turns.push(finishTurn(current));
      current = { speaker, start, text: "", lastEnd: null };
    }
    current.text += word.text;
    if (typeof word.end === "number") current.lastEnd = word.end;
  }
  if (current) turns.push(finishTurn(current));
  return { turns: turns.filter((turn) => turn.text.length > 0), speakers: labels.size };
}

function finishTurn(turn: SpeakerTurn & { lastEnd: number | null }): SpeakerTurn {
  return { speaker: turn.speaker, start: turn.start, text: turn.text.replace(/\s+/g, " ").trim() };
}

export function formatTimestamp(seconds: number | null): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return "?:??:??";
  const whole = Math.floor(seconds);
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = whole % 60;
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

type TranscriptMeta = { model: string; duration: number | null; speakers: number; language: string | null };

const META_PREFIX = "<!-- transcribe_meeting ";

export function renderTranscript(
  response: ScribeResponse,
  relPath: string,
): { markdown: string; body: string; speakers: number; duration: number | null; language: string | null } {
  const { turns, speakers } = buildSpeakerTurns(response.words ?? []);
  const duration =
    typeof response.audio_duration_secs === "number"
      ? response.audio_duration_secs
      : lastWordEnd(response.words ?? []);
  const language = response.language_code ?? null;
  const meta: TranscriptMeta = { model: MEETING_TRANSCRIBE_MODEL, duration, speakers, language };
  const body = turns.map((turn) => `[${formatTimestamp(turn.start)}] ${turn.speaker}: ${turn.text}`).join("\n\n");
  const header = [
    `${META_PREFIX}${JSON.stringify(meta)} -->`,
    `# Transcript: ${posix.basename(relPath)}`,
    "",
    `Recording: ${relPath}`,
    `Length: ${formatTimestamp(duration)} · Language: ${language ?? "unknown"} · Speakers: ${speakers}`,
    "Speaker numbers follow the order people first spoke in. They are labels, not names, and a label can occasionally mix two similar voices.",
    "",
    "---",
    "",
  ].join("\n");
  return { markdown: `${header}${body}\n`, body, speakers, duration, language };
}

function lastWordEnd(words: readonly ScribeWord[]): number | null {
  for (let i = words.length - 1; i >= 0; i -= 1) {
    const end = words[i]?.end;
    if (typeof end === "number") return end;
  }
  return null;
}

export function readTranscriptMeta(markdown: string): TranscriptMeta | null {
  const firstLine = markdown.split("\n", 1)[0] ?? "";
  if (!firstLine.startsWith(META_PREFIX) || !firstLine.endsWith(" -->")) return null;
  try {
    const parsed = JSON.parse(firstLine.slice(META_PREFIX.length, -" -->".length)) as Partial<TranscriptMeta>;
    return {
      model: typeof parsed.model === "string" ? parsed.model : MEETING_TRANSCRIBE_MODEL,
      duration: typeof parsed.duration === "number" ? parsed.duration : null,
      speakers: typeof parsed.speakers === "number" ? parsed.speakers : 0,
      language: typeof parsed.language === "string" ? parsed.language : null,
    };
  } catch {
    return null;
  }
}

/** The transcript lines, without the header written above the `---`. */
function transcriptBody(markdown: string): string {
  const marker = "\n---\n";
  const at = markdown.indexOf(marker);
  return (at === -1 ? markdown : markdown.slice(at + marker.length)).trim();
}

function buildPreview(body: string): { text: string; truncated: boolean } {
  if (body.length <= PREVIEW_CHARS) return { text: body, truncated: false };
  return {
    text: `${body.slice(0, PREVIEW_CHARS)}\n… [the transcript continues — read transcript_path for all of it]`,
    truncated: true,
  };
}

// ---------------------------------------------------------------------------
// Inputs and files

/**
 * Keep the terms ElevenLabs accepts (≤ 50 characters, ≤ 5 words, none of
 * `<>{}[]\`), deduplicated, at most MAX_KEYTERMS. The rest are reported back
 * rather than failing the whole request over one bad term.
 */
export function sanitizeKeyterms(raw: readonly string[]): { terms: string[]; dropped: string[] } {
  const terms: string[] = [];
  const dropped: string[] = [];
  const seen = new Set<string>();
  for (const value of raw) {
    const term = value.replace(KEYTERM_FORBIDDEN, " ").replace(/\s+/g, " ").trim();
    if (!term) continue;
    const words = term.split(" ").length;
    if (term.length > MAX_KEYTERM_CHARS || words > MAX_KEYTERM_WORDS || terms.length >= MAX_KEYTERMS) {
      dropped.push(value);
      continue;
    }
    const key = term.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    terms.push(term);
  }
  return { terms, dropped };
}

export function resolveMeetingMimeType(relPath: string, explicit: string | undefined): string {
  const byExt = AUDIO_MIME_BY_EXT[extname(relPath).toLowerCase()];
  if (byExt) return byExt;
  if (explicit) {
    const base = explicit.split(";")[0]!.trim().toLowerCase();
    if (isAudioMimeType(base) || base.startsWith("video/")) return base;
    throw new Error(
      `transcribe_meeting reads audio and video recordings; "${explicit}" is neither. For an image or PDF use your OCR tool; read text files directly.`,
    );
  }
  throw new Error(
    `Cannot tell the format of "${relPath}" from its extension. Supported: ${Object.keys(AUDIO_MIME_BY_EXT).join(", ")}. Pass mimeType (e.g. "audio/mp4") or convert it with ffmpeg.`,
  );
}

/**
 * Next to the recording, like transcribe_audio's `transcript-<stem>.md`, with a
 * `.speakers` infix so the two tools' files never overwrite each other.
 */
export function meetingTranscriptPaths(
  relPath: string,
  agentRoot: string,
): { rel: string; abs: string; wordsRel: string; wordsAbs: string } {
  const posixRel = relPath.split("\\").join("/");
  const dirRel = posix.dirname(posixRel);
  const stem = posix.basename(posixRel, posix.extname(posixRel));
  const name = (suffix: string) => (dirRel === "." ? `transcript-${stem}${suffix}` : posix.join(dirRel, `transcript-${stem}${suffix}`));
  const rel = name(".speakers.md");
  const wordsRel = name(".speakers.json");
  return { rel, abs: join(agentRoot, rel), wordsRel, wordsAbs: join(agentRoot, wordsRel) };
}

function resolveAgentRoot(context: { agent?: { agentId?: string } } | undefined): string {
  const agentSlug =
    typeof context?.agent?.agentId === "string" && context.agent.agentId.length > 0 ? context.agent.agentId : null;
  if (!agentSlug) {
    throw new Error(
      "transcribe_meeting could not resolve the calling agent's workspace — the runtime did not provide an agent id. Report this; the recording itself is untouched.",
    );
  }
  return join(loadEnv().root, "agents", agentSlug);
}

async function fileSize(absPath: string, relPath: string): Promise<number> {
  try {
    const info = await stat(absPath);
    if (info.isDirectory()) throw new Error(`"${relPath}" is a folder, not a recording. Pass the path of one file.`);
    return info.size;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new Error(
        `No file at workspace path "${relPath}". Use the \`raw:\` path from your attachment manifest exactly as written — it is relative to your workspace root.`,
      );
    }
    throw error;
  }
}

async function exists(absPath: string): Promise<boolean> {
  try {
    await stat(absPath);
    return true;
  } catch {
    return false;
  }
}

async function tryReadFileUtf8(absPath: string): Promise<string | null> {
  try {
    return await readFile(absPath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      console.warn(`[transcribe_meeting] read_failed path=${absPath} reason=${(error as Error).message}`);
    }
    return null;
  }
}

/** Best effort: a write failure must not lose a paid transcript, which is still returned inline. */
async function writeFileSafe(absPath: string, content: string, label: string): Promise<boolean> {
  try {
    await mkdir(dirname(absPath), { recursive: true });
    await writeFile(absPath, content, "utf8");
    return true;
  } catch (error) {
    console.warn(`[transcribe_meeting] persist_failed source=${label} path=${absPath} reason=${(error as Error).message}`);
    return false;
  }
}

function formatMegabytes(bytes: number): string {
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}
