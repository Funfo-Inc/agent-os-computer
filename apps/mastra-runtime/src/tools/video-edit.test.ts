import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, before, beforeEach, test } from "node:test";

import { resolveFfmpeg } from "./browser-record";
import { parseMediaBanner, probeMedia, runFfmpeg } from "./media-common";
import { centreCropFilter, editOutputPath, videoEditTool } from "./video-edit";
import { videoMergeAudioTool } from "./video-merge-audio";
import { videoSubtitleTool } from "./video-subtitle";

// The pure helpers are tested everywhere; the actions run REAL ffmpeg on
// synthetic clips (lavfi test sources) when the box has it — the filtergraphs
// are the part most likely to break, and only ffmpeg can say whether they
// parse. Also covers the two post-production tools on a generated-style MP4
// (H.264 + AAC), which they used to reject by trying to put it in WebM.

const AGENT_SLUG = "video-agent";
const ffmpeg = resolveFfmpeg();
// `subtitles` needs libass. The agent computer image's Debian ffmpeg has it, but
// builds like Homebrew's `ffmpeg` leave it out, which says nothing about the tool.
const subtitleSkip = !ffmpeg
  ? "no ffmpeg on this box"
  : /^\s*\S+\s+subtitles\s/m.test(spawnSync(ffmpeg.path, ["-hide_banner", "-filters"], { encoding: "utf8" }).stdout ?? "")
    ? false
    : "this ffmpeg build has no subtitles filter (libass)";
const savedEnv: Record<string, string | undefined> = {};
let root: string;
let agentRoot: string;

type Execute = (input: unknown, context: unknown) => Promise<Record<string, unknown>>;
const context = { agent: { agentId: AGENT_SLUG } };
const edit = (input: unknown) => (videoEditTool.execute as unknown as Execute)(input, context);
const merge = (input: unknown) => (videoMergeAudioTool.execute as unknown as Execute)(input, context);
const subtitle = (input: unknown) => (videoSubtitleTool.execute as unknown as Execute)(input, context);
const probe = (rel: string) => probeMedia(ffmpeg!.path, join(agentRoot, rel));

/** A clip like Seedance returns: H.264 + AAC in MP4. */
async function makeClip(rel: string, opts: { size?: string; seconds?: number; audio?: boolean; webm?: boolean } = {}) {
  const { size = "320x180", seconds = 2, audio = true, webm = false } = opts;
  const args = ["-f", "lavfi", "-i", `testsrc=size=${size}:rate=24:duration=${seconds}`];
  if (audio) args.push("-f", "lavfi", "-i", `sine=frequency=440:duration=${seconds}`);
  args.push(
    ...(webm ? ["-c:v", "libvpx"] : ["-c:v", "libx264", "-pix_fmt", "yuv420p"]),
    ...(audio ? (webm ? ["-c:a", "libopus"] : ["-c:a", "aac"]) : []),
    "-shortest",
    join(agentRoot, rel),
  );
  await runFfmpeg(ffmpeg!.path, args);
}

before(() => {
  if (!ffmpeg) console.warn("[video-edit.test] no ffmpeg on this box — skipping the encode tests");
});

beforeEach(async () => {
  for (const key of ["MASTRA_ROOT", "TENANT_ID", "FUNFO_GATEWAY_SECRET", "APP_URL"]) savedEnv[key] = process.env[key];
  root = await mkdtemp(join(tmpdir(), "video-edit-test-"));
  agentRoot = join(root, "agents", AGENT_SLUG);
  await mkdir(join(agentRoot, "videos"), { recursive: true });
  process.env.MASTRA_ROOT = root;
  process.env.TENANT_ID = "t_test";
  process.env.FUNFO_GATEWAY_SECRET = "secret";
  delete process.env.APP_URL;
});

afterEach(() => {
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

// --- pure helpers ---------------------------------------------------------------

test("parseMediaBanner: size, fps, and streams from a real-looking banner", () => {
  const banner = `Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'shot.mp4':
  Duration: 00:00:05.04, start: 0.000000, bitrate: 2208 kb/s
  Stream #0:0[0x1](und): Video: h264 (High) (avc1 / 0x31637661), yuv420p(tv, bt709, progressive), 1280x720 [SAR 1:1 DAR 16:9], 2071 kb/s, 24 fps, 24 tbr, 12288 tbn (default)
  Stream #0:1[0x2](und): Audio: aac (LC) (mp4a / 0x6134706D), 48000 Hz, stereo, fltp, 128 kb/s (default)`;
  assert.deepEqual(parseMediaBanner(banner), {
    durationSeconds: 5.04,
    width: 1280,
    height: 720,
    fps: 24,
    hasVideo: true,
    hasAudio: true,
  });
});

test("parseMediaBanner: an audio file has no video and no size", () => {
  const info = parseMediaBanner(`  Duration: 00:00:03.00, bitrate: 128 kb/s
  Stream #0:0: Audio: mp3, 44100 Hz, stereo, fltp, 128 kb/s`);
  assert.equal(info.hasVideo, false);
  assert.equal(info.hasAudio, true);
  assert.equal(info.width, null);
});

test("editOutputPath: defaults beside the source; a requested path takes the format's extension", () => {
  assert.equal(editOutputPath(undefined, "videos/shot.mp4", "trimmed", "mp4"), "videos/shot-trimmed.mp4");
  assert.equal(editOutputPath("out/cut", "videos/shot.mp4", "x", "mp4"), "out/cut.mp4");
  assert.equal(editOutputPath("out/cut.webm", "videos/shot.mp4", "x", "gif"), "out/cut.gif");
  assert.equal(editOutputPath("out/v1.2-final", "videos/shot.mp4", "x", "mp4"), "out/v1.2-final.mp4");
});

test("centreCropFilter: even-sided crop expression for the target shape", () => {
  assert.equal(
    centreCropFilter("9:16"),
    "crop='trunc(if(gt(iw/ih,9/16),ih*9/16,iw)/2)*2':'trunc(if(gt(iw/ih,9/16),ih,iw/(9/16))/2)*2'",
  );
});

// --- real ffmpeg --------------------------------------------------------------------

test("trim keeps the requested seconds and re-encodes in the source's container", { skip: !ffmpeg }, async () => {
  await makeClip("videos/shot.mp4", { seconds: 4 });
  const result = await edit({ action: "trim", videoPath: "videos/shot.mp4", startSeconds: 1, endSeconds: 2.5 });
  assert.equal(result.workspace_path, "videos/shot-trimmed.mp4");
  const info = probe("videos/shot-trimmed.mp4");
  assert.ok(Math.abs(info.durationSeconds! - 1.5) < 0.15, `trimmed to ${info.durationSeconds}`);
  assert.equal(info.hasAudio, true);
});

test("concat joins mixed sizes, a silent clip, and a webm into one mp4 with sound", { skip: !ffmpeg }, async () => {
  await makeClip("videos/a.mp4", { size: "320x180", seconds: 2 });
  await makeClip("videos/b.mp4", { size: "180x320", seconds: 1, audio: false });
  await makeClip("videos/c.webm", { size: "320x180", seconds: 1, webm: true });
  const result = await edit({ action: "concat", videoPaths: ["videos/a.mp4", "videos/b.mp4", "videos/c.webm"] });
  assert.equal(result.workspace_path, "videos/a-joined.mp4");
  const info = probe("videos/a-joined.mp4");
  assert.equal(info.width, 320);
  assert.equal(info.height, 180);
  assert.equal(info.hasAudio, true);
  assert.ok(Math.abs(info.durationSeconds! - 4) < 0.3, `joined to ${info.durationSeconds}`);
});

test("extract_frame writes the last frame by default, and a timestamped one on request", { skip: !ffmpeg }, async () => {
  await makeClip("videos/shot.mp4");
  const last = await edit({ action: "extract_frame", videoPath: "videos/shot.mp4" });
  assert.equal(last.workspace_path, "videos/shot-last-frame.png");
  assert.equal(probe("videos/shot-last-frame.png").width, 320);
  const at = await edit({ action: "extract_frame", videoPath: "videos/shot.mp4", atSeconds: 0.5 });
  assert.equal(at.workspace_path, "videos/shot-frame-0.5s.png");
  await assert.rejects(edit({ action: "extract_frame", videoPath: "videos/shot.mp4", atSeconds: 9 }), /past the end/);
});

test("convert reframes 16:9 to 9:16, makes a silent webm, and a GIF", { skip: !ffmpeg }, async () => {
  await makeClip("videos/wide.mp4", { size: "640x360" });
  await edit({ action: "convert", videoPath: "videos/wide.mp4", aspectRatio: "9:16" });
  const tall = probe("videos/wide-9x16.mp4");
  assert.equal(tall.height, 360);
  assert.equal(tall.width, 202, "360 × 9/16 = 202.5, rounded down to even");

  await edit({ action: "convert", videoPath: "videos/wide.mp4", format: "webm", removeAudio: true, width: 320, outputPath: "videos/silent" });
  const silent = probe("videos/silent.webm");
  assert.equal(silent.hasAudio, false);
  assert.equal(silent.width, 320);

  const gif = await edit({ action: "convert", videoPath: "videos/wide.mp4", format: "gif", width: 200 });
  assert.equal(gif.workspace_path, "videos/wide-converted.gif");
  assert.equal(probe("videos/wide-converted.gif").width, 200);
});

test("an edit never overwrites its source", { skip: !ffmpeg }, async () => {
  await makeClip("videos/shot.mp4");
  await assert.rejects(
    edit({ action: "trim", videoPath: "videos/shot.mp4", endSeconds: 1, outputPath: "videos/shot.mp4" }),
    /must differ from the source/,
  );
});

test("video_merge_audio keeps a generated MP4's own sound under the new track, in MP4", { skip: !ffmpeg }, async () => {
  await makeClip("videos/shot.mp4", { seconds: 2 });
  await runFfmpeg(ffmpeg!.path, ["-f", "lavfi", "-i", "sine=frequency=880:duration=3", join(agentRoot, "music.wav")]);
  const result = await merge({ videoPath: "videos/shot.mp4", tracks: [{ audioPath: "music.wav", atSeconds: 0, volume: 0.3 }] });
  assert.equal(result.workspace_path, "videos/shot-narrated.mp4");
  const info = probe("videos/shot-narrated.mp4");
  assert.equal(info.hasAudio, true);
  // The 3 s track outruns the 2 s clip, so the last frame is held.
  assert.ok(info.durationSeconds! > 2.8, `held to ${info.durationSeconds}`);
});

test("video_subtitle burns captions into a generated MP4 without the WebM codec clash", { skip: subtitleSkip }, async () => {
  await makeClip("videos/shot.mp4", { seconds: 2 });
  const result = await subtitle({ videoPath: "videos/shot.mp4", captions: [{ startSeconds: 0, text: "こんにちは" }], fontSize: 24 });
  assert.equal(result.workspace_path, "videos/shot-subtitled.mp4");
  assert.equal(probe("videos/shot-subtitled.mp4").hasAudio, true);
});

test("the WebM recording flow is unchanged: webm in, webm out", { skip: !ffmpeg }, async () => {
  await makeClip("videos/rec.webm", { seconds: 2, audio: false, webm: true });
  await runFfmpeg(ffmpeg!.path, ["-f", "lavfi", "-i", "sine=frequency=440:duration=1", join(agentRoot, "voice.wav")]);
  const result = await merge({ videoPath: "videos/rec.webm", tracks: [{ audioPath: "voice.wav", atSeconds: 0.5 }] });
  assert.equal(result.workspace_path, "videos/rec-narrated.webm");
  assert.equal(probe("videos/rec-narrated.webm").hasAudio, true);
});
