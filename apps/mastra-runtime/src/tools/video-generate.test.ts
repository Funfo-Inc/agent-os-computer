import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";

import { resolveFfmpeg } from "./browser-record";
import { probeMedia, runFfmpeg } from "./media-common";
import {
  assertFrameShape,
  describeBytePlusFailure,
  describeJobFailure,
  estimateCostUsd,
  outputPath,
  setVideoPollingForTest,
  videoGenerateTool,
} from "./video-generate";

// Exercises the tool the way the agentic loop calls it, with `fetch` mocked
// for BytePlus, its storage, and the control plane (the image tool's seam),
// so the suite stays offline while covering what matters: the key gate, the
// task request each route produces, the poll → download → workspace path,
// the pending hand-back, and that every rejection reads as an instruction.
// The request and response shapes are BytePlus's documented ones; no test
// here has met the live service.

const AGENT_SLUG = "video-agent";
const MP4_BYTES = Buffer.from("000000186674797069736f6d0000020069736f6d69736f32", "hex");
const PNG_BYTES = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
const JOB_ID = "cgt-20261113103012-x7k2p";
const TASKS_API = "https://ark.ap-southeast.bytepluses.com/api/v3/contents/generations/tasks";
const VIDEO_URL =
  "https://ark-content-generation-ap-southeast-1.tos-ap-southeast-1.volces.com/seedance-2-5/clip.mp4?X-Tos-Signature=abc";
/** A 40×30 JPEG stored on its side, tagged to be shown rotated: a phone's portrait photo, 30×40 on screen. */
const ROTATED_JPEG = Buffer.from(
  "/9j/4AAQSkZJRgABAQAAAQABAAD/4QAiRXhpZgAATU0AKgAAAAgAAQESAAMAAAABAAYAAAAAAAD/2wBDABQODxIPDRQSEBIXFRQYHjIhHhwcHj0sLiQySUBMS0dARkVQWnNiUFVtVkVGZIhlbXd7gYKBTmCNl4x9lnN+gXz/2wBDARUXFx4aHjshITt8U0ZTfHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHz/wAARCAAeACgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDKooorzz7AKKKKACiiigAooooAKKKKACiiigD/2Q==",
  "base64",
);
const PUBLIC_LINK = (n: number) => `https://app.test/api/channel-media/t/2026-11/${n}.png?exp=1&sig=x`;

let root: string;
let agentRoot: string;
const savedEnv: Record<string, string | undefined> = {};
const realFetch = globalThis.fetch;
let calls: { url: string; method: string; body: unknown; headers: Record<string, string> }[] = [];

type ToolResult = {
  status: "completed" | "pending";
  job_id: string;
  workspace_path: string | null;
  video_path: string | null;
  mode: string | null;
  duration_seconds: number | null;
  resolution: string | null;
  aspect_ratio: string | null;
  tokens: number | null;
  estimated_cost_usd: number | null;
  note: string;
};

function contextFor(slug: string | null) {
  return {
    agent: slug ? { agentId: slug } : undefined,
    requestContext: { get: () => undefined },
  } as never;
}

async function run(input: unknown, slug: string | null = AGENT_SLUG): Promise<ToolResult> {
  const execute = videoGenerateTool.execute as unknown as (input: unknown, context: unknown) => Promise<ToolResult>;
  return execute(input, contextFor(slug));
}

type Script = {
  submit?: Response;
  /** Task states returned by successive polls; the last one repeats. A number is an HTTP error status. */
  polls?: Array<Record<string, unknown> | number>;
  download?: Response;
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

/** A finished task, as BytePlus's get-task reference shows one. */
function succeeded(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: JOB_ID,
    model: "dreamina-seedance-2-5-260628",
    status: "succeeded",
    content: { video_url: VIDEO_URL },
    usage: { completion_tokens: 108_000, total_tokens: 108_000 },
    resolution: "720p",
    ratio: "16:9",
    duration: 5,
    framespersecond: 24,
    ...extra,
  };
}

/** One fetch mock for BytePlus + its storage + the control plane's channel-media presign + the R2 PUT. */
function mockServices(script: Script = {}) {
  const polls = script.polls ?? [succeeded()];
  let pollCount = 0;
  let mediaCount = 0;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const raw = init?.body;
    let body: unknown = raw;
    if (typeof raw === "string") {
      try {
        body = JSON.parse(raw);
      } catch {
        body = raw;
      }
    }
    calls.push({ url, method, body, headers });
    if (url === TASKS_API && method === "POST") return script.submit ?? json({ id: JOB_ID });
    if (url === `${TASKS_API}/${JOB_ID}`) {
      const next = polls[Math.min(pollCount, polls.length - 1)]!;
      pollCount += 1;
      return typeof next === "number"
        ? json({ error: { code: "InternalServiceError", message: "upstream hiccup" } }, next)
        : json(next);
    }
    if (url === VIDEO_URL) {
      return script.download ?? new Response(MP4_BYTES, { status: 200, headers: { "Content-Type": "video/mp4" } });
    }
    if (url === "https://app.test/api/runtime/channel-media") {
      mediaCount += 1;
      return json({
        uploadUrl: `https://r2.test/put/${mediaCount}`,
        mediaPath: `/api/channel-media/t/2026-11/${mediaCount}.png`,
        publicPath: `/api/channel-media/t/2026-11/${mediaCount}.png?exp=1&sig=x`,
      });
    }
    if (url.startsWith("https://r2.test/put/")) return new Response(null, { status: 200 });
    if (url === "https://app.test/api/runtime/browser-screenshots") {
      return json({ uploadUrl: "https://r2.test/put/chat", imagePath: "/api/browser-screenshots/t/2026-11/v.mp4" });
    }
    return new Response("unexpected", { status: 599 });
  }) as typeof fetch;
}

const bytePlusCalls = () => calls.filter((c) => c.url.startsWith(TASKS_API));
const submitBody = () => bytePlusCalls().find((c) => c.method === "POST")?.body as Record<string, unknown>;
const contentOf = (body: Record<string, unknown>) => body.content as Array<Record<string, unknown>>;

/** A real clip or still made with ffmpeg; null when this machine has none (the test then skips). */
async function makeMedia(rel: string, args: string[]): Promise<string | null> {
  const ffmpeg = resolveFfmpeg();
  if (!ffmpeg) return null;
  await runFfmpeg(ffmpeg.path, [...args, join(agentRoot, rel)]);
  return ffmpeg.path;
}
const clipArgs = (seconds: number, rate = 24, size = "320x180") => [
  "-f", "lavfi", "-i", `testsrc=size=${size}:rate=${rate}:duration=${seconds}`, "-pix_fmt", "yuv420p",
];
const stillArgs = (size: string) => ["-f", "lavfi", "-i", `color=c=red:s=${size}`, "-frames:v", "1"];

beforeEach(async () => {
  for (const key of ["MASTRA_ROOT", "TENANT_ID", "FUNFO_GATEWAY_SECRET", "BYTEPLUS_API_KEY", "OPENROUTER_API_KEY", "APP_URL"]) {
    savedEnv[key] = process.env[key];
  }
  root = await mkdtemp(join(tmpdir(), "video-generate-test-"));
  agentRoot = join(root, "agents", AGENT_SLUG);
  await mkdir(agentRoot, { recursive: true });
  process.env.MASTRA_ROOT = root;
  process.env.TENANT_ID = "t_test";
  process.env.FUNFO_GATEWAY_SECRET = "secret";
  process.env.BYTEPLUS_API_KEY = "ark-test";
  delete process.env.OPENROUTER_API_KEY;
  // No control plane by default: chat display is skipped and video_path stays null.
  delete process.env.APP_URL;
  setVideoPollingForTest({ intervalMs: 1, maxWaitMs: 5_000 });
  calls = [];
});

afterEach(() => {
  globalThis.fetch = realFetch;
  setVideoPollingForTest();
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

test("a missing BYTEPLUS_API_KEY is an instruction, not a provider 401", async () => {
  delete process.env.BYTEPLUS_API_KEY;
  mockServices();
  await assert.rejects(run({ prompt: "a paper boat on a pond" }), /BYTEPLUS_API_KEY.*Seedance 2\.5.*Keychain/s);
  assert.equal(calls.length, 0, "no request should leave the box without a key");
});

test("an OpenRouter key no longer makes video, and the message says so", async () => {
  delete process.env.BYTEPLUS_API_KEY;
  process.env.OPENROUTER_API_KEY = "sk-or-test";
  mockServices();
  await assert.rejects(run({ prompt: "a paper boat on a pond" }), /OpenRouter key on this agent computer no longer covers video/);
  assert.equal(calls.length, 0);
});

test("text-to-video submits a Seedance 2.5 task, polls it, and saves the mp4 in the workspace", async () => {
  mockServices({
    polls: [{ id: JOB_ID, status: "queued" }, { id: JOB_ID, status: "running" }, succeeded()],
  });
  const result = await run({ prompt: "A paper boat drifts across a still pond at dawn", workspacePath: "videos/boat" });

  const body = submitBody();
  assert.deepEqual(body, {
    model: "dreamina-seedance-2-5-260628",
    content: [{ type: "text", text: "A paper boat drifts across a still pond at dawn" }],
    resolution: "720p",
    ratio: "16:9",
    duration: 5,
    generate_audio: true,
    watermark: false,
  });
  assert.equal(bytePlusCalls()[0]!.headers.Authorization, "Bearer ark-test");

  assert.equal(bytePlusCalls().filter((c) => c.url.endsWith(JOB_ID)).length, 3, "polled until it succeeded");
  assert.equal(result.status, "completed");
  assert.equal(result.mode, "text-to-video");
  assert.equal(result.workspace_path, "videos/boat.mp4");
  assert.equal(result.video_path, null);
  assert.equal(result.tokens, 108_000);
  assert.equal(result.estimated_cost_usd, 1.16, "108,000 tokens at the 720p list price");
  assert.deepEqual(await readFile(join(agentRoot, "videos/boat.mp4")), MP4_BYTES);
});

test("the key goes to BytePlus's API and never to the download link", async () => {
  mockServices();
  await run({ prompt: "A paper boat drifts across a still pond at dawn" });
  const download = calls.find((c) => c.url === VIDEO_URL)!;
  assert.ok(download, "the mp4 comes from the link the finished task carries");
  assert.deepEqual(download.headers, {});
  for (const call of calls.filter((c) => "Authorization" in c.headers)) {
    assert.ok(call.url.startsWith("https://ark.ap-southeast.bytepluses.com/"), call.url);
  }
});

test("a workspace image as firstFrame travels as a public link, and the clip takes its shape", async () => {
  process.env.APP_URL = "https://app.test";
  await mkdir(join(agentRoot, "stills"), { recursive: true });
  await writeFile(join(agentRoot, "stills/hero.png"), PNG_BYTES);
  mockServices({ polls: [succeeded({ ratio: "adaptive" })] });
  const result = await run({ prompt: "The camera pushes in slowly", firstFrame: "stills/hero.png" });

  const body = submitBody();
  assert.deepEqual(contentOf(body), [
    { type: "text", text: "The camera pushes in slowly" },
    { type: "image_url", image_url: { url: PUBLIC_LINK(1) }, role: "first_frame" },
  ]);
  assert.equal(body.ratio, "adaptive", "with a first frame BytePlus accepts nothing else");
  assert.equal("omni_reference_task_type" in body, false);
  const presign = calls.find((c) => c.url === "https://app.test/api/runtime/channel-media")!;
  assert.equal((presign.body as Record<string, unknown>).publicUrl, true);
  assert.equal((presign.body as Record<string, unknown>).contentType, "image/png");
  assert.equal(result.mode, "image-to-video");
  assert.equal(result.aspect_ratio, null, "`adaptive` is the request, not a shape to report");
  assert.equal(result.video_path, "/api/browser-screenshots/t/2026-11/v.mp4", "shown in chat through the mp4 lane");
});

test("first and last frames carry their roles; a last frame alone is refused", async () => {
  process.env.APP_URL = "https://app.test";
  await writeFile(join(agentRoot, "a.png"), PNG_BYTES);
  await writeFile(join(agentRoot, "b.png"), PNG_BYTES);
  mockServices();
  await run({ prompt: "Morph from the sketch to the photo", firstFrame: "a.png", lastFrame: "b.png" });
  assert.deepEqual(
    contentOf(submitBody()).slice(1).map((item) => item.role),
    ["first_frame", "last_frame"],
  );

  calls = [];
  await assert.rejects(run({ prompt: "x", lastFrame: "b.png" }), /`lastFrame` needs a `firstFrame`/);
  assert.equal(calls.length, 0);
});

test("an aspectRatio the first frame does not have is refused before anything is uploaded or billed", async () => {
  process.env.APP_URL = "https://app.test";
  if (!(await makeMedia("wide.png", stillArgs("320x180")))) return;
  mockServices();
  await assert.rejects(
    run({ prompt: "The camera pushes in", firstFrame: "wide.png", aspectRatio: "9:16" }),
    /"wide\.png" is 320×180, not 9:16.*takes that picture's shape.*Nothing was generated or billed/s,
  );
  assert.equal(calls.length, 0);

  // The picture's own shape is not a conflict.
  await run({ prompt: "The camera pushes in", firstFrame: "wide.png", aspectRatio: "16:9" });
  assert.equal(submitBody().ratio, "adaptive");
});

test("a phone photo stored on its side is measured the way it is shown", async () => {
  process.env.APP_URL = "https://app.test";
  if (!resolveFfmpeg()) return;
  await writeFile(join(agentRoot, "portrait.jpg"), ROTATED_JPEG);
  mockServices();
  // 3:4 on screen, 4:3 in the file's header.
  await run({ prompt: "She turns to the camera", firstFrame: "portrait.jpg", aspectRatio: "3:4" });
  assert.equal(submitBody().ratio, "adaptive");
  await assert.rejects(
    run({ prompt: "She turns to the camera", firstFrame: "portrait.jpg", aspectRatio: "4:3" }),
    /"portrait\.jpg" is 30×40, not 4:3/,
  );
});

test("assertFrameShape: only a readable picture of another shape is refused", () => {
  assert.doesNotThrow(() => assertFrameShape("a.png", null, "9:16"));
  assert.doesNotThrow(() => assertFrameShape("a.png", { width: 1080, height: 1920 }, "9:16"));
  assert.doesNotThrow(() => assertFrameShape("a.png", { width: 1280, height: 718 }, "16:9"), "a few pixels off is the same shape");
  assert.throws(() => assertFrameShape("a.png", { width: 1179, height: 2556 }, "9:16"), /1179×2556, not 9:16/);
});

test("reference images make a new shot: roles, the named task, and 16:9 by default", async () => {
  process.env.APP_URL = "https://app.test";
  await writeFile(join(agentRoot, "mascot.webp"), PNG_BYTES);
  mockServices();
  const result = await run({ prompt: "@Image 1 waves hello", referenceImages: ["mascot.webp"], duration: 8, resolution: "480p" });
  const body = submitBody();
  assert.deepEqual(contentOf(body).slice(1), [
    { type: "image_url", image_url: { url: PUBLIC_LINK(1) }, role: "reference_image" },
  ]);
  assert.equal(body.omni_reference_task_type, "reference", "never left for BytePlus to guess from the prompt");
  assert.equal(body.ratio, "16:9");
  assert.equal(body.duration, 8);
  assert.equal(body.resolution, "480p");
  assert.equal(result.mode, "reference-to-video");
});

test("frames and references together are refused before anything is uploaded or billed", async () => {
  mockServices();
  await assert.rejects(
    run({ prompt: "x", firstFrame: "a.png", referenceImages: ["b.png"] }),
    /cannot be combined.*from frames or from references, not both/s,
  );
  assert.equal(calls.length, 0);
});

test("inputs need a public link — without the control plane the call says text-only still works", async () => {
  await writeFile(join(agentRoot, "still.png"), PNG_BYTES);
  mockServices();
  await assert.rejects(run({ prompt: "x", firstFrame: "still.png" }), /reachable by the video service.*Text-only generation still works/s);
  assert.equal(bytePlusCalls().length, 0);
});

test("a reference clip guides a new shot, in the clip's own shape unless one is asked for", async () => {
  process.env.APP_URL = "https://app.test";
  if (!(await makeMedia("take.mp4", clipArgs(3)))) return;
  mockServices({ polls: [succeeded({ usage: { completion_tokens: 172_800 } })] });
  const result = await run({ prompt: "A fox runs with the motion of @Video 1", referenceVideos: ["take.mp4"] });
  const body = submitBody();
  assert.deepEqual(contentOf(body).slice(1), [
    { type: "video_url", video_url: { url: PUBLIC_LINK(1) }, role: "reference_video" },
  ]);
  assert.equal(body.omni_reference_task_type, "reference");
  assert.equal(body.ratio, "adaptive");
  assert.equal(body.duration, 5);
  assert.equal(result.mode, "reference-to-video");
  assert.equal(result.estimated_cost_usd, 1.11, "a request with a clip is priced per token at the with-video rate");
});

test("videoTask edit changes the clip itself: its own length and shape, and no duration", async () => {
  process.env.APP_URL = "https://app.test";
  if (!(await makeMedia("take.mp4", clipArgs(5)))) return;
  mockServices({ polls: [succeeded({ ratio: "adaptive" })] });
  const result = await run({ prompt: "Replace the cup with a glass", referenceVideos: ["take.mp4"], videoTask: "edit" });
  const body = submitBody();
  assert.equal(body.omni_reference_task_type, "edit");
  assert.equal(body.ratio, "adaptive");
  assert.equal(body.duration, -1);
  assert.equal(result.mode, "video-edit");
  assert.equal(result.duration_seconds, 5, "the length BytePlus reports, since none was asked for");

  calls = [];
  await assert.rejects(
    run({ prompt: "Replace the cup", referenceVideos: ["take.mp4"], videoTask: "edit", duration: 8 }),
    /keeps the clip's own length and shape/,
  );
  await assert.rejects(run({ prompt: "Replace the cup", videoTask: "edit" }), /needs the clip to change in `referenceVideos`/);
  assert.equal(calls.length, 0);
});

test("a clip too short to edit, or clips running over 30 s together, are refused before anything is uploaded", async () => {
  process.env.APP_URL = "https://app.test";
  if (!(await makeMedia("short.mp4", clipArgs(3)))) return;
  await makeMedia("long-a.mp4", clipArgs(18));
  await makeMedia("long-b.mp4", clipArgs(18));
  mockServices();
  await assert.rejects(
    run({ prompt: "Make it night", referenceVideos: ["short.mp4"], videoTask: "edit" }),
    /"short\.mp4" runs 3\.0 s; a clip to edit must run 4–30 s/,
  );
  await assert.rejects(
    run({ prompt: "Cut between @Video 1 and @Video 2", referenceVideos: ["long-a.mp4", "long-b.mp4"] }),
    /reference clips run 36\.0 s together.*30 s of clips in total/s,
  );
  assert.equal(calls.length, 0);
});

test("a reference clip under 24 fps is re-timed, not refused", async () => {
  process.env.APP_URL = "https://app.test";
  const ffmpeg = await makeMedia("screen.mp4", clipArgs(3, 12));
  if (!ffmpeg) return;
  mockServices();
  await run({ prompt: "A hand follows the cursor in @Video 1", referenceVideos: ["screen.mp4"] });
  const put = calls.find((c) => c.url === "https://r2.test/put/1")!;
  const uploaded = join(root, "uploaded.mp4");
  await writeFile(uploaded, put.body as Uint8Array);
  assert.equal(probeMedia(ffmpeg, uploaded).fps, 24);
});

test("1080p is asked for by name, priced at its own rate, and comes with the playback warning", async () => {
  mockServices({ polls: [succeeded({ resolution: "1080p", usage: { completion_tokens: 243_000 } })] });
  const result = await run({ prompt: "A slow aerial shot over mountains", resolution: "1080p" });
  assert.equal(submitBody().resolution, "1080p");
  assert.equal(result.resolution, "1080p");
  assert.equal(result.estimated_cost_usd, 2.84);
  assert.match(result.note, /10-bit HEVC.*video_edit `convert`/);
});

test("a render at another resolution than asked is saved and said, not thrown away", async () => {
  mockServices({ polls: [succeeded({ resolution: "480p" })] });
  const result = await run({ prompt: "A slow aerial shot over mountains", resolution: "720p" });
  assert.equal(result.status, "completed");
  assert.equal(result.resolution, "480p");
  assert.match(result.note, /rendered it at 480p, not the 720p asked for/);
});

test("a render that outlasts the wait comes back pending with its job id, and jobId collects it", async () => {
  setVideoPollingForTest({ intervalMs: 5, maxWaitMs: 12 });
  mockServices({ polls: [{ id: JOB_ID, status: "running" }] });
  const pending = await run({ prompt: "A long, slow aerial shot over mountains", duration: 30 });
  assert.equal(pending.status, "pending");
  assert.equal(pending.job_id, JOB_ID);
  assert.equal(pending.workspace_path, null);
  assert.match(pending.note, new RegExp(`jobId "${JOB_ID}"`));

  calls = [];
  setVideoPollingForTest({ intervalMs: 1, maxWaitMs: 5_000 });
  mockServices();
  const collected = await run({ jobId: JOB_ID, workspacePath: "videos/aerial.mp4" });
  assert.equal(bytePlusCalls().some((c) => c.method === "POST"), false, "resuming never submits a second job");
  assert.equal(collected.status, "completed");
  assert.equal(collected.workspace_path, "videos/aerial.mp4");
  assert.equal(collected.resolution, "720p", "what was rendered comes from the job itself");
  assert.equal(collected.tokens, 108_000);
  assert.equal(collected.estimated_cost_usd, null, "the price depends on whether a clip was sent, which a bare id does not say");
});

test("a task state this code does not know keeps the wait going", async () => {
  mockServices({ polls: [{ id: JOB_ID, status: "preparing" }, succeeded()] });
  assert.equal((await run({ prompt: "A paper boat drifts down a gutter" })).status, "completed");
});

test("a flaky poll is ridden out; a run of them fails naming the job to collect", async () => {
  mockServices({ polls: [{ id: JOB_ID, status: "running" }, 502, 503, succeeded()] });
  const result = await run({ prompt: "A paper boat drifts down a gutter" });
  assert.equal(result.status, "completed");

  calls = [];
  mockServices({ polls: [{ id: JOB_ID, status: "running" }, 502] });
  await assert.rejects(run({ prompt: "A paper boat drifts down a gutter" }), new RegExp(`HTTP 502.*jobId "${JOB_ID}"`, "s"));
  assert.equal(bytePlusCalls().filter((c) => c.method === "POST").length, 1);
});

test("a failed download names the job, so a retry collects instead of paying again", async () => {
  mockServices({ download: new Response("bad gateway", { status: 502 }) });
  await assert.rejects(run({ prompt: "A paper boat drifts down a gutter" }), new RegExp(`HTTP 502.*jobId "${JOB_ID}"`, "s"));

  mockServices({ download: new Response("expired", { status: 403 }) });
  await assert.rejects(run({ prompt: "A paper boat drifts down a gutter" }), new RegExp(`job "${JOB_ID}" was refused.*24 hours`, "s"));
});

test("a download link that is not a public https address is not fetched", async () => {
  for (const link of ["http://ark-content.volces.com/clip.mp4", "https://169.254.169.254/latest/meta-data", "https://localhost/clip.mp4"]) {
    calls = [];
    mockServices({ polls: [succeeded({ content: { video_url: link } })] });
    await assert.rejects(run({ prompt: "A paper boat drifts down a gutter" }), new RegExp(`job "${JOB_ID}".*will not fetch`, "s"));
    assert.equal(calls.some((c) => c.url.startsWith(link)), false, link);
  }
});

test("an output path outside the workspace is refused before anything is billed", async () => {
  mockServices();
  await assert.rejects(run({ prompt: "A paper boat drifts", workspacePath: "../../escape.mp4" }));
  assert.equal(bytePlusCalls().length, 0);
});

test("a job refused on content grounds says so and how to rephrase", async () => {
  mockServices({
    polls: [{
      id: JOB_ID,
      status: "failed",
      error: { code: "OutputVideoSensitiveContentDetected", message: "The request failed because the output video may contain sensitive information." },
    }],
  });
  await assert.rejects(run({ prompt: "x" }), /content grounds: OutputVideoSensitiveContentDetected.*Rephrase.*not billed/s);
});

test("a submit rejection carries BytePlus's own code and message, and that nothing was billed", async () => {
  mockServices({
    submit: json({ error: { code: "InvalidParameter", message: "the parameter `duration` specified in the request is not valid" } }, 400),
  });
  await assert.rejects(
    run({ prompt: "A paper boat drifts down a gutter" }),
    /HTTP 400.*InvalidParameter: the parameter `duration`.*Nothing was generated or billed/s,
  );
  assert.equal(bytePlusCalls().length, 1, "a rejected request is not polled");
});

test("describeBytePlusFailure: each status and code reads as the fix", () => {
  const body = (code: string, message = "") => JSON.stringify({ error: { code, message } });
  assert.match(describeBytePlusFailure(401, body("AuthenticationError", "The API key is invalid")), /BYTEPLUS_API_KEY.*Keychain.*ap-southeast-1.*The API key is invalid/);
  for (const [status, code] of [[404, "ModelNotOpen"], [403, "OperationDenied.ServiceNotOpen"], [404, "InvalidEndpointOrModel.NotFound"]] as const) {
    assert.match(describeBytePlusFailure(status, body(code)), /not available to this BytePlus account yet.*activate Dreamina Seedance 2\.5.*USD 30/, code);
  }
  assert.match(describeBytePlusFailure(403, body("AccountOverdueError")), /overdue balance/);
  assert.match(describeBytePlusFailure(403, body("AccessDenied")), /refused this key.*key's project/);
  assert.match(describeBytePlusFailure(429, body("QuotaExceeded")), /quota or spending limit/);
  assert.match(describeBytePlusFailure(429, body("RateLimitExceeded.EndpointRPMExceeded")), /rate-limiting.*wait a minute/);
  assert.match(describeBytePlusFailure(400, body("InputImageSensitiveContentDetected.PrivacyInformation")), /content grounds.*real person's face/);
  assert.match(describeBytePlusFailure(400, body("InvalidParameter", "bad duration")), /bad duration.*Nothing was generated or billed/);
  assert.match(describeBytePlusFailure(503, ""), /retry in a moment/);
  assert.match(describeBytePlusFailure(502, "<html>Bad Gateway</html>"), /HTTP 502.*Bad Gateway/);
});

test("describeJobFailure: a wrong task type, an expiry and a cancel are told apart from a plain failure", () => {
  assert.match(
    describeJobFailure("failed", "InvalidParameter.TaskTypeMismatch", "the task type does not match the content policy of the prompt"),
    /different kind of video task.*videoTask to "edit".*not billed/s,
    "checked before the content rule, whatever words BytePlus's message uses",
  );
  assert.match(describeJobFailure("expired", null, "Task exceeded its time to live"), /expired.*shorter or lower-resolution/);
  assert.match(describeJobFailure("cancelled", null, null), /cancelled/);
  assert.match(describeJobFailure("failed", "InternalServiceError", "upstream error"), /failed: InternalServiceError: upstream error.*not billed/);
  assert.match(describeJobFailure("failed", null, null), /failed without a reason/);
});

test("estimateCostUsd: tokens at the list price of the resolution, with or without a clip sent", () => {
  // BytePlus's own worked examples for a 5-second 16:9 clip.
  assert.equal(estimateCostUsd(48_037, "480p", false), 0.51);
  assert.equal(estimateCostUsd(108_000, "720p", false), 1.16);
  assert.equal(estimateCostUsd(243_000, "1080p", false), 2.84);
  assert.equal(estimateCostUsd(216_000, "720p", true), 1.38);
  assert.equal(estimateCostUsd(null, "720p", false), null);
  assert.equal(estimateCostUsd(108_000, null, false), null);
  assert.equal(estimateCostUsd(108_000, "720p", null), null);
});

test("outputPath: requested paths end in .mp4; the default lands under videos/", () => {
  assert.equal(outputPath("videos/teaser", "x"), "videos/teaser.mp4");
  assert.equal(outputPath("videos/teaser.mp4", "x"), "videos/teaser.mp4");
  assert.equal(outputPath("videos/teaser.webm", "x"), "videos/teaser.mp4");
  assert.match(outputPath(undefined, "A paper boat drifts!"), /^videos\/\d{8}-\d{6}-a-paper-boat-drifts\.mp4$/);
});
