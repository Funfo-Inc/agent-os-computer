import { createTool } from "@mastra/core/tools";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { z } from "zod";

import { loadEnv } from "../config.js";
import { assertSharedKeyUsable, callingAgentSlug } from "../shared-key-policy.js";
import { resolveContainedWorkspacePath } from "./common.js";
import { defaultVoiceFolder, explainVoiceFailure, VoiceApiError } from "./voice.js";

// Background music for a voiceover: `music_generate` composes an instrumental
// bed with ElevenLabs' music model, and the agent lays it under the voice with
// ffmpeg (the `voice-production` skill). The same ELEVENLABS_API_KEY as
// `voice_generate`, read here and never handed to the agent's commands.
//
// Always instrumental: this is music under a voice, and a sung line would
// fight the narration. Always the newest model (2026-12-09): no model
// parameter, so a release moves every agent at once.
//
// Checked live on 2026-12-09: `music_v2_5`, 30 s, instrumental →
// 200 in 4 s, raw `audio/mpeg` (44.1 kHz stereo, CBR 128 kbps), the song's id
// in a `song-id` header and no cost header. The music API is for paid plans
// only; ElevenLabs bills about $0.15 per minute of music, within a monthly
// allowance of minutes that depends on the plan.

export const MUSIC_GENERATE_TOOL_ID = "music_generate";

const API = "https://api.elevenlabs.io";

/** The newest music model, used for every track (`music_v1`, the API default, goes away on 2027-01-31). */
export const MUSIC_MODEL = "music_v2_5";

/** The API takes 3 s to 10 min, but ElevenLabs' product pages promise up to 5 minutes. */
export const MUSIC_MIN_SECONDS = 3;
export const MUSIC_MAX_SECONDS = 300;

/** CBR 128 kbps MP3: 16,000 bytes a second, so the length follows from the size. */
const OUTPUT_FORMAT = "mp3_44100_128";
const BYTES_PER_SECOND = 16_000;

/** A 30 s track took 4 s; a five-minute one takes longer. */
const REQUEST_TIMEOUT_MS = 3 * 60_000;

const NO_KEY_MESSAGE =
  "Making music needs an ElevenLabs API key, and this agent computer has none. Tell the person: the agent computer's owner adds one under Settings → Keychain → ElevenLabs (elevenlabs.io → Developers → API keys, allowing Music). Music needs a paid ElevenLabs plan and is billed to that account per minute of music. Then try again; meanwhile, music the person owns or licenses works too.";

export const musicGenerateTool = createTool({
  id: MUSIC_GENERATE_TOOL_ID,
  description:
    "Compose an instrumental music track from a style brief and save it as an MP3 in the conversation's files: background music for a voiceover, an intro or outro sting for a podcast or briefing, a bed for a video. Describe the style (genre, mood, instruments, tempo, energy, how it starts and ends); never name an artist, band, song, album, label or lyrics, which ElevenLabs refuses. Ask for the length the piece needs: the voice plus a short lead-in and tail for a bed under narration, 5–15 seconds for a sting. Mix it under the voice with ffmpeg as the voice-production skill says. Needs the ELEVENLABS_API_KEY secret on a paid ElevenLabs plan; billed per minute of music.",
  inputSchema: z.object({
    prompt: z
      .string()
      .min(1)
      .max(2_000)
      .describe(
        "The style brief, in English for the most faithful result: genre, mood, instruments, tempo (BPM), energy and how it starts and ends, e.g. \"warm acoustic guitar and soft piano, 95 BPM, calm and hopeful, steady throughout, gentle fade at the end\". Describe a style; never name an artist, band, song, album or label, and don't quote lyrics.",
      ),
    durationSeconds: z
      .number()
      .min(MUSIC_MIN_SECONDS)
      .max(MUSIC_MAX_SECONDS)
      .describe(
        `How long the track should be, ${MUSIC_MIN_SECONDS}–${MUSIC_MAX_SECONDS} seconds. Billed by length, so ask for what the piece needs; for a longer piece, loop a shorter bed with ffmpeg.`,
      ),
    outputPath: z
      .string()
      .max(400)
      .optional()
      .describe(
        "Where to save, relative to the agent's workspace root, ending in .mp3 (default: this conversation's outputs folder, music-<time>.mp3).",
      ),
  }),
  outputSchema: z.object({
    // Agent-root-relative path of the track; the path to use in ffmpeg and to name in the reply.
    workspace_path: z.string(),
    format: z.literal("mp3"),
    duration_seconds: z.number(),
    model: z.string(),
    song_id: z.string().nullable(),
    note: z.string(),
  }),
  execute: async (input, context) => {
    const apiKey = process.env.ELEVENLABS_API_KEY?.trim();
    if (!apiKey) throw new Error(NO_KEY_MESSAGE);
    assertSharedKeyUsable("elevenlabs", callingAgentSlug(context));

    const agentSlug = callingAgentSlug(context);
    if (!agentSlug) {
      throw new Error("music_generate could not tell which agent is calling, so it has nowhere to save the track.");
    }
    const agentRoot = join(loadEnv().root, "agents", agentSlug);
    const rel = musicOutputPath(input.outputPath, defaultVoiceFolder(context));
    const abs = resolveContainedWorkspacePath(agentRoot, rel);

    const track = await requestMusic({ apiKey, body: musicRequestBody(input.prompt, input.durationSeconds) });
    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, track.audio);

    return {
      workspace_path: rel,
      format: "mp3" as const,
      duration_seconds: Math.round((track.audio.length / BYTES_PER_SECOND) * 100) / 100,
      model: MUSIC_MODEL,
      song_id: track.songId,
      note: "Saved, instrumental. Mix it under the voice with ffmpeg as the voice-production skill says, and hand over only the finished mix. ElevenLabs' terms allow commercial use on paid plans except in film, TV, radio and games.",
    };
  },
});

/** The JSON body exactly as sent. Exported for tests. */
export function musicRequestBody(prompt: string, durationSeconds: number): Record<string, unknown> {
  const seconds = Math.min(Math.max(durationSeconds, MUSIC_MIN_SECONDS), MUSIC_MAX_SECONDS);
  return {
    prompt,
    music_length_ms: Math.round(seconds * 1000),
    model_id: MUSIC_MODEL,
    force_instrumental: true,
  };
}

/** Default name in the default folder; a given path keeps its folder and always ends in .mp3. Exported for tests. */
export function musicOutputPath(requested: string | undefined, folder: string, now = new Date()): string {
  if (!requested || !requested.trim()) {
    const stamp = now
      .toISOString()
      .replace(/\.\d+Z$/, "")
      .replace(/[-:]/g, "")
      .replace("T", "-");
    return `${folder}/music-${stamp}.mp3`;
  }
  const rel = requested.trim().split("\\").join("/");
  if (/\.mp3$/i.test(rel)) return rel;
  return `${rel.replace(/\.[a-z0-9]{1,5}$/i, "")}.mp3`;
}

type MusicRequest = {
  apiKey: string;
  body: Record<string, unknown>;
  fetchImpl?: typeof fetch;
};

export type MusicTrack = { audio: Buffer; songId: string | null };

export async function requestMusic(request: MusicRequest): Promise<MusicTrack> {
  let response: Response;
  try {
    response = await (request.fetchImpl ?? fetch)(`${API}/v1/music?output_format=${OUTPUT_FORMAT}`, {
      method: "POST",
      headers: { "xi-api-key": request.apiKey, "content-type": "application/json", accept: "audio/mpeg" },
      body: JSON.stringify(request.body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    throw new VoiceApiError(
      timedOut
        ? "ElevenLabs didn't finish the track in time. Try once more; if it times out again, ask for a shorter track and loop it with ffmpeg."
        : `Couldn't reach ElevenLabs (${error instanceof Error ? error.message : String(error)}). Retry once; if it fails again, tell the person.`,
      "unreachable",
    );
  }
  if (!response.ok) {
    const suggestion = await promptSuggestion(response.clone());
    const failure = await explainVoiceFailure(response, "music");
    throw new VoiceApiError(
      suggestion ? `${failure.message} ElevenLabs suggested this brief instead: "${suggestion}"` : failure.message,
      failure.reason,
    );
  }
  const audio = Buffer.from(await response.arrayBuffer());
  if (audio.length === 0) {
    throw new Error("ElevenLabs answered without any audio. Try once more; if it happens again, tell the person.");
  }
  return { audio, songId: response.headers.get("song-id") };
}

/**
 * A brief that names an artist or a song is refused with a reworded one to use
 * instead (`detail.data.prompt_suggestion`, per ElevenLabs' music docs; not yet
 * seen live). Read from a copy, since the failure's message reads the body too.
 */
async function promptSuggestion(response: Response): Promise<string | null> {
  try {
    const body = (await response.json()) as { detail?: { data?: { prompt_suggestion?: unknown } } };
    const suggestion = body.detail?.data?.prompt_suggestion;
    return typeof suggestion === "string" && suggestion.trim() ? suggestion.replace(/\s+/g, " ").trim().slice(0, 500) : null;
  } catch {
    return null;
  }
}
