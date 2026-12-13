import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";

import {
  MUSIC_MAX_SECONDS,
  MUSIC_MODEL,
  musicGenerateTool,
  musicOutputPath,
  musicRequestBody,
} from "./music";
import { describeVoiceFailure } from "./voice";

// Offline: global fetch is swapped for a fake ElevenLabs, so the suite covers
// the request, the file and the failures without a key.

const AGENT_SLUG = "voice-agent";

let root: string;
let agentRoot: string;
const savedEnv: Record<string, string | undefined> = {};
const realFetch = globalThis.fetch;

type Call = { url: string; init: RequestInit | undefined };
let calls: Call[] = [];

function fakeFetch(respond: (url: string, init?: RequestInit) => Response): void {
  calls = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    return respond(url, init);
  }) as typeof fetch;
}

function context(get: Record<string, unknown> = {}) {
  return {
    agent: { agentId: AGENT_SLUG },
    requestContext: { get: (key: string) => get[key] },
  };
}

async function execute<T>(input: unknown, ctx: unknown = context()): Promise<T> {
  return (musicGenerateTool.execute as (input: unknown, context: unknown) => Promise<T>)(input, ctx);
}

const json = (status: number, detail: unknown) =>
  new Response(JSON.stringify({ detail }), { status, headers: { "content-type": "application/json" } });

beforeEach(async () => {
  for (const key of ["MASTRA_ROOT", "TENANT_ID", "FUNFO_GATEWAY_SECRET", "ELEVENLABS_API_KEY"]) {
    savedEnv[key] = process.env[key];
  }
  root = await mkdtemp(join(tmpdir(), "music-test-"));
  agentRoot = join(root, "agents", AGENT_SLUG);
  await mkdir(agentRoot, { recursive: true });
  process.env.MASTRA_ROOT = root;
  process.env.TENANT_ID = "t_test";
  process.env.FUNFO_GATEWAY_SECRET = "secret";
  process.env.ELEVENLABS_API_KEY = "xi-test";
});

afterEach(() => {
  globalThis.fetch = realFetch;
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

test("request body: the newest model, always instrumental, the length in ms within 3 s to 5 min", () => {
  assert.equal(MUSIC_MODEL, "music_v2_5");
  assert.deepEqual(musicRequestBody("calm piano, 90 BPM", 12.5), {
    prompt: "calm piano, 90 BPM",
    music_length_ms: 12_500,
    model_id: "music_v2_5",
    force_instrumental: true,
  });
  assert.equal(musicRequestBody("x", 1).music_length_ms, 3_000);
  assert.equal(musicRequestBody("x", 900).music_length_ms, MUSIC_MAX_SECONDS * 1000);
});

test("output path: the conversation's outputs folder by default; a given name keeps its folder and ends in .mp3", () => {
  const now = new Date("2026-12-09T06:30:05.123Z");
  assert.equal(musicOutputPath(undefined, "users/u/workspace/t1/outputs", now), "users/u/workspace/t1/outputs/music-20261209-063005.mp3");
  assert.equal(musicOutputPath("users/u/workspace/t1/bgm.mp3", "x"), "users/u/workspace/t1/bgm.mp3");
  assert.equal(musicOutputPath("users/u/workspace/t1/bgm.wav", "x"), "users/u/workspace/t1/bgm.mp3");
  assert.equal(musicOutputPath("audio/intro", "x"), "audio/intro.mp3");
});

test("music_generate: asks for 44.1 kHz MP3, saves it in this conversation's outputs, measures it", async () => {
  // 2 s of CBR 128 kbps MP3 is 32,000 bytes.
  fakeFetch(() => new Response(Buffer.alloc(32_000, 1), { status: 200, headers: { "content-type": "audio/mpeg", "song-id": "song_1" } }));
  const result = await execute<Record<string, unknown>>(
    { prompt: "warm acoustic guitar, 95 BPM, calm", durationSeconds: 11 },
    context({ user_email: "someone@example.com", session_id: "thread-9" }),
  );
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.url, "https://api.elevenlabs.io/v1/music?output_format=mp3_44100_128");
  assert.equal((calls[0]!.init?.headers as Record<string, string>)["xi-api-key"], "xi-test");
  assert.deepEqual(JSON.parse(String(calls[0]!.init?.body)), {
    prompt: "warm acoustic guitar, 95 BPM, calm",
    music_length_ms: 11_000,
    model_id: "music_v2_5",
    force_instrumental: true,
  });
  assert.match(String(result.workspace_path), /^users\/[^/]+\/workspace\/thread-9\/outputs\/music-\d{8}-\d{6}\.mp3$/);
  assert.equal(result.format, "mp3");
  assert.equal(result.duration_seconds, 2);
  assert.equal(result.model, "music_v2_5");
  assert.equal(result.song_id, "song_1");
  assert.match(String(result.note), /instrumental.*voice-production skill/);
  assert.equal((await readFile(join(agentRoot, String(result.workspace_path)))).length, 32_000);
});

test("music_generate: no key means a plain instruction for the owner, not a call", async () => {
  delete process.env.ELEVENLABS_API_KEY;
  fakeFetch(() => new Response("x", { status: 200 }));
  await assert.rejects(execute({ prompt: "piano", durationSeconds: 10 }), /Settings → Keychain → ElevenLabs.*paid ElevenLabs plan/);
  assert.equal(calls.length, 0);
});

test("music_generate: a path outside the agent's folder is refused", async () => {
  fakeFetch(() => new Response("x", { status: 200 }));
  await assert.rejects(execute({ prompt: "piano", durationSeconds: 10, outputPath: "../other/x.mp3" }), /escapes the workspace root/);
});

test("music_generate: a brief naming an artist is refused with ElevenLabs' suggested brief", async () => {
  fakeFetch(() =>
    json(400, {
      code: "bad_prompt",
      message: "The prompt references copyrighted material.",
      data: { prompt_suggestion: "An upbeat synth-pop track with bright pads" },
    }),
  );
  await assert.rejects(
    execute({ prompt: "a song like a famous band", durationSeconds: 10 }),
    /refused the music brief \(HTTP 400, bad_prompt\).*Rewrite it as a style.*suggested this brief instead: "An upbeat synth-pop track with bright pads"/,
  );
});

test("music failures: a plan without music, a refused key, no credits", async () => {
  assert.match(
    await describeVoiceFailure(json(403, { code: "subscription_required", message: "Upgrade" }), "music"),
    /plan doesn't include music.*Upgrade.*music they own or license/,
  );
  const auth = await describeVoiceFailure(json(401, { code: "invalid_api_key", message: "key sk_live_SECRET" }), "music");
  assert.match(auth, /refused the API key.*Music/);
  assert.doesNotMatch(auth, /SECRET/);
  assert.match(await describeVoiceFailure(json(403, { code: "missing_permissions" }), "music"), /allowed to use Music/);
  assert.match(await describeVoiceFailure(json(402, { code: "insufficient_credits" }), "music"), /out of credits/);
  // A plan refusal on a voice still reads as before.
  assert.match(await describeVoiceFailure(json(403, { code: "voice_access_denied" }), "speech"), /plan doesn't cover this voice/);
});
