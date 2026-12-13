import { execFile, spawn } from "node:child_process";
import { mkdtemp, open, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { promisify } from "node:util";

import { XApiError, type FetchLike, type XCredentials, xRequest } from "./x-api.js";

/**
 * Video for `x_post` and `x_dm_send`.
 *
 * X takes video only through its chunked upload (INIT → APPEND segments →
 * FINALIZE, then STATUS until X has processed it), and only in the shape it
 * can play: MP4/MOV, H.264 with yuv420p colour, at most 60 fps, AAC-LC mono
 * or stereo audio, an aspect ratio between 1:3 and 3:1. A clip someone
 * attaches in chat often isn't that (an iPhone records HEVC; a browser
 * recording is WebM), so the tool converts it on the agent computer first —
 * ffmpeg is in the image — and copies whatever already fits, so a compliant
 * MP4 goes up untouched. (docs.x.com/x-api/media/quickstart/best-practices)
 *
 * The file is read from disk one segment at a time, never whole: X allows
 * videos far bigger than an agent computer's memory.
 */

const execFileAsync = promisify(execFile);

export type XVideoUse = "post" | "dm";

/** What `video` accepts. X itself takes MP4 and MOV; WebM (browser recordings) is converted to MP4. */
export const X_VIDEO_TYPES: Record<string, string> = {
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
};
const X_NATIVE_EXTENSIONS = new Set([".mp4", ".m4v", ".mov"]);

export const X_VIDEO_MIN_SECONDS = 0.5;
const MB = 1000 * 1000;
/**
 * Agent OS's own ceiling. X takes post video up to 8 GB (16 GB with Premium),
 * but sending more than this from an agent computer takes too long for one
 * tool call — and chat attachments stop at 150 MB anyway.
 */
export const X_VIDEO_MAX_BYTES = 1000 * MB;

type Limit = { seconds: number; bytes: number };
/** X's caps per use, for an account without and with X Premium (bytes capped at ours). */
export const X_VIDEO_LIMITS: Record<XVideoUse, { standard: Limit; premium: Limit }> = {
  post: {
    standard: { seconds: 20 * 60, bytes: X_VIDEO_MAX_BYTES },
    premium: { seconds: 125 * 60, bytes: X_VIDEO_MAX_BYTES },
  },
  dm: {
    standard: { seconds: 140, bytes: 512 * MB },
    premium: { seconds: 10 * 60, bytes: X_VIDEO_MAX_BYTES },
  },
};

/** X's APPEND takes up to 5 MB per segment (8 MB hard); 4 MiB stays clear of both. */
export const X_UPLOAD_SEGMENT_BYTES = 4 * 1024 * 1024;
const APPEND_ATTEMPTS = 3;
const PROCESSING_MAX_WAIT_MS = 10 * 60_000;
const CONVERT_TIMEOUT_MS = 10 * 60_000;
const MAX_LONG_SIDE = 1920;
const MAX_FPS = 60;

// --- probe ------------------------------------------------------------------------

export type XVideoProbe = {
  durationSeconds: number | null;
  /** The ffprobe index of the picture stream (not a cover image). */
  videoStreamIndex: number | null;
  videoCodec: string | null;
  /** As displayed: rotation metadata already applied. */
  width: number | null;
  height: number | null;
  pixelFormat: string | null;
  fps: number | null;
  fieldOrder: string | null;
  audioCodec: string | null;
  audioProfile: string | null;
  audioChannels: number | null;
};

type FfprobeStream = {
  index?: number;
  codec_type?: string;
  codec_name?: string;
  profile?: string;
  pix_fmt?: string;
  width?: number;
  height?: number;
  avg_frame_rate?: string;
  r_frame_rate?: string;
  field_order?: string;
  channels?: number;
  disposition?: { attached_pic?: number };
  tags?: { rotate?: string };
  side_data_list?: Array<{ rotation?: number }>;
};

function frameRate(value: string | undefined): number | null {
  if (!value) return null;
  const [n, d] = value.split("/").map(Number);
  if (n === undefined || !Number.isFinite(n)) return null;
  const rate = d !== undefined && Number.isFinite(d) && d !== 0 ? n / d : d === 0 ? 0 : n;
  return rate > 0 ? rate : null;
}

/** Pure parser behind `probeXVideo` (ffprobe's JSON) — exported for the tests. */
export function parseXVideoProbe(json: string): XVideoProbe | null {
  let parsed: { streams?: FfprobeStream[]; format?: { duration?: string } };
  try {
    parsed = JSON.parse(json) as typeof parsed;
  } catch {
    return null;
  }
  const streams = parsed.streams ?? [];
  const video = streams.find((s) => s.codec_type === "video" && s.disposition?.attached_pic !== 1);
  const audio = streams.find((s) => s.codec_type === "audio");
  const duration = Number(parsed.format?.duration);
  const rotation = Math.abs(
    Number(video?.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? video?.tags?.rotate ?? 0),
  );
  const sideways = rotation % 180 === 90;
  const width = video?.width || null;
  const height = video?.height || null;
  return {
    durationSeconds: Number.isFinite(duration) && duration > 0 ? duration : null,
    videoStreamIndex: video?.index ?? null,
    videoCodec: video?.codec_name ?? null,
    width: sideways ? height : width,
    height: sideways ? width : height,
    pixelFormat: video?.pix_fmt ?? null,
    fps: frameRate(video?.avg_frame_rate) ?? frameRate(video?.r_frame_rate),
    fieldOrder: video?.field_order ?? null,
    audioCodec: audio?.codec_name ?? null,
    audioProfile: audio?.profile ?? null,
    audioChannels: audio?.channels ?? null,
  };
}

/** Read a video's streams with ffprobe (in the agent computer image). Null when it can't. */
export async function probeXVideo(absPath: string): Promise<XVideoProbe | null> {
  try {
    const { stdout } = await execFileAsync(
      "ffprobe",
      [
        "-v",
        "error",
        "-show_entries",
        "stream=index,codec_type,codec_name,profile,pix_fmt,width,height,avg_frame_rate,r_frame_rate,field_order,channels:stream_disposition=attached_pic:stream_side_data=rotation:stream_tags=rotate:format=duration",
        "-of",
        "json",
        absPath,
      ],
      { timeout: 20_000, maxBuffer: 4 * 1024 * 1024 },
    );
    return parseXVideoProbe(stdout);
  } catch {
    return null;
  }
}

// --- plan -------------------------------------------------------------------------

export type XVideoConversion = {
  video: "copy" | "encode";
  audio: "copy" | "encode" | "none";
  /** `-vf` filters, in order, when the picture is re-encoded. */
  filters: string[];
  /** What changes, in words the agent can pass on ("HEVC (H.265) video → H.264"). */
  reasons: string[];
};

const CODEC_LABELS: Record<string, string> = {
  hevc: "HEVC (H.265)",
  h265: "HEVC (H.265)",
  vp8: "VP8",
  vp9: "VP9",
  av1: "AV1",
  prores: "ProRes",
  mpeg4: "MPEG-4",
  mjpeg: "Motion JPEG",
  opus: "Opus",
  vorbis: "Vorbis",
  mp3: "MP3",
  pcm_s16le: "PCM",
  ac3: "AC-3",
  eac3: "E-AC-3",
  flac: "FLAC",
};

function codecLabel(codec: string): string {
  return CODEC_LABELS[codec] ?? codec.toUpperCase();
}

function even(value: number): number {
  return Math.max(2, Math.round(value / 2) * 2);
}

/**
 * Whether a probed video can go to X as it is, needs converting (and how), or
 * can't go at all. Pure — exported for the tests. `problem` reads after the
 * file's name: "`clip.mp4` has no picture …".
 */
export function planXVideo(
  probe: XVideoProbe,
  extension: string,
): { problem: string } | { conversion: XVideoConversion | null } {
  if (!probe.videoCodec) return { problem: "has no picture: X takes video files with a video track" };
  const { width, height } = probe;
  if (width && height) {
    if (width < 32 || height < 32) return { problem: `is only ${width}×${height}; X needs at least 32×32` };
    const ratio = width / height;
    if (ratio > 3 || ratio < 1 / 3) {
      return { problem: `is ${width}×${height}; X takes videos between 1:3 and 3:1, so crop it first` };
    }
  }

  const reasons: string[] = [];
  const filters: string[] = [];
  let encode = false;
  if (probe.videoCodec !== "h264") {
    encode = true;
    reasons.push(`${codecLabel(probe.videoCodec)} video → H.264`);
  }
  if (probe.pixelFormat && probe.pixelFormat !== "yuv420p" && probe.pixelFormat !== "yuvj420p") {
    encode = true;
    reasons.push(`${probe.pixelFormat} colour → yuv420p`);
  }
  if (probe.fieldOrder && probe.fieldOrder !== "progressive" && probe.fieldOrder !== "unknown") {
    encode = true;
    filters.push("yadif");
    reasons.push("interlaced → progressive");
  }
  if (probe.fps && probe.fps > MAX_FPS + 0.5) {
    encode = true;
    filters.push(`fps=${MAX_FPS}`);
    reasons.push(`${Math.round(probe.fps)} fps → ${MAX_FPS} fps`);
  }
  if (width && height && Math.max(width, height) > MAX_LONG_SIDE) {
    encode = true;
    const scale = MAX_LONG_SIDE / Math.max(width, height);
    const w = even(width * scale);
    const h = even(height * scale);
    filters.push(`scale=${w}:${h}`);
    reasons.push(`${width}×${height} → ${w}×${h}`);
  }

  let audio: XVideoConversion["audio"] = "none";
  if (probe.audioCodec) {
    const heAac = probe.audioCodec === "aac" && /\bHE\b|HE-AAC/i.test(probe.audioProfile ?? "");
    const channels = probe.audioChannels ?? 2;
    if (probe.audioCodec !== "aac") reasons.push(`${codecLabel(probe.audioCodec)} audio → AAC`);
    else if (heAac) reasons.push("HE-AAC audio → AAC-LC");
    if (channels > 2) reasons.push(`${channels}-channel audio → stereo`);
    audio = probe.audioCodec === "aac" && !heAac && channels <= 2 ? "copy" : "encode";
  }

  const native = X_NATIVE_EXTENSIONS.has(extension);
  if (!encode && audio !== "encode" && native) return { conversion: null };
  if (!native) reasons.unshift(`${extension.replace(/^\./, "").toUpperCase() || "this file"} → MP4`);
  return { conversion: { video: encode ? "encode" : "copy", audio, filters, reasons } };
}

function clock(seconds: number): string {
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}

function megabytes(bytes: number): string {
  return `${Math.round(bytes / MB).toLocaleString("en-US")} MB`;
}

/**
 * Why a video this long and this big can't go out, or null. Pure — exported
 * for the tests. `premium: null` means "not looked up": the standard caps
 * apply and nothing is said about Premium yet.
 */
export function xVideoLimitProblem(
  seconds: number | null,
  bytes: number,
  use: XVideoUse,
  premium: boolean | null,
): string | null {
  const caps = X_VIDEO_LIMITS[use];
  const limit = premium ? caps.premium : caps.standard;
  const where = use === "post" ? "a post" : "a DM";
  if (seconds !== null && seconds < X_VIDEO_MIN_SECONDS) return "is shorter than half a second; X needs at least 0.5 seconds";
  if (seconds !== null && seconds > limit.seconds) {
    const premiumNote =
      premium === false && seconds <= caps.premium.seconds
        ? ` (${clock(caps.premium.seconds)} with X Premium, which this account doesn't have)`
        : "";
    return `is ${clock(seconds)} long; X takes video in ${where} up to ${clock(limit.seconds)}${premiumNote}. Shorten the clip first`;
  }
  if (bytes > limit.bytes) {
    const premiumNote =
      premium === false && bytes <= caps.premium.bytes
        ? ` (${megabytes(caps.premium.bytes)} with X Premium, which this account doesn't have)`
        : "";
    return `is ${megabytes(bytes)}; video in ${where} can be up to ${megabytes(limit.bytes)}${premiumNote}. Shorten it or lower its resolution first`;
  }
  return null;
}

/** ffmpeg arguments that turn `input` into an MP4 X accepts, copying what already fits. Pure. */
export function xConversionArgs(input: string, output: string, conversion: XVideoConversion, videoStreamIndex: number | null): string[] {
  const video =
    conversion.video === "copy"
      ? ["-c:v", "copy"]
      : [
          "-c:v", "libx264", "-profile:v", "high", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p",
          ...(conversion.filters.length > 0 ? ["-vf", conversion.filters.join(",")] : []),
        ];
  const audio =
    conversion.audio === "none"
      ? ["-an"]
      : conversion.audio === "copy"
        ? ["-c:a", "copy"]
        : ["-c:a", "aac", "-b:a", "128k", "-ac", "2"];
  return [
    "-hide_banner", "-loglevel", "error", "-y",
    "-i", input,
    // The picture stream by index, so a cover image is never taken for it.
    "-map", videoStreamIndex === null ? "0:v:0" : `0:${videoStreamIndex}`,
    "-map", "0:a:0?",
    ...video,
    ...audio,
    "-movflags", "+faststart",
    output,
  ];
}

function runConversion(args: readonly string[]): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const child = spawn("ffmpeg", args, {
      stdio: ["ignore", "ignore", "pipe"],
      timeout: CONVERT_TIMEOUT_MS,
      killSignal: "SIGKILL",
    });
    let stderr = "";
    child.stderr.on("data", (chunk: Buffer) => {
      stderr = `${stderr}${chunk.toString()}`.slice(-2000);
    });
    child.on("error", reject);
    child.on("close", (code, signal) => {
      if (code === 0) resolve();
      else if (signal) reject(new Error(`converting it took longer than ${CONVERT_TIMEOUT_MS / 60_000} minutes`));
      else reject(new Error(stderr.trim().split("\n").slice(-3).join(" ").slice(0, 300) || `ffmpeg exited with ${code}`));
    });
  });
}

// --- test hooks -------------------------------------------------------------------

let probeFn: (absPath: string) => Promise<XVideoProbe | null> = probeXVideo;
let convertFn: (args: readonly string[]) => Promise<void> = runConversion;
let pauseFn: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let nowFn: () => number = () => Date.now();

/** Tests swap ffprobe, ffmpeg and the waits for fakes. */
export function setXMediaTestHooks(
  hooks: {
    probe?: (absPath: string) => Promise<XVideoProbe | null>;
    convert?: (args: readonly string[]) => Promise<void>;
    pause?: (ms: number) => Promise<void>;
    now?: () => number;
  } | null,
): void {
  probeFn = hooks?.probe ?? probeXVideo;
  convertFn = hooks?.convert ?? runConversion;
  pauseFn = hooks?.pause ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  nowFn = hooks?.now ?? (() => Date.now());
}

// --- prepare ----------------------------------------------------------------------

/** A video file ready to upload. */
export type XVideoFile = { path: string; size: number; mime: string };

export type PreparedXVideo = XVideoFile & {
  seconds: number | null;
  /** What was converted, empty when the file went as it was. */
  converted: string[];
  /** Removes the converted copy, if one was made. */
  cleanup: () => Promise<void>;
};

/**
 * Check a workspace video against X's rules and convert it when X couldn't
 * play it. X Premium is looked up (`isPremium`, one paid account read) only
 * when the clip is over the standard caps. Throws a sentence naming the file
 * when it can't go out.
 */
export async function prepareXVideo(
  source: { abs: string; rel: string; size: number },
  use: XVideoUse,
  isPremium: () => Promise<boolean>,
): Promise<PreparedXVideo> {
  const extension = extname(source.rel).toLowerCase();
  const probe = await probeFn(source.abs);
  if (!probe) {
    throw new Error(`Couldn't read \`${source.rel}\` as a video. Check that it's a complete MP4, MOV or WebM file.`);
  }
  const plan = planXVideo(probe, extension);
  if ("problem" in plan) throw new Error(`\`${source.rel}\` ${plan.problem}.`);

  let premium: boolean | null = null;
  const checkLimits = async (bytes: number) => {
    if (!xVideoLimitProblem(probe.durationSeconds, bytes, use, null)) return;
    premium ??= await isPremium();
    const problem = xVideoLimitProblem(probe.durationSeconds, bytes, use, premium);
    if (problem) throw new Error(`\`${source.rel}\` ${problem}.`);
  };
  await checkLimits(source.size);

  if (!plan.conversion) {
    return {
      path: source.abs,
      size: source.size,
      mime: X_VIDEO_TYPES[extension] ?? "video/mp4",
      seconds: probe.durationSeconds,
      converted: [],
      cleanup: async () => {},
    };
  }

  const dir = await mkdtemp(join(tmpdir(), "x-video-"));
  const cleanup = () => rm(dir, { recursive: true, force: true });
  const output = join(dir, "video.mp4");
  try {
    try {
      await convertFn(xConversionArgs(source.abs, output, plan.conversion, probe.videoStreamIndex));
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(
        `\`${source.rel}\` needed converting for X (${plan.conversion.reasons.join(", ")}) and that failed: ${reason}. Nothing was posted.`,
      );
    }
    const info = await stat(output);
    await checkLimits(info.size);
    return {
      path: output,
      size: info.size,
      mime: "video/mp4",
      seconds: probe.durationSeconds,
      converted: plan.conversion.reasons,
      cleanup,
    };
  } catch (error) {
    await cleanup();
    throw error;
  }
}

// --- upload -----------------------------------------------------------------------

type ProcessingInfo = {
  state?: string;
  check_after_secs?: number;
  error?: { code?: number; name?: string; message?: string };
};

type MediaBody = { data?: { id?: string; processing_info?: ProcessingInfo } };

function retryable(error: unknown): boolean {
  return error instanceof XApiError && (error.status === 0 || error.status >= 500);
}

async function appendSegment(
  credentials: XCredentials,
  mediaId: string,
  index: number,
  bytes: Uint8Array<ArrayBuffer>,
  fetchImpl?: FetchLike,
): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    const form = new FormData();
    form.append("segment_index", String(index));
    form.append("media", new Blob([bytes], { type: "application/octet-stream" }), `segment-${index}`);
    try {
      await xRequest(credentials, { method: "POST", path: `/2/media/upload/${mediaId}/append`, form }, fetchImpl);
      return;
    } catch (error) {
      // A segment is re-sendable under the same index; nothing is public yet.
      if (!retryable(error) || attempt >= APPEND_ATTEMPTS) throw error;
      await pauseFn(1000 * attempt);
    }
  }
}

async function waitForProcessing(
  credentials: XCredentials,
  mediaId: string,
  first: ProcessingInfo | undefined,
  fetchImpl?: FetchLike,
): Promise<void> {
  const deadline = nowFn() + PROCESSING_MAX_WAIT_MS;
  let info = first;
  while (info && info.state !== "succeeded") {
    if (info.state === "failed") {
      const why = info.error?.message || info.error?.name || "it gave no reason";
      throw new Error(`X couldn't process the video: ${why}. Nothing was posted.`);
    }
    if (nowFn() > deadline) {
      throw new Error(
        `X was still processing the video after ${PROCESSING_MAX_WAIT_MS / 60_000} minutes, so nothing was posted. Try again later, or with a shorter clip.`,
      );
    }
    await pauseFn(Math.min(30, Math.max(1, info.check_after_secs ?? 2)) * 1000);
    try {
      const status = await xRequest<MediaBody>(
        credentials,
        { method: "GET", path: "/2/media/upload", query: { command: "STATUS", media_id: mediaId } },
        fetchImpl,
      );
      info = status.data?.processing_info;
    } catch (error) {
      if (!retryable(error)) throw error;
      // A dropped status read: ask again on the next turn of the loop.
    }
  }
}

/**
 * Upload one video with X's chunked upload and wait until X has processed it.
 * Returns the media id to attach. Nothing is public until a post or DM uses
 * the id, so every failure here means nothing went out.
 */
export async function uploadXVideo(
  credentials: XCredentials,
  file: XVideoFile,
  category: "tweet_video" | "dm_video",
  fetchImpl?: FetchLike,
): Promise<string> {
  try {
    const init = await xRequest<MediaBody>(
      credentials,
      {
        method: "POST",
        path: "/2/media/upload/initialize",
        json: { media_type: file.mime, total_bytes: file.size, media_category: category },
      },
      fetchImpl,
    );
    const mediaId = init.data?.id;
    if (!mediaId) throw new Error("X started the video upload but returned no media id. Nothing was posted.");

    const handle = await open(file.path, "r");
    try {
      for (let index = 0, offset = 0; offset < file.size; index += 1, offset += X_UPLOAD_SEGMENT_BYTES) {
        const length = Math.min(X_UPLOAD_SEGMENT_BYTES, file.size - offset);
        const segment = new Uint8Array(length);
        const { bytesRead } = await handle.read(segment, 0, length, offset);
        if (bytesRead !== length) throw new Error("The video file changed while it was uploading. Nothing was posted.");
        await appendSegment(credentials, mediaId, index, segment, fetchImpl);
      }
    } finally {
      await handle.close();
    }

    const finalized = await xRequest<MediaBody>(
      credentials,
      { method: "POST", path: `/2/media/upload/${mediaId}/finalize` },
      fetchImpl,
    );
    await waitForProcessing(credentials, mediaId, finalized.data?.processing_info, fetchImpl);
    return mediaId;
  } catch (error) {
    // xRequest's "may or may not have gone through" is about posts; an upload
    // that didn't finish published nothing.
    if (error instanceof XApiError && error.status === 0) {
      throw new XApiError(
        0,
        `The video upload to X didn't finish (${error.detail}). Nothing was posted, so it's safe to try again.`,
        error.detail,
      );
    }
    throw error;
  }
}
