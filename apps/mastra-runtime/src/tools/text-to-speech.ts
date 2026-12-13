import { createTool } from "@mastra/core/tools";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { z } from "zod";

import { loadEnv } from "../config.js";
import { SPEECH_MODEL, synthesizeSpeech } from "../voice/synthesize-speech.js";
import { REALTIME_VOICES } from "../voice/voices.js";
import { assertSharedKeyUsable, callingAgentSlug } from "../shared-key-policy.js";
import { resolveContainedWorkspacePath } from "./common.js";

// Text → spoken audio, written to the agent's workspace as a WAV file.
//
// The counterpart of `transcribe_audio`, and single-lane for the same
// structural reasons documented in voice-transcribe.ts: speech synthesis runs
// on the realtime voice model over a WebSocket (voice/synthesize-speech.ts —
// the `/audio/speech` models shut down 2027-01-06), which the subscription
// lane's Responses route cannot serve — so this tool needs the OPENAI_API_KEY
// runtime secret, and surfaces a missing key as an actionable error.
//
// WAV on purpose: the exact duration falls out of the RIFF header (no
// decoder), and `video_merge_audio` re-encodes to Opus anyway, so the
// intermediate never ships anywhere.

export const TEXT_TO_SPEECH_TOOL_ID = "text_to_speech";

/** Kept from the speech-endpoint era; one script per call stays a narration segment. */
const MAX_TTS_CHARS = 4096;

export const textToSpeechTool = createTool({
  id: TEXT_TO_SPEECH_TOOL_ID,
  description:
    "Convert text to natural spoken audio, saved as a WAV file in the agent's own workspace. Use it to voice a narration script, then lay the audio over a recorded clip with `video_merge_audio` (the result reports the exact duration so narration segments can be placed on the timeline). Generate one file per narration segment rather than one long take — segments are placed at their own timestamps. `instructions` steers delivery (tone, pace, language accent); `voice` picks the speaker. Requires the OPENAI_API_KEY runtime secret; billed per audio minute.",
  inputSchema: z.object({
    text: z
      .string()
      .min(1)
      .max(MAX_TTS_CHARS)
      .describe("The text to speak, up to 4096 characters. Write it the way it should be read aloud (numbers, abbreviations, and URLs are read literally)."),
    voice: z
      .enum(REALTIME_VOICES)
      .optional()
      .describe("Speaker voice (default 'coral'). Keep one voice across all segments of a narration."),
    instructions: z
      .string()
      .max(500)
      .optional()
      .describe("Optional delivery directions, e.g. 'calm product-demo narrator, moderate pace' — affects tone only, not the words."),
    workspacePath: z
      .string()
      .optional()
      .describe("Workspace-relative output path ending in .wav (default 'audio/tts-<timestamp>.wav'). Parent folders are created."),
  }),
  outputSchema: z.object({
    // Workspace-relative path of the written WAV file.
    workspace_path: z.string(),
    // Exact audio length — use it to lay out `video_merge_audio` timestamps.
    duration_seconds: z.number(),
    voice: z.string(),
    model: z.literal(SPEECH_MODEL),
    bytes: z.number().int().nonnegative(),
  }),
  execute: async (input, context) => {
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
      throw new Error(
        "text_to_speech needs the OPENAI_API_KEY runtime secret, which is not set for this agent computer. Ask an operator to add it under Settings → Keychain, then retry.",
      );
    }
    assertSharedKeyUsable("openai", callingAgentSlug(context));
    const agentRoot = resolveAgentRoot(context);
    const voice = input.voice ?? "coral";
    const rel = normalizeOutputPath(input.workspacePath);
    const abs = resolveContainedWorkspacePath(agentRoot, rel);

    const speech = await synthesizeSpeech({
      apiKey,
      text: input.text,
      voice,
      instructions: input.instructions,
    });
    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, speech.wav);

    return {
      workspace_path: rel,
      duration_seconds: Math.round(speech.durationSeconds * 100) / 100,
      voice,
      model: SPEECH_MODEL,
      bytes: speech.wav.length,
    };
  },
});

/** Default under audio/, force a .wav suffix, keep the path slash-separated. */
function normalizeOutputPath(requested: string | undefined): string {
  if (!requested || !requested.trim()) {
    const stamp = new Date()
      .toISOString()
      .replace(/\.\d+Z$/, "")
      .replace(/[-:]/g, "")
      .replace("T", "-");
    return `audio/tts-${stamp}.wav`;
  }
  const rel = requested.trim().split("\\").join("/");
  return rel.toLowerCase().endsWith(".wav") ? rel : `${rel}.wav`;
}

/**
 * The calling agent's workspace root (`<root>/agents/<slug>`) — same base the
 * filesystem tools use. No agent identity → no output location, so throw.
 */
function resolveAgentRoot(context: { agent?: { agentId?: string } } | undefined): string {
  const agentSlug =
    typeof context?.agent?.agentId === "string" && context.agent.agentId.length > 0
      ? context.agent.agentId
      : null;
  if (!agentSlug) {
    throw new Error(
      "text_to_speech could not resolve the calling agent's workspace — the runtime did not provide an agent id.",
    );
  }
  return join(loadEnv().root, "agents", agentSlug);
}
