import { createTool } from "@mastra/core/tools";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { z } from "zod";

import { loadEnv } from "../config.js";
import { voiceChoice } from "../voice-choice.js";
import { assertSharedKeyUsable, callingAgentSlug } from "../shared-key-policy.js";
import { resolveWorkspaceIdentity } from "../workspace.js";
import { resolveContainedWorkspacePath } from "./common.js";
import { pcm16Wav } from "./media-common.js";

// Spoken audio from ElevenLabs voices: `voice_generate` voices a script,
// `voice_list` finds a voice to do it with.
//
// `text_to_speech` (OpenAI's realtime voices) stays as it is: it voices demo
// clips on the OpenAI key. These two are for audio that is the product itself
// (a podcast episode, a briefing, a video's narration in a chosen voice), where
// the choice of voice matters and ElevenLabs' library covers many languages,
// Japanese and Chinese included.
//
// The key is the agent computer's own ELEVENLABS_API_KEY (Settings → Keychain),
// the same one meeting transcription uses, so the owner's ElevenLabs account
// pays. It is a shared server-side key: these tools read it here and it never
// reaches the agent's commands, which is why an agent can't voice anything with
// curl in its shell.
//
// Every take is requested `with-timestamps`: the alignment gives the exact
// length (for placing narration on a video timeline) and the captions, at no
// extra cost.

export const VOICE_GENERATE_TOOL_ID = "voice_generate";
export const VOICE_LIST_TOOL_ID = "voice_list";

const API = "https://api.elevenlabs.io";

/** One take rarely needs more than this; a long script is voiced in segments. */
const REQUEST_TIMEOUT_MS = 3 * 60_000;
const LIST_TIMEOUT_MS = 30_000;

/**
 * The models a take may use, with the most characters we send ElevenLabs in
 * one request for each. Read from ElevenLabs' docs on 2026-12-02: v4's own
 * limit is given as both 10,000 and 100,000, so it gets the smaller. An id not
 * listed here is still sent (ElevenLabs adds models), under the smallest limit.
 *
 * The default is the newest model (2026-12-09). A live take on 2026-12-09
 * confirmed v4 answers the `with-timestamps` call. v4 ignores
 * `style` and `speed`, so a slot is fitted by the words, not the pace.
 */
export const VOICE_MODELS: Record<string, { maxChars: number; note: string }> = {
  eleven_v4: {
    maxChars: 10_000,
    note: "newest and most natural, 90+ languages; understands audio tags like [whispers] or [laughs]; ignores style and speed",
  },
  eleven_v4_turbo: { maxChars: 10_000, note: "v4 at half the price, a little less expressive; ignores style and speed" },
  eleven_v3: { maxChars: 5_000, note: "expressive, understands audio tags" },
  eleven_multilingual_v2: { maxChars: 10_000, note: "steady, natural reading for long narration in 29 languages" },
  eleven_flash_v2_5: { maxChars: 40_000, note: "fastest, half the price per character, flatter reading" },
};
export const DEFAULT_VOICE_MODEL = "eleven_v4";
/** v4 reads only stability and similarity from the voice settings. */
const STYLE_AND_SPEED_IGNORED = /^eleven_v4/;
const UNKNOWN_MODEL_MAX_CHARS = 5_000;
const MAX_TEXT_CHARS = Math.max(...Object.values(VOICE_MODELS).map((m) => m.maxChars));

/** `.wav` asks for raw 16-bit PCM at this rate and wraps it; 24 kHz is on every plan. */
const WAV_SAMPLE_RATE = 24_000;

const NO_KEY_MESSAGE =
  "Voicing needs an ElevenLabs API key, and this agent computer has none. Tell the person: the agent computer's owner adds one under Settings → Keychain → ElevenLabs (create it at elevenlabs.io → Developers → API keys, allowing Text to Speech, Voices and adding voices from the Voice Library); ElevenLabs bills that account per character voiced, and only a paid plan allows commercial use. Then try again. Don't offer a different voice service meanwhile.";

// ---------------------------------------------------------------------------
// voice_generate

export const voiceGenerateTool = createTool({
  id: VOICE_GENERATE_TOOL_ID,
  description:
    "Voice a script with an ElevenLabs voice and save the audio in the conversation's files (MP3 by default, or WAV), with its exact length and, if asked, timed captions. Use it for narration, podcast segments, briefings and any audio the person wants. Voice a long script in segments (a paragraph or a scene each) with the same voice, model and settings, passing the neighbouring text as `previousText` / `nextText` so the takes join smoothly; then join them with ffmpeg. Leave `voiceId` out to use the voice the person picked in the voice picker (a note says when they did); otherwise find one with `voice_list` first. Name the returned path in your reply: web chat shows it as a playable card. Needs the ELEVENLABS_API_KEY secret; ElevenLabs bills that account per character.",
  inputSchema: z.object({
    text: z
      .string()
      .min(1)
      .max(MAX_TEXT_CHARS)
      .describe(
        "The words to speak, written the way they should be read aloud. Per take at most 5,000 characters on eleven_v3, 10,000 on eleven_multilingual_v2, 40,000 on the flash/turbo models; voice longer scripts in segments.",
      ),
    voiceId: z
      .string()
      .min(1)
      .max(64)
      .optional()
      .describe(
        "The voice's id, from `voice_list`. Leave it out to use the voice the person picked in the voice picker; pass one only for a voice they asked for in words, or a second voice. Keep one voice for a whole piece.",
      ),
    model: z
      .string()
      .regex(/^[a-z0-9_]+$/)
      .optional()
      .describe(
        `ElevenLabs model id (default ${DEFAULT_VOICE_MODEL}). ${Object.entries(VOICE_MODELS)
          .map(([id, m]) => `${id}: ${m.note}`)
          .join("; ")}.`,
      ),
    language: z
      .string()
      .regex(/^[a-zA-Z]{2,3}$/)
      .optional()
      .describe("ISO 639-1 code of the script's language (ja, en, zh, …). Set it for short or mixed-language text so the reading isn't guessed."),
    stability: z.number().min(0).max(1).optional().describe("0–1. Lower is more expressive and varied, higher is steadier (default: the voice's own)."),
    similarity: z.number().min(0).max(1).optional().describe("0–1. How closely to keep to the original voice (default: the voice's own)."),
    style: z.number().min(0).max(1).optional().describe("0–1. Exaggerates the voice's style; keep it at 0 for plain narration."),
    speed: z.number().min(0.7).max(1.2).optional().describe("0.7–1.2, 1 = normal pace."),
    previousText: z
      .string()
      .max(2_000)
      .optional()
      .describe("The text spoken just before this segment, for a natural join. Not voiced or billed."),
    nextText: z
      .string()
      .max(2_000)
      .optional()
      .describe("The text spoken just after this segment, for a natural join. Not voiced or billed."),
    previousRequestIds: z
      .array(z.string().min(1).max(100))
      .max(3)
      .optional()
      .describe("request_id of up to 3 takes just before this one, in order: keeps the voice's tone continuous across segments better than previousText."),
    seed: z.number().int().min(0).max(4_294_967_295).optional().describe("Same seed and input give nearly the same take; use it to redo one segment."),
    outputPath: z
      .string()
      .max(400)
      .optional()
      .describe(
        "Where to save, relative to the agent's workspace root, ending in .mp3 or .wav (default: this conversation's outputs folder, voice-<time>.mp3). WAV is for further editing; MP3 for sharing.",
      ),
    captions: z
      .boolean()
      .optional()
      .describe("Also write timed captions (.srt next to the audio) and return them as {startSeconds, endSeconds, text} for `video_subtitle`."),
  }),
  outputSchema: z.object({
    // Agent-root-relative path of the audio file; the path to name in the reply.
    workspace_path: z.string(),
    format: z.enum(["mp3", "wav"]),
    // Exact for WAV; for MP3, where the last sound ends.
    duration_seconds: z.number(),
    characters: z.number().int().nonnegative(),
    voice_id: z.string(),
    model: z.string(),
    captions_path: z.string().nullable(),
    captions: z
      .array(z.object({ startSeconds: z.number(), endSeconds: z.number(), text: z.string() }))
      .nullable(),
    request_id: z.string().nullable(),
    note: z.string(),
  }),
  execute: async (input, context) => {
    const apiKey = process.env.ELEVENLABS_API_KEY?.trim();
    if (!apiKey) throw new Error(NO_KEY_MESSAGE);
    assertSharedKeyUsable("elevenlabs", callingAgentSlug(context));

    const model = input.model ?? DEFAULT_VOICE_MODEL;
    const limit = VOICE_MODELS[model]?.maxChars ?? UNKNOWN_MODEL_MAX_CHARS;
    if (input.text.length > limit) {
      throw new Error(
        `This segment is ${input.text.length} characters; ${model} takes at most ${limit} per take. Split the script at a paragraph or sentence boundary and voice each part, passing the neighbouring text as previousText / nextText.`,
      );
    }

    const picked = voiceChoice(
      (context as { requestContext?: { get?: (key: string) => unknown } } | undefined)?.requestContext,
    );
    const voiceId = input.voiceId?.trim() || picked?.id;
    if (!voiceId) {
      throw new Error(
        "No voice chosen. In web chat, ask the person to use the voice picker above the welcome message box or the voice button beside Send in an ongoing chat to listen and choose; elsewhere, find candidates with voice_list and let them choose. Then voice again.",
      );
    }
    const fromPicker = !input.voiceId?.trim() && picked !== null;

    const agentSlug = callingAgentSlug(context);
    if (!agentSlug) {
      throw new Error("voice_generate could not tell which agent is calling, so it has nowhere to save the audio.");
    }
    const agentRoot = join(loadEnv().root, "agents", agentSlug);
    const rel = voiceOutputPath(input.outputPath, defaultVoiceFolder(context));
    const format: "mp3" | "wav" = rel.toLowerCase().endsWith(".wav") ? "wav" : "mp3";
    const abs = resolveContainedWorkspacePath(agentRoot, rel);

    const ignored =
      STYLE_AND_SPEED_IGNORED.test(model) && (input.style != null || input.speed != null)
        ? ` ${model} ignores style and speed, so they weren't sent.`
        : "";
    const take = await requestSpeech({
      apiKey,
      voiceId,
      format,
      body: speechRequestBody(input, model),
    });

    const audio =
      format === "wav" ? pcm16Wav(take.audio, WAV_SAMPLE_RATE) : take.audio;
    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, audio);

    const duration =
      format === "wav"
        ? take.audio.length / (WAV_SAMPLE_RATE * 2)
        : alignmentEnd(take.alignment) ?? 0;

    let captionsPath: string | null = null;
    let cues: Caption[] | null = null;
    if (input.captions) {
      cues = captionsFromAlignment(take.alignment);
      if (cues.length > 0) {
        captionsPath = rel.replace(/\.(mp3|wav)$/i, ".srt");
        await writeFile(resolveContainedWorkspacePath(agentRoot, captionsPath), toSrt(cues));
      }
    }

    return {
      workspace_path: rel,
      format,
      duration_seconds: Math.round(duration * 100) / 100,
      characters: take.characters ?? input.text.length,
      voice_id: voiceId,
      model,
      captions_path: captionsPath,
      captions: cues,
      request_id: take.requestId,
      note:
        (input.captions && !cues?.length
          ? "Saved. ElevenLabs returned no timing for this take, so there are no captions; write them by hand if needed."
          : "Saved. Name the path in your reply and web chat shows it as a playable card; in other chat apps send it as a file.") +
        ignored +
        (fromPicker ? ` Voiced with the voice the person picked${picked?.name ? ` (${picked.name})` : ""}.` : ""),
    };
  },
});

type VoiceGenerateInput = {
  text: string;
  previousRequestIds?: string[];
  language?: string;
  stability?: number;
  similarity?: number;
  style?: number;
  speed?: number;
  previousText?: string;
  nextText?: string;
  seed?: number;
};

/** The JSON body exactly as sent. Exported for tests. */
export function speechRequestBody(input: VoiceGenerateInput, model: string): Record<string, unknown> {
  const settings: Record<string, number> = {};
  if (input.stability != null) settings.stability = input.stability;
  if (input.similarity != null) settings.similarity_boost = input.similarity;
  if (!STYLE_AND_SPEED_IGNORED.test(model)) {
    if (input.style != null) settings.style = input.style;
    if (input.speed != null) settings.speed = input.speed;
  }
  const body: Record<string, unknown> = { text: input.text, model_id: model };
  if (input.language) body.language_code = input.language.toLowerCase();
  if (Object.keys(settings).length > 0) body.voice_settings = settings;
  if (input.previousText) body.previous_text = input.previousText;
  if (input.nextText) body.next_text = input.nextText;
  if (input.previousRequestIds?.length) body.previous_request_ids = input.previousRequestIds.slice(-3);
  if (input.seed != null) body.seed = input.seed;
  return body;
}

/** This conversation's outputs folder, where the chat's file cards look; else the agent's own audio folder. Shared with `music_generate`. */
export function defaultVoiceFolder(context: unknown): string {
  const rc = (context as { requestContext?: { get: (key: string) => unknown } } | undefined)?.requestContext;
  const identity = rc ? resolveWorkspaceIdentity(rc) : null;
  if (!identity) return "audio";
  return identity.threadId
    ? `users/${identity.workspaceUser}/workspace/${identity.threadId}/outputs`
    : `users/${identity.workspaceUser}/workspace/outputs`;
}

/** Default name in the default folder; a given path keeps its folder and gets .mp3 unless it says .wav. Exported for tests. */
export function voiceOutputPath(requested: string | undefined, folder: string, now = new Date()): string {
  if (!requested || !requested.trim()) {
    const stamp = now
      .toISOString()
      .replace(/\.\d+Z$/, "")
      .replace(/[-:]/g, "")
      .replace("T", "-");
    return `${folder}/voice-${stamp}.mp3`;
  }
  const rel = requested.trim().split("\\").join("/");
  if (/\.(mp3|wav)$/i.test(rel)) return rel;
  return `${rel.replace(/\.[a-z0-9]{1,5}$/i, "")}.mp3`;
}

// ---------------------------------------------------------------------------
// The ElevenLabs call

export type SpeechAlignment = {
  characters: string[];
  character_start_times_seconds: number[];
  character_end_times_seconds: number[];
};

type SpeechResponse = {
  audio_base64?: string;
  alignment?: SpeechAlignment | null;
  normalized_alignment?: SpeechAlignment | null;
};

type SpeechRequest = {
  apiKey: string;
  voiceId: string;
  format: "mp3" | "wav";
  body: Record<string, unknown>;
  fetchImpl?: typeof fetch;
};

export type SpeechTake = {
  audio: Buffer;
  alignment: SpeechAlignment | null;
  characters: number | null;
  requestId: string | null;
};

export function speechUrl(voiceId: string, format: "mp3" | "wav"): string {
  const outputFormat = format === "wav" ? `pcm_${WAV_SAMPLE_RATE}` : "mp3_44100_128";
  return `${API}/v1/text-to-speech/${encodeURIComponent(voiceId)}/with-timestamps?output_format=${outputFormat}`;
}

export async function requestSpeech(request: SpeechRequest): Promise<SpeechTake> {
  let response: Response;
  try {
    response = await (request.fetchImpl ?? fetch)(speechUrl(request.voiceId, request.format), {
      method: "POST",
      headers: { "xi-api-key": request.apiKey, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(request.body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    throw new VoiceApiError(unreachableMessage(error), "unreachable");
  }
  if (!response.ok) {
    const failure = await explainVoiceFailure(response, "speech");
    throw new VoiceApiError(failure.message, failure.reason);
  }
  const body = (await response.json()) as SpeechResponse;
  if (!body.audio_base64) {
    throw new Error("ElevenLabs answered without any audio. Try the take once more; if it happens again, tell the person.");
  }
  const characterHeader = response.headers.get("character-cost") ?? response.headers.get("x-character-count");
  const characters = characterHeader === null ? Number.NaN : Number(characterHeader);
  return {
    audio: Buffer.from(body.audio_base64, "base64"),
    // The alignment of the text as written, so captions show the script's own
    // words (the normalized one spells numbers out).
    alignment: body.alignment ?? body.normalized_alignment ?? null,
    characters: Number.isFinite(characters) && characters >= 0 ? characters : null,
    requestId: response.headers.get("request-id") ?? response.headers.get("x-request-id"),
  };
}

function unreachableMessage(error: unknown): string {
  const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
  return timedOut
    ? "ElevenLabs didn't answer in time. Try once more; if it times out again, voice a shorter segment."
    : `Couldn't reach ElevenLabs (${error instanceof Error ? error.message : String(error)}). Retry once; if it fails again, tell the person.`;
}

/** Why a call to ElevenLabs failed, for a person-facing screen (the voice picker). */
export type VoiceFailureReason = "key" | "credits" | "plan" | "busy" | "not-found" | "invalid" | "unreachable" | "other";

/** A failed ElevenLabs call: the agent-facing sentence, and its reason for a screen. */
export class VoiceApiError extends Error {
  constructor(
    message: string,
    readonly reason: VoiceFailureReason,
  ) {
    super(message);
    this.name = "VoiceApiError";
  }
}

/**
 * The sentence the agent acts on. Provider bodies are trimmed to their message:
 * an auth failure echoes nothing, since error bodies can carry key fragments.
 */
export async function describeVoiceFailure(
  response: Response,
  call: VoiceCall,
): Promise<string> {
  return (await explainVoiceFailure(response, call)).message;
}

/** Which ElevenLabs call failed: it names the key permission to check. */
export type VoiceCall = "speech" | "voices" | "add-voice" | "music";

export async function explainVoiceFailure(
  response: Response,
  call: VoiceCall,
): Promise<{ message: string; reason: VoiceFailureReason }> {
  const status = response.status;
  let detail = "";
  let code = "";
  try {
    const body = (await response.json()) as { detail?: unknown };
    ({ detail, code } = errorDetail(body.detail));
  } catch {
    detail = "";
  }
  const keyProblem = status === 401 && !CREDIT_CODES.has(code);
  // An auth failure repeats nothing ElevenLabs said: its message can quote the key.
  const said = detail && status !== 401 ? ` ElevenLabs said: ${detail}` : "";
  const permission =
    call === "speech"
      ? "Text to Speech"
      : call === "voices"
        ? "Voices (read)"
        : call === "music"
          ? "Music"
          : "adding voices from the Voice Library";
  if (keyProblem || (status === 403 && !PLAN_CODES.has(code))) {
    return { reason: "key", message: `ElevenLabs refused the API key (HTTP ${status}${code ? `, ${code}` : ""}). Tell the person: the agent computer's owner should check the ElevenLabs key under Settings → Keychain — it must be current and allowed to use ${permission}.` };
  }
  if (status === 402 || CREDIT_CODES.has(code)) {
    return { reason: "credits", message: `ElevenLabs turned the request down (HTTP ${status}): the account is out of credits.${said} Tell the person; the owner can check the ElevenLabs account's plan and usage. Don't retry in a loop.` };
  }
  if (PLAN_CODES.has(code) && call === "music") {
    return { reason: "plan", message: `ElevenLabs turned the request down (HTTP ${status}, ${code}): the account's plan doesn't include music through the API (a free plan has none).${said} Tell the person: the owner can upgrade the ElevenLabs plan, or the person can send music they own or license. Don't retry.` };
  }
  if (PROMPT_CODES.has(code)) {
    return { reason: "invalid", message: `ElevenLabs refused the music brief (HTTP ${status}, ${code}): it names or imitates an artist, a song, a label or lyrics.${said} Rewrite it as a style (genre, mood, instruments, tempo) and try once more.` };
  }
  if (PLAN_CODES.has(code)) {
    return { reason: "plan", message: `ElevenLabs turned the request down (HTTP ${status}, ${code}): the account's plan doesn't cover this voice, model or format (a free plan can't use Voice Library voices through the API).${said} Pick another voice with voice_list, or tell the person the owner can upgrade the ElevenLabs plan.` };
  }
  if (status === 429) {
    return { reason: "busy", message: `ElevenLabs is busy or the account's limit on requests at once was reached (HTTP 429).${said} Wait a little and voice the segments one at a time.` };
  }
  if (status === 404 || code === "voice_not_found") {
    return { reason: "not-found", message: `ElevenLabs doesn't know that voice (HTTP ${status}).${said} Find the voice again with voice_list; a Voice Library voice may need adding to the account first (voice_list with addToAccount).` };
  }
  if (code === "text_too_long") {
    return { reason: "invalid", message: `ElevenLabs says the segment is too long for this model (HTTP ${status}).${said} Split it at a paragraph and voice each part, passing previousRequestIds.` };
  }
  if (status === 400 || status === 413 || status === 422) {
    return { reason: "invalid", message: `ElevenLabs rejected the request (HTTP ${status}).${said} Fix what it names (the text's length, the model, a setting) and try once more.` };
  }
  return { reason: "other", message: `ElevenLabs failed (HTTP ${status}).${said} Retry once; if it fails again, tell the person.` };
}

const CREDIT_CODES = new Set(["insufficient_credits", "quota_exceeded"]);
const PLAN_CODES = new Set(["voice_access_denied", "subscription_required", "payment_required"]);
/** A music brief that names an artist, a song or lyrics (ElevenLabs' music docs; not yet seen live). */
const PROMPT_CODES = new Set(["bad_prompt", "bad_composition_plan"]);

function errorDetail(detail: unknown): { detail: string; code: string } {
  let text = "";
  let code = "";
  if (typeof detail === "string") text = detail;
  else if (Array.isArray(detail)) {
    text = detail
      .map((item) => (item && typeof item === "object" && "msg" in item ? String((item as { msg: unknown }).msg) : ""))
      .filter(Boolean)
      .join("; ");
  } else if (detail && typeof detail === "object") {
    const record = detail as { message?: unknown; status?: unknown; code?: unknown };
    if (typeof record.message === "string") text = record.message;
    // `code` is the current field; `status` the older one.
    if (typeof record.code === "string") code = record.code;
    else if (typeof record.status === "string") code = record.status;
  }
  return { detail: text.replace(/\s+/g, " ").trim().slice(0, 300), code };
}

/** Where the last character's sound ends: the take's length. */
export function alignmentEnd(alignment: SpeechAlignment | null): number | null {
  const ends = alignment?.character_end_times_seconds;
  if (!ends || ends.length === 0) return null;
  const last = ends[ends.length - 1];
  return last !== undefined && Number.isFinite(last) ? last : null;
}

// ---------------------------------------------------------------------------
// Captions from the character timings

export type Caption = { startSeconds: number; endSeconds: number; text: string };

const SENTENCE_END = /[。．！？!?…]/;
const LATIN_SENTENCE_END = /[.!?]/;
const SOFT_BREAK = /[、，,；;：:\s]/;
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

/**
 * Cut the take into caption lines: at each sentence end, at a line break, and
 * before a line grows past what fits on a phone screen (28 characters of
 * Japanese or Chinese, 64 of a Latin script), preferring a comma or space.
 * Exported for tests.
 */
export function captionsFromAlignment(alignment: SpeechAlignment | null): Caption[] {
  if (!alignment) return [];
  const chars = alignment.characters;
  const n = Math.min(chars.length, alignment.character_start_times_seconds.length, alignment.character_end_times_seconds.length);
  const ch = (i: number) => chars[i] ?? "";
  const start = (i: number) => alignment.character_start_times_seconds[i] ?? 0;
  const end = (i: number) => alignment.character_end_times_seconds[i] ?? 0;
  if (n === 0) return [];
  const cjkCount = chars.slice(0, n).filter((c) => CJK.test(c)).length;
  const maxLen = cjkCount > n / 3 ? 28 : 64;

  const cues: Caption[] = [];
  let from = 0;
  const flush = (to: number) => {
    // [from, to) — trim whitespace at both ends and keep its timings honest.
    let a = from;
    let b = to;
    while (a < b && /\s/.test(ch(a))) a += 1;
    while (b > a && /\s/.test(ch(b - 1))) b -= 1;
    if (b > a) {
      const text = chars.slice(a, b).join("").replace(/\s+/g, " ").trim();
      if (text) {
        cues.push({
          startSeconds: round2(start(a)),
          endSeconds: round2(Math.max(end(b - 1), start(a))),
          text: text.slice(0, 200),
        });
      }
    }
    from = to;
  };

  let lastSoft = -1;
  for (let i = 0; i < n; i += 1) {
    const c = ch(i);
    if (c === "\n") {
      flush(i + 1);
      lastSoft = -1;
      continue;
    }
    if (SOFT_BREAK.test(c)) lastSoft = i + 1;
    const next = chars[i + 1];
    const endsSentence =
      SENTENCE_END.test(c) || (LATIN_SENTENCE_END.test(c) && (next === undefined || /\s/.test(next)));
    if (endsSentence) {
      // Keep closing quotes and brackets with their sentence.
      let j = i + 1;
      while (j < n && /[」』）)"'”’\]]/.test(ch(j))) j += 1;
      flush(j);
      i = j - 1;
      lastSoft = -1;
      continue;
    }
    if (i + 1 - from >= maxLen) {
      flush(lastSoft > from ? lastSoft : i + 1);
      lastSoft = -1;
    }
  }
  flush(n);
  return cues;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** SubRip text for a list of captions. Exported for tests. */
export function toSrt(cues: Caption[]): string {
  const stamp = (seconds: number) => {
    const ms = Math.max(0, Math.round(seconds * 1000));
    const h = Math.floor(ms / 3_600_000);
    const m = Math.floor((ms % 3_600_000) / 60_000);
    const s = Math.floor((ms % 60_000) / 1000);
    const pad = (v: number, w = 2) => String(v).padStart(w, "0");
    return `${pad(h)}:${pad(m)}:${pad(s)},${pad(ms % 1000, 3)}`;
  };
  return `${cues.map((cue, i) => `${i + 1}\n${stamp(cue.startSeconds)} --> ${stamp(cue.endSeconds)}\n${cue.text}\n`).join("\n")}`;
}

// ---------------------------------------------------------------------------
// voice_list

const VoiceSchema = z.object({
  voice_id: z.string(),
  name: z.string(),
  source: z.enum(["account", "library"]),
  category: z.string().nullable(),
  gender: z.string().nullable(),
  age: z.string().nullable(),
  accent: z.string().nullable(),
  languages: z.array(z.string()),
  use_case: z.string().nullable(),
  description: z.string().nullable(),
  preview_url: z.string().nullable(),
  public_owner_id: z.string().nullable(),
});
export type VoiceSummary = z.infer<typeof VoiceSchema>;

export const voiceListTool = createTool({
  id: VOICE_LIST_TOOL_ID,
  description:
    "Find ElevenLabs voices for `voice_generate`: the voices already in the account (`source: \"account\"`, the default), or ElevenLabs' Voice Library of shared voices (`source: \"library\"`), filtered by language, gender, age, use case or a search word. Each voice comes with a short public sample (`preview_url`) the person can listen to before choosing. In web chat the person picks a voice themselves in the voice picker, so use this in other chat apps or when they name a voice in words. Add a chosen library voice to the account with `addToAccount` (its `voice_id` and `public_owner_id`) before voicing with it. Never reuse a voice id from memory: ElevenLabs retires its default voices at the end of 2026. Needs the ELEVENLABS_API_KEY secret; listing is free.",
  inputSchema: z.object({
    source: z.enum(["account", "library"]).optional().describe("Where to look (default account)."),
    search: z.string().max(100).optional().describe("A word to match in the name or description, e.g. 'calm', 'news', 'Miki'."),
    language: z.string().regex(/^[a-zA-Z]{2,3}$/).optional().describe("ISO 639-1 code of the language the voice should speak, e.g. ja, en, zh (library only)."),
    gender: z.enum(["female", "male", "neutral"]).optional().describe("Library only."),
    age: z.enum(["young", "middle_aged", "old"]).optional().describe("Library only."),
    useCase: z
      .string()
      .max(40)
      .optional()
      .describe("Library only: narrative_story, conversational, informative_educational, social_media, entertainment_tv, advertisement, characters_animation."),
    limit: z.number().int().min(1).max(30).optional().describe("How many to return (default 10)."),
    addToAccount: z
      .object({
        voiceId: z.string().min(1).max(64),
        publicOwnerId: z.string().min(1).max(128),
        name: z.string().min(1).max(60).describe("The name it gets in the account."),
      })
      .optional()
      .describe("Instead of searching: add this Voice Library voice to the account. Only after the person chose it."),
  }),
  outputSchema: z.object({
    voices: z.array(VoiceSchema),
    has_more: z.boolean(),
    added_voice_id: z.string().nullable(),
    note: z.string(),
  }),
  execute: async (input, context) => {
    const apiKey = process.env.ELEVENLABS_API_KEY?.trim();
    if (!apiKey) throw new Error(NO_KEY_MESSAGE);
    assertSharedKeyUsable("elevenlabs", callingAgentSlug(context));

    if (input.addToAccount) {
      const voiceId = await addLibraryVoice({ apiKey, ...input.addToAccount });
      return {
        voices: [],
        has_more: false,
        added_voice_id: voiceId,
        note: `Added to the account as "${input.addToAccount.name}". Voice with voice_id ${voiceId}.`,
      };
    }
    const found = await listVoices({
      apiKey,
      source: input.source ?? "account",
      search: input.search,
      language: input.language,
      gender: input.gender,
      age: input.age,
      useCase: input.useCase,
      limit: input.limit ?? 10,
    });
    return {
      ...found,
      added_voice_id: null,
      note:
        found.voices.length === 0
          ? input.source === "library"
            ? "No library voice matched. Loosen the filters (drop gender or age, or the search word)."
            : "No voice in the account matched. Search the Voice Library with source: \"library\"."
          : "Share two or three candidates with their preview links and let the person choose; then keep that voice_id for the whole piece.",
    };
  },
});

type ListRequest = {
  apiKey: string;
  source: "account" | "library";
  search?: string;
  language?: string;
  gender?: string;
  age?: string;
  useCase?: string;
  limit: number;
  /** Library only: 0 is the first page. */
  page?: number;
  fetchImpl?: typeof fetch;
};

/** The request URL for a search. Exported for tests. */
export function voicesUrl(request: Omit<ListRequest, "apiKey" | "fetchImpl">): string {
  const params = new URLSearchParams();
  params.set("page_size", String(request.limit));
  if (request.search) params.set("search", request.search);
  if (request.source === "account") return `${API}/v2/voices?${params}`;
  if (request.language) params.set("language", request.language.toLowerCase());
  if (request.gender) params.set("gender", request.gender);
  if (request.age) params.set("age", request.age);
  if (request.useCase) params.set("use_cases", request.useCase);
  if (request.page && request.page > 0) params.set("page", String(request.page));
  return `${API}/v1/shared-voices?${params}`;
}

export async function listVoices(request: ListRequest): Promise<{ voices: VoiceSummary[]; has_more: boolean }> {
  let response: Response;
  try {
    response = await (request.fetchImpl ?? fetch)(voicesUrl(request), {
      headers: { "xi-api-key": request.apiKey, accept: "application/json" },
      signal: AbortSignal.timeout(LIST_TIMEOUT_MS),
    });
  } catch (error) {
    throw new VoiceApiError(unreachableMessage(error), "unreachable");
  }
  if (!response.ok) {
    const failure = await explainVoiceFailure(response, "voices");
    throw new VoiceApiError(failure.message, failure.reason);
  }
  const body = (await response.json()) as { voices?: unknown[]; has_more?: unknown };
  const voices = (Array.isArray(body.voices) ? body.voices : [])
    .map((raw) => summarizeVoice(raw, request.source))
    .filter((v): v is VoiceSummary => v !== null)
    .slice(0, request.limit);
  return { voices, has_more: body.has_more === true };
}

function str(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** One voice from either listing, in one shape. Exported for tests. */
export function summarizeVoice(raw: unknown, source: "account" | "library"): VoiceSummary | null {
  if (!raw || typeof raw !== "object") return null;
  const v = raw as Record<string, unknown>;
  const voiceId = str(v.voice_id);
  const name = str(v.name);
  if (!voiceId || !name) return null;
  const labels = (v.labels && typeof v.labels === "object" ? v.labels : {}) as Record<string, unknown>;
  const languages = new Set<string>();
  const language = str(v.language);
  if (language) languages.add(language);
  if (Array.isArray(v.verified_languages)) {
    for (const entry of v.verified_languages) {
      const code = entry && typeof entry === "object" ? str((entry as { language?: unknown }).language) : null;
      if (code) languages.add(code);
    }
  }
  const description = str(v.description) ?? str(labels.description) ?? str(v.descriptive);
  return {
    voice_id: voiceId,
    name,
    source,
    category: str(v.category),
    gender: str(v.gender) ?? str(labels.gender),
    age: str(v.age) ?? str(labels.age),
    accent: str(v.accent) ?? str(labels.accent),
    languages: [...languages],
    use_case: str(v.use_case) ?? str(labels.use_case) ?? str(labels["use case"]),
    description: description ? description.slice(0, 240) : null,
    preview_url: str(v.preview_url),
    public_owner_id: source === "library" ? str(v.public_owner_id) : null,
  };
}

export async function addLibraryVoice(request: {
  apiKey: string;
  voiceId: string;
  publicOwnerId: string;
  name: string;
  fetchImpl?: typeof fetch;
}): Promise<string> {
  let response: Response;
  try {
    response = await (request.fetchImpl ?? fetch)(
      `${API}/v1/voices/add/${encodeURIComponent(request.publicOwnerId)}/${encodeURIComponent(request.voiceId)}`,
      {
        method: "POST",
        headers: { "xi-api-key": request.apiKey, "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ new_name: request.name }),
        signal: AbortSignal.timeout(LIST_TIMEOUT_MS),
      },
    );
  } catch (error) {
    throw new VoiceApiError(unreachableMessage(error), "unreachable");
  }
  if (!response.ok) {
    const failure = await explainVoiceFailure(response, "add-voice");
    throw new VoiceApiError(failure.message, failure.reason);
  }
  const body = (await response.json()) as { voice_id?: unknown };
  const id = str(body.voice_id);
  if (!id) throw new Error("ElevenLabs added the voice but didn't say its new id. List the account's voices to find it.");
  return id;
}
