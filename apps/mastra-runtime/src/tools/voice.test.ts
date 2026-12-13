import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";

import {
  DEFAULT_VOICE_MODEL,
  alignmentEnd,
  captionsFromAlignment,
  describeVoiceFailure,
  speechRequestBody,
  speechUrl,
  summarizeVoice,
  toSrt,
  voiceGenerateTool,
  voiceListTool,
  voiceOutputPath,
  voicesUrl,
  type SpeechAlignment,
} from "./voice";

// Offline: the cases that reach the network swap global fetch for a fake
// ElevenLabs, so the suite covers the requests, the files and the captions
// without a key.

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

async function execute<T>(tool: { execute?: unknown }, input: unknown, ctx: unknown = context()): Promise<T> {
  return (tool.execute as (input: unknown, context: unknown) => Promise<T>)(input, ctx);
}

/** Alignment for a string with each character lasting 0.1 s. */
function alignmentFor(text: string): SpeechAlignment {
  const characters = [...text];
  return {
    characters,
    character_start_times_seconds: characters.map((_, i) => i * 0.1),
    character_end_times_seconds: characters.map((_, i) => i * 0.1 + 0.1),
  };
}

beforeEach(async () => {
  for (const key of ["MASTRA_ROOT", "TENANT_ID", "FUNFO_GATEWAY_SECRET", "ELEVENLABS_API_KEY"]) {
    savedEnv[key] = process.env[key];
  }
  root = await mkdtemp(join(tmpdir(), "voice-test-"));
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

test("request body: only what was asked for, under ElevenLabs' names", () => {
  assert.deepEqual(speechRequestBody({ text: "こんにちは" }, DEFAULT_VOICE_MODEL), {
    text: "こんにちは",
    model_id: DEFAULT_VOICE_MODEL,
  });
  assert.deepEqual(
    speechRequestBody(
      {
        text: "Hello.",
        language: "EN",
        stability: 0.4,
        similarity: 0.8,
        style: 0,
        speed: 1.1,
        previousText: "Before.",
        nextText: "After.",
        previousRequestIds: ["r1", "r2", "r3", "r4"],
        seed: 7,
      },
      "eleven_v3",
    ),
    {
      text: "Hello.",
      model_id: "eleven_v3",
      language_code: "en",
      voice_settings: { stability: 0.4, similarity_boost: 0.8, style: 0, speed: 1.1 },
      previous_text: "Before.",
      next_text: "After.",
      previous_request_ids: ["r2", "r3", "r4"],
      seed: 7,
    },
  );
  // v4 reads only stability and similarity.
  assert.deepEqual(speechRequestBody({ text: "Hi.", stability: 0.5, style: 0.3, speed: 1.1 }, "eleven_v4").voice_settings, {
    stability: 0.5,
  });
  assert.equal(speechRequestBody({ text: "Hi.", speed: 1.1 }, "eleven_v4_turbo").voice_settings, undefined);
});

test("speech url: mp3 at 44.1 kHz, wav as raw 24 kHz PCM, the voice id escaped", () => {
  assert.equal(
    speechUrl("abc123", "mp3"),
    "https://api.elevenlabs.io/v1/text-to-speech/abc123/with-timestamps?output_format=mp3_44100_128",
  );
  assert.equal(
    speechUrl("a/b", "wav"),
    "https://api.elevenlabs.io/v1/text-to-speech/a%2Fb/with-timestamps?output_format=pcm_24000",
  );
});

test("output path: the conversation's outputs folder by default; a given name keeps its folder", () => {
  const now = new Date("2026-12-03T09:05:07.123Z");
  assert.equal(voiceOutputPath(undefined, "users/u/workspace/t1/outputs", now), "users/u/workspace/t1/outputs/voice-20261203-090507.mp3");
  assert.equal(voiceOutputPath("podcast/ep1.wav", "x"), "podcast/ep1.wav");
  assert.equal(voiceOutputPath("podcast/ep1", "x"), "podcast/ep1.mp3");
  assert.equal(voiceOutputPath("podcast/ep1.m4a", "x"), "podcast/ep1.mp3");
  assert.equal(voiceOutputPath("podcast\\ep1.MP3", "x"), "podcast/ep1.MP3");
});

test("captions: one line per sentence in Japanese, closing brackets kept with it", () => {
  const cues = captionsFromAlignment(alignmentFor("おはようございます。「今日は晴れ」です。"));
  assert.deepEqual(
    cues.map((c) => c.text),
    ["おはようございます。", "「今日は晴れ」です。"],
  );
  assert.equal(cues[0]!.startSeconds, 0);
  assert.equal(cues[0]!.endSeconds, 1);
  assert.equal(cues[1]!.startSeconds, 1);
});

test("captions: English splits at sentence ends but not inside a number like 3.5", () => {
  const cues = captionsFromAlignment(alignmentFor("Sales rose 3.5 percent. Costs fell!  Next week, more."));
  assert.deepEqual(
    cues.map((c) => c.text),
    ["Sales rose 3.5 percent.", "Costs fell!", "Next week, more."],
  );
  // Leading spaces don't move a cue's start.
  assert.equal(cues[1]!.startSeconds, 2.4);
});

test("captions: a long line breaks at a comma before it outgrows a phone screen", () => {
  const text = "本日の売上は前年同月比で大きく伸びており、特に東京と大阪の店舗が好調で新商品の効果も見られますので来月も期待できます";
  const cues = captionsFromAlignment(alignmentFor(text));
  assert.ok(cues.length >= 2);
  assert.ok(cues.every((c) => [...c.text].length <= 28), cues.map((c) => c.text).join(" | "));
  assert.ok(cues[0]!.text.endsWith("、"));
  assert.equal(cues.map((c) => c.text).join(""), text);
});

test("captions: none without timings; srt numbering and stamps", () => {
  assert.deepEqual(captionsFromAlignment(null), []);
  assert.equal(alignmentEnd(null), null);
  assert.equal(
    alignmentEnd({ characters: ["a", "b"], character_start_times_seconds: [0, 0.1], character_end_times_seconds: [0.1, 0.3] }),
    0.3,
  );
  assert.equal(
    toSrt([
      { startSeconds: 0, endSeconds: 1.25, text: "One." },
      { startSeconds: 3661.5, endSeconds: 3662, text: "Two." },
    ]),
    "1\n00:00:00,000 --> 00:00:01,250\nOne.\n\n2\n01:01:01,500 --> 01:01:02,000\nTwo.\n",
  );
});

test("voice_generate: saves the mp3 in this conversation's outputs, with captions beside it", async () => {
  const text = "Good morning. Here is today's news.";
  fakeFetch(() =>
    new Response(
      JSON.stringify({ audio_base64: Buffer.from("ID3-fake-mp3").toString("base64"), alignment: alignmentFor(text) }),
      { status: 200, headers: { "content-type": "application/json", "character-cost": "35", "request-id": "req_1" } },
    ),
  );
  const result = await execute<Record<string, unknown>>(
    voiceGenerateTool,
    { text, voiceId: "voice_abc", captions: true, outputPath: "users/u/workspace/t1/outputs/brief.mp3" },
    context({ user_email: "u", session_id: "t1" }),
  );
  assert.equal(calls.length, 1);
  assert.match(calls[0]!.url, /\/v1\/text-to-speech\/voice_abc\/with-timestamps\?output_format=mp3_44100_128$/);
  assert.equal((calls[0]!.init?.headers as Record<string, string>)["xi-api-key"], "xi-test");
  assert.deepEqual(JSON.parse(String(calls[0]!.init?.body)), { text, model_id: DEFAULT_VOICE_MODEL });

  assert.equal(result.workspace_path, "users/u/workspace/t1/outputs/brief.mp3");
  assert.equal(result.format, "mp3");
  assert.equal(result.duration_seconds, 3.5);
  assert.equal(result.characters, 35);
  assert.equal(result.request_id, "req_1");
  assert.equal(result.captions_path, "users/u/workspace/t1/outputs/brief.srt");
  assert.equal(await readFile(join(agentRoot, "users/u/workspace/t1/outputs/brief.mp3"), "utf8"), "ID3-fake-mp3");
  const srt = await readFile(join(agentRoot, "users/u/workspace/t1/outputs/brief.srt"), "utf8");
  assert.match(srt, /^1\n00:00:00,000 --> 00:00:01,300\nGood morning\.\n\n2\n/);
});

test("voice_generate: a .wav asks for PCM, wraps it and measures it exactly", async () => {
  const pcm = Buffer.alloc(24_000 * 2); // one second of silence at 24 kHz, 16-bit mono
  fakeFetch(() => new Response(JSON.stringify({ audio_base64: pcm.toString("base64") }), { status: 200 }));
  const result = await execute<Record<string, unknown>>(voiceGenerateTool, {
    text: "テスト",
    voiceId: "v1",
    outputPath: "audio/take.wav",
    language: "ja",
  });
  assert.match(calls[0]!.url, /output_format=pcm_24000$/);
  assert.equal(JSON.parse(String(calls[0]!.init?.body)).language_code, "ja");
  assert.equal(result.format, "wav");
  assert.equal(result.duration_seconds, 1);
  assert.equal(result.captions_path, null);
  const wav = await readFile(join(agentRoot, "audio/take.wav"));
  assert.equal(wav.subarray(0, 4).toString("ascii"), "RIFF");
  assert.equal(wav.length, 44 + pcm.length);
});

test("voice_generate: default path is the conversation's outputs folder", async () => {
  fakeFetch(() => new Response(JSON.stringify({ audio_base64: Buffer.from("x").toString("base64") }), { status: 200 }));
  const result = await execute<{ workspace_path: string }>(
    voiceGenerateTool,
    { text: "Hi.", voiceId: "v1" },
    context({ user_email: "someone@example.com", session_id: "thread-9" }),
  );
  assert.match(result.workspace_path, /^users\/[^/]+\/workspace\/thread-9\/outputs\/voice-\d{8}-\d{6}\.mp3$/);
});

test("voice_generate: style and speed on v4 are left out, and the note says so", async () => {
  fakeFetch(() => new Response(JSON.stringify({ audio_base64: "eA==" }), { status: 200 }));
  const result = await execute<{ note: string }>(voiceGenerateTool, {
    text: "Hi.",
    voiceId: "v1",
    model: "eleven_v4",
    speed: 1.1,
    outputPath: "audio/a.mp3",
  });
  assert.equal(JSON.parse(String(calls[0]!.init?.body)).voice_settings, undefined);
  assert.match(result.note, /eleven_v4 ignores style and speed/);
});

test("voice_generate: without voiceId it voices with the voice picked beside Send", async () => {
  fakeFetch(() => new Response(JSON.stringify({ audio_base64: "eA==" }), { status: 200 }));
  const result = await execute<{ voice_id: string; note: string }>(
    voiceGenerateTool,
    { text: "Hi.", outputPath: "audio/p.mp3" },
    context({ voice_id: "pickedVoice123", voice_name: "Kenji" }),
  );
  assert.match(calls[0]!.url, /\/text-to-speech\/pickedVoice123\//);
  assert.equal(result.voice_id, "pickedVoice123");
  assert.match(result.note, /Voiced with the voice the person picked \(Kenji\)\./);

  // A voice named in the call (a second voice, or one asked for in words) wins.
  fakeFetch(() => new Response(JSON.stringify({ audio_base64: "eA==" }), { status: 200 }));
  const second = await execute<{ voice_id: string; note: string }>(
    voiceGenerateTool,
    { text: "Hi.", voiceId: "guestVoice456", outputPath: "audio/q.mp3" },
    context({ voice_id: "pickedVoice123" }),
  );
  assert.match(calls[0]!.url, /\/text-to-speech\/guestVoice456\//);
  assert.doesNotMatch(second.note, /picked/);
});

test("voice_generate: no voice at all points to the picker, before any call", async () => {
  fakeFetch(() => new Response("{}", { status: 200 }));
  await assert.rejects(execute(voiceGenerateTool, { text: "Hi." }), /No voice chosen.*voice button beside Send/);
  assert.equal(calls.length, 0);
});

test("failures carry a reason for the picker's screen", async () => {
  const { explainVoiceFailure, listVoices, VoiceApiError } = await import("./voice");
  const reason = async (status: number, detail: unknown) =>
    (await explainVoiceFailure(new Response(JSON.stringify({ detail }), { status }), "voices")).reason;
  assert.equal(await reason(401, { code: "invalid_api_key" }), "key");
  assert.equal(await reason(402, { code: "insufficient_credits" }), "credits");
  assert.equal(await reason(403, { code: "subscription_required" }), "plan");
  assert.equal(await reason(429, "busy"), "busy");
  assert.equal(await reason(500, "x"), "other");
  await assert.rejects(
    listVoices({
      apiKey: "k",
      source: "library",
      limit: 5,
      fetchImpl: (async () => new Response(JSON.stringify({ detail: { code: "invalid_api_key" } }), { status: 401 })) as typeof fetch,
    }),
    (error: unknown) => error instanceof VoiceApiError && error.reason === "key",
  );
  await assert.rejects(
    listVoices({ apiKey: "k", source: "account", limit: 5, fetchImpl: (async () => { throw new TypeError("offline"); }) as typeof fetch }),
    (error: unknown) => error instanceof VoiceApiError && error.reason === "unreachable",
  );
});

test("voice_generate: a segment over the model's limit is refused before any call", async () => {
  fakeFetch(() => new Response("{}", { status: 200 }));
  await assert.rejects(
    execute(voiceGenerateTool, { text: "あ".repeat(5_001), voiceId: "v1", model: "eleven_v3" }),
    /5001 characters; eleven_v3 takes at most 5000/,
  );
  assert.equal(calls.length, 0);
});

test("voice_generate: no key means a plain instruction for the owner, not a call", async () => {
  delete process.env.ELEVENLABS_API_KEY;
  fakeFetch(() => new Response("{}", { status: 200 }));
  await assert.rejects(execute(voiceGenerateTool, { text: "Hi.", voiceId: "v1" }), /Settings → Keychain → ElevenLabs/);
  assert.equal(calls.length, 0);
});

test("voice_generate: a path outside the agent's folder is refused", async () => {
  fakeFetch(() => new Response(JSON.stringify({ audio_base64: "eA==" }), { status: 200 }));
  await assert.rejects(
    execute(voiceGenerateTool, { text: "Hi.", voiceId: "v1", outputPath: "../other/x.mp3" }),
    /escapes the workspace root/,
  );
});

test("failures: each status reads as what to do; an auth failure echoes nothing", async () => {
  const json = (status: number, detail: unknown) =>
    new Response(JSON.stringify({ detail }), { status, headers: { "content-type": "application/json" } });
  const auth = await describeVoiceFailure(json(401, { code: "invalid_api_key", message: "key sk_live_SECRET invalid" }), "speech");
  assert.match(auth, /refused the API key \(HTTP 401, invalid_api_key\).*Text to Speech/);
  assert.doesNotMatch(auth, /SECRET/);
  assert.match(await describeVoiceFailure(json(403, { code: "missing_permissions" }), "add-voice"), /refused the API key.*Voice Library/);
  assert.match(await describeVoiceFailure(json(402, { code: "insufficient_credits", message: "No credits" }), "speech"), /out of credits.*No credits/);
  // The older shape: credits out reported as a 401 with status quota_exceeded.
  const legacy = await describeVoiceFailure(json(401, { status: "quota_exceeded", message: "sk_live_SECRET has 0" }), "speech");
  assert.match(legacy, /out of credits/);
  assert.doesNotMatch(legacy, /SECRET/);
  assert.match(await describeVoiceFailure(json(403, { code: "voice_access_denied", message: "Library voice" }), "speech"), /plan doesn't cover this voice.*Library voice/);
  assert.match(await describeVoiceFailure(json(400, { code: "text_too_long", message: "too long" }), "speech"), /too long for this model/);
  assert.match(await describeVoiceFailure(json(429, "Too many concurrent requests"), "speech"), /one at a time/);
  assert.match(await describeVoiceFailure(json(404, { status: "voice_not_found", message: "nope" }), "speech"), /voice_list/);
  assert.match(await describeVoiceFailure(json(422, [{ msg: "text too long" }]), "speech"), /text too long/);
  assert.match(await describeVoiceFailure(new Response("oops", { status: 500 }), "voices"), /HTTP 500.*Retry once/);
});

test("voice list url: the account's own voices or the library with its filters", () => {
  assert.equal(voicesUrl({ source: "account", limit: 10, search: "calm" }), "https://api.elevenlabs.io/v2/voices?page_size=10&search=calm");
  assert.equal(
    voicesUrl({ source: "library", limit: 5, language: "JA", gender: "female", age: "young", useCase: "narrative_story" }),
    "https://api.elevenlabs.io/v1/shared-voices?page_size=5&language=ja&gender=female&age=young&use_cases=narrative_story",
  );
  assert.equal(voicesUrl({ source: "library", limit: 30, page: 2 }), "https://api.elevenlabs.io/v1/shared-voices?page_size=30&page=2");
});

test("voice summary: labels from either listing in one shape", () => {
  assert.deepEqual(
    summarizeVoice(
      {
        voice_id: "a1",
        name: "Rachel",
        category: "premade",
        labels: { gender: "female", age: "young", accent: "american", "use case": "narration", description: "calm" },
        verified_languages: [{ language: "en" }, { language: "ja" }],
        preview_url: "https://example.com/a1.mp3",
      },
      "account",
    ),
    {
      voice_id: "a1",
      name: "Rachel",
      source: "account",
      category: "premade",
      gender: "female",
      age: "young",
      accent: "american",
      languages: ["en", "ja"],
      use_case: "narration",
      description: "calm",
      preview_url: "https://example.com/a1.mp3",
      public_owner_id: null,
    },
  );
  const shared = summarizeVoice(
    { voice_id: "s1", name: "Kenji", public_owner_id: "own1", gender: "male", language: "ja", use_case: "informative_educational" },
    "library",
  );
  assert.equal(shared?.public_owner_id, "own1");
  assert.deepEqual(shared?.languages, ["ja"]);
  assert.equal(summarizeVoice({ name: "no id" }, "account"), null);
});

test("voice_list: searches, then adds a chosen library voice", async () => {
  fakeFetch((url) => {
    if (url.includes("/v1/shared-voices")) {
      return new Response(
        JSON.stringify({ voices: [{ voice_id: "s1", name: "Kenji", public_owner_id: "own1", language: "ja" }], has_more: true }),
        { status: 200 },
      );
    }
    if (url.includes("/v1/voices/add/own1/s1")) return new Response(JSON.stringify({ voice_id: "new1" }), { status: 200 });
    return new Response("{}", { status: 404 });
  });
  const found = await execute<{ voices: { voice_id: string }[]; has_more: boolean }>(voiceListTool, {
    source: "library",
    language: "ja",
  });
  assert.deepEqual(found.voices.map((v) => v.voice_id), ["s1"]);
  assert.equal(found.has_more, true);
  assert.equal(calls[0]!.init?.method, undefined);

  const added = await execute<{ added_voice_id: string }>(voiceListTool, {
    addToAccount: { voiceId: "s1", publicOwnerId: "own1", name: "Kenji (news)" },
  });
  assert.equal(added.added_voice_id, "new1");
  assert.equal(calls.length, 2);
  assert.equal(calls[1]!.init?.method, "POST");
  assert.deepEqual(JSON.parse(String(calls[1]!.init?.body)), { new_name: "Kenji (news)" });
});
