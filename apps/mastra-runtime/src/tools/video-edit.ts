import { createTool } from "@mastra/core/tools";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, extname, join } from "node:path";
import { z } from "zod";

import { resolveFfmpeg } from "./browser-record.js";
import { resolveContainedWorkspacePath } from "./common.js";
import {
  audioEncodeArgs,
  containerArgs,
  extractFrame,
  probeMedia,
  runFfmpeg,
  uploadVideoForChat,
  videoContainerFor,
  videoEncodeArgs,
  type MediaInfo,
  type VideoContainer,
} from "./media-common.js";
import { resolveAgentRoot, resolveExisting } from "./video-merge-audio.js";

// Cut, join, reframe, and convert videos on the agent's own disk.
//
// The post-production the generator cannot do reliably and the shell can,
// packaged so the result displays in chat like every other clip: trim a take
// to its best seconds, join shots into one cut, take a still (a thumbnail, or
// the frame the next generated shot starts from), and convert — mp4/webm/gif,
// a centre-crop to another aspect ratio, a smaller width, a silent copy.
// Anything more exotic (speed ramps, overlays, colour) is ffmpeg on the
// agent computer's shell.

export const VIDEO_EDIT_TOOL_ID = "video_edit";

const MAX_VIDEO_BYTES = 256 * 1024 * 1024;
const MAX_CONCAT_CLIPS = 20;
export const CROP_ASPECT_RATIOS = ["16:9", "9:16", "1:1", "4:5", "4:3", "3:4", "21:9"] as const;

export const videoEditTool = createTool({
  id: VIDEO_EDIT_TOOL_ID,
  description:
    "Edit videos in the agent's own workspace with ffmpeg — the original is never modified, and each result is shown in chat automatically (never paste paths or links into your reply for that). Actions: `trim` (keep startSeconds–endSeconds of `videoPath`); `concat` (join `videoPaths` in order into one cut — clips of different sizes are letterboxed to the first clip's frame and silent clips get a silent track, so mixed sources join cleanly); `extract_frame` (save one frame of `videoPath` as a PNG — at `atSeconds`, or the LAST frame when omitted: pass that PNG, or the clip itself, as video_generate's `firstFrame` to continue the shot); `convert` (re-encode `videoPath` to `format` mp4/webm/gif, optionally centre-cropped to `aspectRatio` — e.g. 16:9 → 9:16 for reels — scaled to `width`, or with `removeAudio`). Results are .mp4 unless the source or `format` says otherwise. For narration/music use video_merge_audio; for captions, video_subtitle.",
  inputSchema: z.object({
    action: z.enum(["trim", "concat", "extract_frame", "convert"]),
    videoPath: z
      .string()
      .optional()
      .describe("Workspace-relative source video (trim, extract_frame, convert)."),
    videoPaths: z
      .array(z.string().min(1))
      .min(2)
      .max(MAX_CONCAT_CLIPS)
      .optional()
      .describe("Clips to join, in play order (concat; 2–20)."),
    startSeconds: z.number().min(0).optional().describe("trim: where the kept part starts (default 0)."),
    endSeconds: z.number().min(0).optional().describe("trim: where it ends (default: the end of the clip)."),
    atSeconds: z.number().min(0).optional().describe("extract_frame: the moment to capture; omit for the last frame."),
    format: z
      .enum(["mp4", "webm", "gif"])
      .optional()
      .describe("convert: output format (default mp4). GIF drops the sound and defaults to 480 px wide at 12 fps."),
    aspectRatio: z
      .enum(CROP_ASPECT_RATIOS)
      .optional()
      .describe("convert: centre-crop to this shape (keeps the middle of the frame — check the subject stays in it)."),
    width: z
      .number()
      .int()
      .min(64)
      .max(3840)
      .optional()
      .describe("convert: scale to this width in pixels, keeping the aspect ratio."),
    removeAudio: z.boolean().optional().describe("convert: drop the soundtrack (a silent copy for autoplay)."),
    outputPath: z
      .string()
      .optional()
      .describe("Workspace-relative output path. Defaults next to the source as '<name>-<action>.<ext>'."),
  }),
  outputSchema: z.object({
    // Workspace-relative path of the written file (video, GIF, or PNG frame).
    workspace_path: z.string(),
    // Chat serving path of a video/GIF result — null for a PNG frame or when
    // the display upload failed.
    video_path: z.string().nullable(),
    duration_seconds: z.number().nullable(),
    width: z.number().nullable(),
    height: z.number().nullable(),
    note: z.string(),
  }),
  execute: async (input, context) => {
    const ffmpeg = resolveFfmpeg();
    if (!ffmpeg) {
      throw new Error("Video editing is unavailable on this agent computer (no ffmpeg).");
    }
    const agentRoot = resolveAgentRoot(context, VIDEO_EDIT_TOOL_ID);

    if (input.action === "concat") {
      const paths = (input.videoPaths ?? []).map((p) => p.trim()).filter(Boolean);
      if (paths.length < 2) throw new Error('concat needs at least two clips in `videoPaths`.');
      const clips = paths.map((rel) => {
        const abs = resolveExisting(agentRoot, rel, MAX_VIDEO_BYTES, "video");
        return { rel, abs, info: requireVideo(probeMedia(ffmpeg.path, abs), rel) };
      });
      const outRel = editOutputPath(input.outputPath, paths[0]!, "joined", requestedContainer(input.outputPath, "mp4"));
      const outAbs = writableOutput(agentRoot, outRel, clips.map((c) => c.abs));
      await mkdir(dirname(outAbs), { recursive: true });
      await runFfmpeg(ffmpeg.path, concatArgs(clips, outAbs, videoContainerFor(outRel)));
      return await finishVideo(ffmpeg.path, outRel, outAbs, `Joined ${clips.length} clips.`);
    }

    const sourceRel = input.videoPath?.trim();
    if (!sourceRel) throw new Error(`${input.action} needs \`videoPath\`.`);
    const sourceAbs = resolveExisting(agentRoot, sourceRel, MAX_VIDEO_BYTES, "video");
    const info = requireVideo(probeMedia(ffmpeg.path, sourceAbs), sourceRel);

    if (input.action === "extract_frame") {
      const at = input.atSeconds;
      if (at !== undefined && info.durationSeconds !== null && at > info.durationSeconds) {
        throw new Error(`atSeconds ${at} is past the end of '${sourceRel}' (${info.durationSeconds.toFixed(2)} s).`);
      }
      const outRel = editOutputPath(input.outputPath, sourceRel, at === undefined ? "last-frame" : `frame-${at}s`, "png");
      const outAbs = writableOutput(agentRoot, outRel, [sourceAbs]);
      await mkdir(dirname(outAbs), { recursive: true });
      await extractFrame(ffmpeg.path, sourceAbs, outAbs, at ?? "last");
      return {
        workspace_path: outRel,
        video_path: null,
        duration_seconds: null,
        width: info.width,
        height: info.height,
        note: `Saved the ${at === undefined ? "last frame" : `frame at ${at} s`} as '${outRel}'. It is not shown in chat — use it as video_generate's firstFrame/lastFrame or as a thumbnail.`,
      };
    }

    if (input.action === "trim") {
      const start = input.startSeconds ?? 0;
      const end = input.endSeconds ?? info.durationSeconds ?? 0;
      if (!(end > start)) {
        throw new Error(`Nothing to keep: endSeconds (${end}) must be after startSeconds (${start}).`);
      }
      if (info.durationSeconds !== null && start >= info.durationSeconds) {
        throw new Error(`startSeconds ${start} is past the end of '${sourceRel}' (${info.durationSeconds.toFixed(2)} s).`);
      }
      const outRel = editOutputPath(
        input.outputPath,
        sourceRel,
        "trimmed",
        requestedContainer(input.outputPath, videoContainerFor(sourceRel)),
      );
      const outAbs = writableOutput(agentRoot, outRel, [sourceAbs]);
      const container = videoContainerFor(outRel);
      await mkdir(dirname(outAbs), { recursive: true });
      // Re-encoded rather than stream-copied: a copy can only cut on
      // keyframes, which drifts the cut by up to a couple of seconds.
      await runFfmpeg(ffmpeg.path, [
        "-ss", start.toFixed(3),
        "-i", sourceAbs,
        "-t", (end - start).toFixed(3),
        "-map", "0:v:0", "-map", "0:a?",
        ...videoEncodeArgs(container),
        ...audioEncodeArgs(container),
        ...containerArgs(container),
        outAbs,
      ]);
      return await finishVideo(ffmpeg.path, outRel, outAbs, `Kept ${start}–${end.toFixed(2)} s.`);
    }

    // convert
    const format = input.format ?? "mp4";
    const suffix = input.aspectRatio ? input.aspectRatio.replace(":", "x") : "converted";
    const outRel = editOutputPath(input.outputPath, sourceRel, suffix, format);
    const outAbs = writableOutput(agentRoot, outRel, [sourceAbs]);
    await mkdir(dirname(outAbs), { recursive: true });
    const filters: string[] = [];
    if (input.aspectRatio) filters.push(centreCropFilter(input.aspectRatio));
    if (format === "gif") {
      filters.push("fps=12", `scale=${input.width ?? 480}:-1:flags=lanczos`);
      await writeGif(ffmpeg.path, sourceAbs, filters, outAbs);
    } else {
      if (input.width) filters.push(`scale=${input.width}:-2`);
      await runFfmpeg(ffmpeg.path, [
        "-i", sourceAbs,
        ...(filters.length > 0 ? ["-vf", filters.join(",")] : []),
        "-map", "0:v:0",
        ...(input.removeAudio ? ["-an"] : ["-map", "0:a?", ...audioEncodeArgs(format)]),
        ...videoEncodeArgs(format),
        ...containerArgs(format),
        outAbs,
      ]);
    }
    const what = [
      input.aspectRatio ? `cropped to ${input.aspectRatio}` : null,
      input.width || format === "gif" ? `${input.width ?? 480} px wide` : null,
      input.removeAudio && format !== "gif" ? "without sound" : null,
    ].filter(Boolean);
    return await finishVideo(ffmpeg.path, outRel, outAbs, `Converted to ${format}${what.length ? ` (${what.join(", ")})` : ""}.`);
  },
});

function requireVideo(info: MediaInfo, rel: string): MediaInfo {
  if (!info.hasVideo || !info.durationSeconds) {
    throw new Error(`'${rel}' does not look like a readable video file.`);
  }
  return info;
}

/** Resolve the output and refuse to overwrite any input. */
function writableOutput(agentRoot: string, outRel: string, inputs: string[]): string {
  const outAbs = resolveContainedWorkspacePath(agentRoot, outRel);
  if (inputs.includes(outAbs)) {
    throw new Error("outputPath must differ from the source — the original is kept as-is.");
  }
  return outAbs;
}

/**
 * The output path: a requested one keeps its name and gets the format's
 * extension (replacing a different media extension); the default is
 * `<stem>-<suffix>.<ext>` next to the source.
 */
export function editOutputPath(
  requested: string | undefined,
  sourceRel: string,
  suffix: string,
  ext: "mp4" | "webm" | "gif" | "png",
): string {
  if (requested && requested.trim()) {
    const rel = requested.trim().split("\\").join("/");
    const current = extname(rel).toLowerCase();
    if (current === `.${ext}`) return rel;
    const stem = /^\.(mp4|webm|gif|png|mov|m4v|jpg|jpeg)$/.test(current) ? rel.slice(0, -current.length) : rel;
    return `${stem}.${ext}`;
  }
  const stem = sourceRel.trim().split("\\").join("/").replace(/\.[a-z0-9]+$/i, "");
  return `${stem}-${suffix}.${ext}`;
}

/** A requested `.mp4` / `.webm` picks the container; anything else keeps the fallback. */
function requestedContainer(requested: string | undefined, fallback: VideoContainer): VideoContainer {
  const ext = extname(requested?.trim() ?? "").toLowerCase();
  return ext === ".webm" ? "webm" : ext === ".mp4" ? "mp4" : fallback;
}

/**
 * Centre-crop to `w:h`: keep the full height and trim the sides when the
 * source is wider than the target, else keep the width and trim top and
 * bottom. Both sides rounded down to even numbers, which H.264 requires.
 */
export function centreCropFilter(aspect: string): string {
  const [w, h] = aspect.split(":").map(Number) as [number, number];
  const r = `${w}/${h}`;
  return `crop='trunc(if(gt(iw/ih,${r}),ih*${r},iw)/2)*2':'trunc(if(gt(iw/ih,${r}),ih,iw/(${r}))/2)*2'`;
}

/**
 * A GIF in two passes: the palette to a file, then the frames through it.
 * The one-pass `split → palettegen / paletteuse` graph holds EVERY frame in
 * memory until the palette is ready (1.6 GB for a minute at 1280 px), which
 * can take the whole agent computer down; two decodes keep memory flat
 * whatever the length, with the same global palette.
 */
async function writeGif(ffmpegPath: string, sourceAbs: string, filters: string[], outAbs: string): Promise<void> {
  const scratch = await mkdtemp(join(tmpdir(), "video-edit-"));
  try {
    const palette = join(scratch, "palette.png");
    await runFfmpeg(ffmpegPath, gifPaletteArgs(sourceAbs, filters, palette));
    await runFfmpeg(ffmpegPath, gifEncodeArgs(sourceAbs, palette, filters, outAbs));
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

export function gifPaletteArgs(sourceAbs: string, filters: string[], paletteAbs: string): string[] {
  return ["-i", sourceAbs, "-vf", `${filters.join(",")},palettegen`, "-frames:v", "1", "-update", "1", paletteAbs];
}

export function gifEncodeArgs(sourceAbs: string, paletteAbs: string, filters: string[], outAbs: string): string[] {
  return [
    "-i", sourceAbs,
    "-i", paletteAbs,
    "-filter_complex", `[0:v]${filters.join(",")}[x];[x][1:v]paletteuse`,
    "-an",
    outAbs,
  ];
}

/**
 * One filtergraph that makes mixed clips joinable: every clip is scaled and
 * letterboxed to the first clip's even-sided frame at its frame rate, every
 * soundtrack resampled to 48 kHz stereo, and a clip with no sound gets a
 * silent track of its own length — concat needs the same streams from every
 * segment. A cut where no clip has sound stays silent.
 */
export function concatArgs(
  clips: Array<{ abs: string; info: MediaInfo }>,
  outAbs: string,
  container: VideoContainer,
): string[] {
  const first = clips[0]!.info;
  const width = Math.floor((first.width ?? 1280) / 2) * 2;
  const height = Math.floor((first.height ?? 720) / 2) * 2;
  const fps = first.fps && first.fps <= 60 ? Number(first.fps.toFixed(3)) : 30;
  const withAudio = clips.some((c) => c.info.hasAudio);

  const args: string[] = [];
  for (const clip of clips) args.push("-i", clip.abs);
  const filters: string[] = [];
  const segments: string[] = [];
  let silentIndex = clips.length;
  clips.forEach((clip, i) => {
    filters.push(
      `[${i}:v]scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,fps=${fps},format=yuv420p[v${i}]`,
    );
    segments.push(`[v${i}]`);
    if (!withAudio) return;
    if (clip.info.hasAudio) {
      filters.push(`[${i}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[a${i}]`);
    } else {
      args.push("-f", "lavfi", "-t", (clip.info.durationSeconds ?? 0).toFixed(3), "-i", "anullsrc=r=48000:cl=stereo");
      filters.push(`[${silentIndex}:a]aformat=sample_fmts=fltp:channel_layouts=stereo[a${i}]`);
      silentIndex += 1;
    }
    segments.push(`[a${i}]`);
  });
  filters.push(`${segments.join("")}concat=n=${clips.length}:v=1:a=${withAudio ? 1 : 0}[vout]${withAudio ? "[aout]" : ""}`);
  args.push(
    "-filter_complex", filters.join(";"),
    "-map", "[vout]",
    ...(withAudio ? ["-map", "[aout]", ...audioEncodeArgs(container)] : []),
    ...videoEncodeArgs(container),
    ...containerArgs(container),
    outAbs,
  );
  return args;
}

async function finishVideo(ffmpegPath: string, outRel: string, outAbs: string, summary: string) {
  const info = probeMedia(ffmpegPath, outAbs);
  const videoPath = await uploadVideoForChat(outAbs, VIDEO_EDIT_TOOL_ID);
  return {
    workspace_path: outRel,
    video_path: videoPath,
    duration_seconds: info.durationSeconds !== null ? Math.round(info.durationSeconds * 100) / 100 : null,
    width: info.width,
    height: info.height,
    note: videoPath
      ? `${summary} The result is displayed to the user in chat automatically — no need to paste the path or a link.`
      : `${summary} Saved at '${outRel}' but it could not be uploaded for chat display — share it with drive_upload.`,
  };
}
