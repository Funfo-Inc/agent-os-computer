import { createTool } from "@mastra/core/tools";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { z } from "zod";

import { resolveFfmpeg } from "./browser-record.js";
import { resolveContainedWorkspacePath } from "./common.js";
import {
  audioEncodeArgs,
  containerArgs,
  mediaDurationSeconds,
  normalizeVideoOutputPath,
  runFfmpeg,
  uploadVideoForChat,
  videoContainerFor,
  videoEncodeArgs,
} from "./media-common.js";
import { resolveAgentRoot, resolveExisting } from "./video-merge-audio.js";

// Burn timed captions into a video on the agent's own disk.
//
// Captions are BURNED IN (rendered into the pixels) rather than muxed as a
// soft track: the chat player is a plain <video> element with no subtitle
// control, and burned-in text survives download and re-sharing anywhere. The
// runtime image ships Noto fonts incl. CJK, so ja/zh captions render.
//
// Sync guarantee for narrated clips: give each caption the same start time as
// its `video_merge_audio` track and the words can never drift from the voice.

export const VIDEO_SUBTITLE_TOOL_ID = "video_subtitle";

const MAX_VIDEO_BYTES = 256 * 1024 * 1024;
const MAX_CAPTIONS = 100;
/** A caption with no explicit end shows this long at most. */
const DEFAULT_CAPTION_SECONDS = 5;

export const videoSubtitleTool = createTool({
  id: VIDEO_SUBTITLE_TOOL_ID,
  description:
    "Burn timed captions into a video from the agent's own workspace, writing a new video (the original is untouched) — .mp4 for an MP4 source such as a `video_generate` clip, .webm otherwise, unless `outputPath` names the other. Pass captions as {startSeconds, endSeconds?, text}; a caption without endSeconds runs until the next caption starts (max 5s). For a narrated clip, use the SAME start times as the video_merge_audio tracks so text and voice stay in sync. Text is rendered white with a dark outline at the bottom of the frame; all languages the agent computer supports render, including Japanese and Chinese. The finished video is shown to the user in chat automatically. Typical flow: browser_record → text_to_speech per segment → video_merge_audio → video_subtitle.",
  inputSchema: z.object({
    videoPath: z
      .string()
      .min(1)
      .describe("Workspace-relative path of the source video, e.g. a browser_record workspace copy, a video_generate clip, or a video_merge_audio result."),
    captions: z
      .array(
        z.object({
          startSeconds: z.number().min(0).max(7200).describe("When the caption appears (seconds from the beginning)."),
          endSeconds: z
            .number()
            .min(0)
            .max(7200)
            .optional()
            .describe("When it disappears. Defaults to the next caption's start, capped at 5s."),
          text: z.string().min(1).max(200).describe("Caption text. Keep each caption to one short sentence; use multiple captions for longer narration."),
        }),
      )
      .min(1)
      .max(MAX_CAPTIONS)
      .describe("Captions in play order."),
    fontSize: z
      .number()
      .int()
      .min(12)
      .max(48)
      .default(24)
      .describe("Caption size (default 24, comfortable at 1280-wide clips)."),
    outputPath: z
      .string()
      .optional()
      .describe("Workspace-relative output path ending in .mp4 or .webm (default: '<video>-subtitled' next to the source, in the source's container)."),
  }),
  outputSchema: z.object({
    // Workspace-relative path of the new video file.
    workspace_path: z.string(),
    // Chat serving path — present when the upload for display succeeded.
    video_path: z.string().nullable(),
    captions_burned: z.number().int().positive(),
    note: z.string(),
  }),
  execute: async (input, context) => {
    const ffmpeg = resolveFfmpeg();
    if (!ffmpeg) {
      throw new Error("Subtitling is unavailable on this agent computer (no ffmpeg).");
    }
    const agentRoot = resolveAgentRoot(context, VIDEO_SUBTITLE_TOOL_ID);
    const videoAbs = resolveExisting(agentRoot, input.videoPath, MAX_VIDEO_BYTES, "video");
    const videoDur = mediaDurationSeconds(ffmpeg.path, videoAbs);
    if (!videoDur) {
      throw new Error(`'${input.videoPath}' does not look like a readable video file.`);
    }

    const outRel = normalizeVideoOutputPath(input.outputPath, input.videoPath, "subtitled");
    const container = videoContainerFor(outRel);
    const outAbs = resolveContainedWorkspacePath(agentRoot, outRel);
    if (outAbs === videoAbs) {
      throw new Error("outputPath must differ from videoPath — the source video is kept as-is.");
    }
    await mkdir(dirname(outAbs), { recursive: true });

    const srt = buildSrt(input.captions, videoDur);
    // The SRT goes to a machine-named temp path: the `subtitles=` filter
    // parses its argument, so a user-influenced filename must never reach it.
    const tmp = mkdtempSync(join(tmpdir(), "agent-os-subs-"));
    try {
      const srtPath = join(tmp, "captions.srt");
      writeFileSync(srtPath, srt, "utf8");
      // Joined with `\,`: the filtergraph parser unescapes those back to the
      // commas libass expects — quote-free, so the string parses identically
      // no matter what invokes ffmpeg.
      const style = [
        `FontSize=${input.fontSize}`,
        "PrimaryColour=&H00FFFFFF",
        "OutlineColour=&H66000000",
        "BorderStyle=1",
        "Outline=2",
        "Shadow=1",
        "MarginV=28",
      ].join("\\,");
      await runFfmpeg(ffmpeg.path, [
        "-i", videoAbs,
        "-vf", `subtitles=filename=${srtPath}:force_style=${style}`,
        ...videoEncodeArgs(container),
        "-map", "0:v:0", "-map", "0:a?",
        // Copy the soundtrack only within the same container: a generated
        // clip's AAC cannot go into WebM, nor a recording's Opus into MP4.
        ...(container === videoContainerFor(input.videoPath) ? ["-c:a", "copy"] : audioEncodeArgs(container)),
        ...containerArgs(container),
        outAbs,
      ]);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }

    const videoPath = await uploadVideoForChat(outAbs, VIDEO_SUBTITLE_TOOL_ID);
    return {
      workspace_path: outRel,
      video_path: videoPath,
      captions_burned: input.captions.length,
      note: videoPath
        ? "The captioned video is displayed to the user in chat automatically — no need to paste the path or a link."
        : `The captioned video is saved at '${outRel}' but could not be uploaded for chat display.`,
    };
  },
});

type CaptionInput = { startSeconds: number; endSeconds?: number; text: string };

/**
 * Captions → SRT. Ends default to the next caption's start (capped at 5s),
 * clamp inside the clip, and zero/negative windows are dropped. Pure —
 * exported for the unit tests.
 */
export function buildSrt(captions: readonly CaptionInput[], videoDurationSeconds: number): string {
  const sorted = [...captions].sort((a, b) => a.startSeconds - b.startSeconds);
  const blocks: string[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const cap = sorted[i];
    if (!cap) continue;
    const start = Math.max(0, cap.startSeconds);
    if (start >= videoDurationSeconds) continue;
    const nextStart = sorted[i + 1]?.startSeconds ?? Number.POSITIVE_INFINITY;
    const end = Math.min(
      cap.endSeconds ?? Math.min(start + DEFAULT_CAPTION_SECONDS, nextStart),
      videoDurationSeconds,
    );
    if (end <= start) continue;
    const text = cap.text.replace(/[\u0000-\u001f\u007f]+/g, " ").trim();
    if (!text) continue;
    blocks.push(`${blocks.length + 1}\n${srtTime(start)} --> ${srtTime(end)}\n${text}\n`);
  }
  return blocks.join("\n");
}

function srtTime(seconds: number): string {
  const ms = Math.round(seconds * 1000);
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  const rem = ms % 1000;
  const pad = (v: number, w: number) => String(v).padStart(w, "0");
  return `${pad(h, 2)}:${pad(m, 2)}:${pad(s, 2)},${pad(rem, 3)}`;
}
