import { createTool } from "@mastra/core/tools";
import { statSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { z } from "zod";

import { loadEnv } from "../config.js";
import { resolveFfmpeg } from "./browser-record.js";
import { resolveContainedWorkspacePath } from "./common.js";
import {
  audioEncodeArgs,
  containerArgs,
  mediaDurationSeconds,
  normalizeVideoOutputPath,
  probeMedia,
  runFfmpeg,
  uploadVideoForChat,
  videoContainerFor,
  videoEncodeArgs,
} from "./media-common.js";

// Lay audio tracks (narration, music) onto a video on the agent's own disk.
//
// Post-production happens on WORKSPACE files: `browser_record` saves a copy
// of every clip next to the agent's other files, `text_to_speech` writes WAVs
// there, and this tool mixes them — each track placed at its own offset on
// the timeline — into a new video. The output stays in the source's container
// (a recording's webm, a generated clip's mp4) so the picture can be
// stream-copied; it is uploaded through the same lane as recordings, so it
// displays in chat like any clip.

export const VIDEO_MERGE_AUDIO_TOOL_ID = "video_merge_audio";

const MAX_VIDEO_BYTES = 256 * 1024 * 1024;
const MAX_AUDIO_BYTES = 64 * 1024 * 1024;
const MAX_TRACKS = 8;
/** Don't let a runaway narration freeze-frame the tail forever. */
const MAX_HOLD_SECONDS = 90;

export const videoMergeAudioTool = createTool({
  id: VIDEO_MERGE_AUDIO_TOOL_ID,
  description:
    "Merge audio files into a video from the agent's own workspace, writing a new video (the original is untouched) — .mp4 for an MP4 source such as a `video_generate` clip, .webm otherwise, unless `outputPath` names the other. Each track starts at its `atSeconds` offset on the video's timeline — generate narration segments with `text_to_speech` (whose result reports each file's exact duration), then place them so they don't overlap. If the audio runs past the end of the video, the last frame is held so the narration finishes (`holdLastFrame`). The finished video is shown to the user in chat automatically. Typical flow: browser_record → text_to_speech per segment → video_merge_audio → video_subtitle.",
  inputSchema: z.object({
    videoPath: z
      .string()
      .min(1)
      .describe("Workspace-relative path of the source video, e.g. the `workspacePath` a browser_record result reported or a video_generate `workspace_path`."),
    tracks: z
      .array(
        z.object({
          audioPath: z
            .string()
            .min(1)
            .describe("Workspace-relative path of an audio file (wav/mp3/ogg/opus)."),
          atSeconds: z
            .number()
            .min(0)
            .max(3600)
            .default(0)
            .describe("Where on the video timeline this track starts (seconds from the beginning)."),
          volume: z
            .number()
            .min(0)
            .max(2)
            .default(1)
            .describe("Loudness of this track: 1 as recorded (default), 0.2–0.3 for music under a voice, up to 2 to lift a quiet one."),
        }),
      )
      .min(1)
      .max(MAX_TRACKS)
      .describe("Audio tracks to lay onto the timeline, up to 8. Tracks that overlap in time are mixed together."),
    holdLastFrame: z
      .boolean()
      .default(true)
      .describe("When audio extends past the video's end, freeze the last frame until it finishes (default). Pass false to cut the audio at the video's end instead."),
    keepOriginalAudio: z
      .boolean()
      .default(true)
      .describe("When the source video has its own sound (a video_generate clip usually does), mix the tracks over it (default). Pass false to replace it. Recordings have no sound, so this changes nothing for them."),
    outputPath: z
      .string()
      .optional()
      .describe("Workspace-relative output path ending in .mp4 or .webm (default: '<video>-narrated' next to the source, in the source's container)."),
  }),
  outputSchema: z.object({
    // Workspace-relative path of the new video file.
    workspace_path: z.string(),
    // Chat serving path — present when the upload for display succeeded.
    video_path: z.string().nullable(),
    duration_seconds: z.number(),
    tracks_merged: z.number().int().positive(),
    note: z.string(),
  }),
  execute: async (input, context) => {
    const ffmpeg = resolveFfmpeg();
    if (!ffmpeg) {
      throw new Error("Audio merging is unavailable on this agent computer (no ffmpeg).");
    }
    const agentRoot = resolveAgentRoot(context, VIDEO_MERGE_AUDIO_TOOL_ID);
    const videoAbs = resolveExisting(agentRoot, input.videoPath, MAX_VIDEO_BYTES, "video");
    const videoInfo = probeMedia(ffmpeg.path, videoAbs);
    const videoDur = videoInfo.durationSeconds;
    if (!videoDur || !videoInfo.hasVideo) {
      throw new Error(`'${input.videoPath}' does not look like a readable video file.`);
    }
    const keepOriginal = (input.keepOriginalAudio ?? true) && videoInfo.hasAudio;

    let audioEnd = 0;
    const trackAbs: Array<{ abs: string; atSeconds: number; volume: number }> = [];
    for (const track of input.tracks) {
      const abs = resolveExisting(agentRoot, track.audioPath, MAX_AUDIO_BYTES, "audio");
      const dur = mediaDurationSeconds(ffmpeg.path, abs);
      if (!dur) {
        throw new Error(`'${track.audioPath}' does not look like a readable audio file.`);
      }
      const atSeconds = track.atSeconds ?? 0;
      audioEnd = Math.max(audioEnd, atSeconds + dur);
      trackAbs.push({ abs, atSeconds, volume: track.volume ?? 1 });
    }

    const holdSeconds = input.holdLastFrame
      ? Math.min(Math.max(0, audioEnd - videoDur), MAX_HOLD_SECONDS)
      : 0;
    const outRel = normalizeVideoOutputPath(input.outputPath, input.videoPath, "narrated");
    const container = videoContainerFor(outRel);
    const outAbs = resolveContainedWorkspacePath(agentRoot, outRel);
    if (outAbs === videoAbs) {
      throw new Error("outputPath must differ from videoPath — the source video is kept as-is.");
    }
    await mkdir(dirname(outAbs), { recursive: true });

    // One filtergraph: delay each track into place at its own volume, mix
    // (over the source's own sound when kept), resample to 48 kHz (Opus
    // requires it; AAC is happy with it). The video is stream-copied when the
    // container stays the source's and no tail is held — tpad needs a
    // re-encode, and H.264 cannot be copied into WebM (nor VP8 into MP4).
    const delayed = trackAbs
      .map(
        (t, i) =>
          `[${i + 1}:a]adelay=${Math.round(t.atSeconds * 1000)}:all=1,volume=${t.volume.toFixed(2)}[a${i}]`,
      )
      .join(";");
    const mixInputs = `${keepOriginal ? "[0:a]" : ""}${trackAbs.map((_, i) => `[a${i}]`).join("")}`;
    const mixCount = trackAbs.length + (keepOriginal ? 1 : 0);
    const audioChain = `${delayed};${mixInputs}amix=inputs=${mixCount}:normalize=0,aresample=48000[aout]`;

    const args: string[] = ["-i", videoAbs];
    for (const t of trackAbs) args.push("-i", t.abs);
    if (holdSeconds > 0) {
      args.push(
        "-filter_complex",
        `[0:v]tpad=stop_mode=clone:stop_duration=${holdSeconds.toFixed(3)}[vout];${audioChain}`,
        "-map", "[vout]",
        ...videoEncodeArgs(container),
      );
    } else {
      args.push(
        "-filter_complex", audioChain,
        "-map", "0:v:0",
        ...(container === videoContainerFor(input.videoPath) ? ["-c:v", "copy"] : videoEncodeArgs(container)),
      );
    }
    args.push("-map", "[aout]", ...audioEncodeArgs(container));
    if (!input.holdLastFrame) args.push("-t", videoDur.toFixed(3));
    args.push(...containerArgs(container), outAbs);

    await runFfmpeg(ffmpeg.path, args);

    const videoPath = await uploadVideoForChat(outAbs, VIDEO_MERGE_AUDIO_TOOL_ID);
    return {
      workspace_path: outRel,
      video_path: videoPath,
      duration_seconds: Math.round((videoDur + holdSeconds) * 100) / 100,
      tracks_merged: trackAbs.length,
      note: videoPath
        ? "The narrated video is displayed to the user in chat automatically — no need to paste the path or a link."
        : `The narrated video is saved at '${outRel}' but could not be uploaded for chat display.`,
    };
  },
});

/** Reject missing/oversized files with the message the agent can act on. */
export function resolveExisting(
  agentRoot: string,
  relPath: string,
  maxBytes: number,
  label: string,
): string {
  const abs = resolveContainedWorkspacePath(agentRoot, relPath.trim());
  let size: number;
  try {
    size = statSync(abs).size;
  } catch {
    throw new Error(`No ${label} file at '${relPath}' in this agent's workspace.`);
  }
  if (size > maxBytes) {
    throw new Error(
      `'${relPath}' is ${Math.round(size / (1024 * 1024))} MB — larger than the ${Math.round(maxBytes / (1024 * 1024))} MB limit for ${label} inputs.`,
    );
  }
  return abs;
}

/** Same contract as the other workspace tools: no agent identity → throw. */
export function resolveAgentRoot(
  context: { agent?: { agentId?: string } } | undefined,
  toolId: string,
): string {
  const agentSlug =
    typeof context?.agent?.agentId === "string" && context.agent.agentId.length > 0
      ? context.agent.agentId
      : null;
  if (!agentSlug) {
    throw new Error(
      `${toolId} could not resolve the calling agent's workspace — the runtime did not provide an agent id.`,
    );
  }
  return join(loadEnv().root, "agents", agentSlug);
}
