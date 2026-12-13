import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";

import {
  MAX_KEYTERMS,
  buildScribeForm,
  buildSpeakerTurns,
  describeScribeFailure,
  formatTimestamp,
  meetingTranscriptPaths,
  readTranscriptMeta,
  renderTranscript,
  resolveMeetingMimeType,
  sanitizeKeyterms,
  transcribeMeetingTool,
  type ScribeWord,
} from "./transcribe-meeting";

// Offline: the one case that reaches the network swaps global fetch for a fake
// ElevenLabs, so the suite covers the request, the transcript and the cache
// without a key or a recording.

const AGENT_SLUG = "minutes-agent";
const REL_DIR = "users/u/workspace/t1/attachments/d1";
const REL_AUDIO = `${REL_DIR}/standup.m4a`;
const REL_TRANSCRIPT = `${REL_DIR}/transcript-standup.speakers.md`;
const REL_WORDS = `${REL_DIR}/transcript-standup.speakers.json`;

let root: string;
let agentRoot: string;
const savedEnv: Record<string, string | undefined> = {};
const realFetch = globalThis.fetch;

type MeetingResult = {
  text: string;
  truncated: boolean;
  transcript_path: string | null;
  words_path: string | null;
  speakers: number;
  duration_seconds: number | null;
  language: string | null;
  cached: boolean;
  keyterms_dropped: string[];
};

async function run(input: unknown, slug: string | null = AGENT_SLUG): Promise<MeetingResult> {
  const execute = transcribeMeetingTool.execute as unknown as (
    input: unknown,
    context: unknown,
  ) => Promise<MeetingResult>;
  return execute(input, {
    agent: slug ? { agentId: slug } : undefined,
    requestContext: { get: () => undefined },
  } as never);
}

const word = (text: string, start: number, speaker: string, type = "word"): ScribeWord => ({
  text,
  start,
  end: start + 0.4,
  type,
  speaker_id: speaker,
});

beforeEach(async () => {
  for (const key of ["MASTRA_ROOT", "TENANT_ID", "FUNFO_GATEWAY_SECRET", "ELEVENLABS_API_KEY"]) {
    savedEnv[key] = process.env[key];
  }
  root = await mkdtemp(join(tmpdir(), "transcribe-meeting-test-"));
  agentRoot = join(root, "agents", AGENT_SLUG);
  await mkdir(join(agentRoot, REL_DIR), { recursive: true });
  await writeFile(join(agentRoot, REL_AUDIO), "not-really-m4a-bytes");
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

test("speaker turns: labels follow first speaking order; Japanese joins without spaces", () => {
  const { turns, speakers } = buildSpeakerTurns([
    word("本日", 0, "speaker_3"),
    word("は", 0.4, "speaker_3"),
    word("よろしく", 0.8, "speaker_3"),
    word("お願いします。", 1.2, "speaker_3"),
    word("はい", 2, "speaker_0"),
    word("、", 2.4, "speaker_0", "word"),
    word("お願いします。", 2.6, "speaker_0"),
    word("では", 4, "speaker_3"),
  ]);
  assert.equal(speakers, 2);
  assert.deepEqual(
    turns.map((t) => [t.speaker, t.start, t.text]),
    [
      ["Speaker 1", 0, "本日はよろしくお願いします。"],
      ["Speaker 2", 2, "はい、お願いします。"],
      ["Speaker 1", 4, "では"],
    ],
  );
});

test("speaker turns: English keeps its spacing tokens; a long pause starts a new line", () => {
  const { turns } = buildSpeakerTurns([
    word("Let's", 0, "speaker_0"),
    { text: " ", type: "spacing", speaker_id: "speaker_0" },
    word("start.", 0.5, "speaker_0"),
    word("Okay,", 40, "speaker_0"),
    { text: " ", type: "spacing", speaker_id: "speaker_0" },
    word("next.", 40.5, "speaker_0"),
  ]);
  assert.deepEqual(turns.map((t) => [t.start, t.text]), [
    [0, "Let's start."],
    [40, "Okay, next."],
  ]);
});

test("speaker turns: a monologue gets a fresh timestamp at a sentence end after 90 s", () => {
  const words: ScribeWord[] = [];
  // One word every 10 s (no pause long enough to split), a sentence end on
  // every odd word: the first sentence end past 90 s is at 90 s, so the line
  // breaks before the word at 100 s.
  for (let i = 0; i < 12; i += 1) words.push(word(i % 2 === 1 ? "です。" : "説明", i * 10, "speaker_0"));
  const { turns } = buildSpeakerTurns(words);
  assert.ok(turns.length >= 2, "split the long turn");
  assert.ok(turns.every((t) => t.speaker === "Speaker 1"));
  assert.ok(turns[0]!.text.endsWith("です。"));
});

test("timestamps read as H:MM:SS", () => {
  assert.equal(formatTimestamp(0), "0:00:00");
  assert.equal(formatTimestamp(3723.9), "1:02:03");
  assert.equal(formatTimestamp(null), "?:??:??");
});

test("the transcript header round-trips its metadata for the cache", () => {
  const rendered = renderTranscript(
    { language_code: "ja", audio_duration_secs: 61, words: [word("はい", 1, "speaker_0")] },
    REL_AUDIO,
  );
  assert.match(rendered.markdown, /\[0:00:01\] Speaker 1: はい/);
  assert.deepEqual(readTranscriptMeta(rendered.markdown), {
    model: "scribe_v3",
    duration: 61,
    speakers: 1,
    language: "ja",
  });
  assert.equal(readTranscriptMeta("no header"), null);
});

test("keyterms: forbidden characters stripped, over-long and over-count dropped, duplicates merged", () => {
  const { terms, dropped } = sanitizeKeyterms([
    "田中",
    "Agent [OS]",
    "agent os",
    "a very long product name with too many words",
    "x".repeat(51),
    "  ",
  ]);
  assert.deepEqual(terms, ["田中", "Agent OS"]);
  assert.deepEqual(dropped, ["a very long product name with too many words", "x".repeat(51)]);
  const many = sanitizeKeyterms(Array.from({ length: MAX_KEYTERMS + 3 }, (_, i) => `term${i}`));
  assert.equal(many.terms.length, MAX_KEYTERMS);
  assert.equal(many.dropped.length, 3);
});

test("formats: extension decides, video is accepted, anything else is refused with the fix", () => {
  assert.equal(resolveMeetingMimeType("a/b.M4A", undefined), "audio/mp4");
  assert.equal(resolveMeetingMimeType("a/b.mov", undefined), "video/quicktime");
  assert.equal(resolveMeetingMimeType("a/clip", "video/mp4"), "video/mp4");
  assert.throws(() => resolveMeetingMimeType("a/b.pdf", "application/pdf"), /OCR/);
  assert.throws(() => resolveMeetingMimeType("a/clip", undefined), /mimeType/);
});

test("paths sit next to the recording and never collide with transcribe_audio's", () => {
  const paths = meetingTranscriptPaths(REL_AUDIO, "/root");
  assert.equal(paths.rel, REL_TRANSCRIPT);
  assert.equal(paths.wordsRel, REL_WORDS);
  assert.equal(meetingTranscriptPaths("rec.wav", "/root").rel, "transcript-rec.speakers.md");
});

test("the form asks for diarization and word timestamps, with hints only when given", async () => {
  const form = await buildScribeForm({
    absPath: join(agentRoot, REL_AUDIO),
    fileName: "standup.m4a",
    mimeType: "audio/mp4",
    numSpeakers: 4,
    language: "JA",
    otherLanguages: ["en", "ja"],
    keyterms: ["田中", "Agent OS"],
  });
  assert.equal(form.get("model_id"), "scribe_v3");
  assert.equal(form.get("diarize"), "true");
  assert.equal(form.get("timestamps_granularity"), "word");
  assert.equal(form.get("num_speakers"), "4");
  assert.equal(form.get("language_code"), "ja");
  assert.deepEqual(form.getAll("secondary_language_codes"), ["en"]);
  assert.deepEqual(form.getAll("keyterms"), ["田中", "Agent OS"]);
  const file = form.get("file") as File;
  assert.equal(file.name, "standup.m4a");
  assert.equal(file.type, "audio/mp4");

  const bare = await buildScribeForm({
    absPath: join(agentRoot, REL_AUDIO),
    fileName: "standup.m4a",
    mimeType: "audio/mp4",
    otherLanguages: [],
    keyterms: [],
  });
  assert.equal(bare.get("num_speakers"), null);
  assert.equal(bare.get("language_code"), null);
  assert.equal(bare.getAll("keyterms").length, 0);
});

test("failures read as instructions, and an auth failure echoes nothing from the body", async () => {
  const auth = await describeScribeFailure(
    new Response(JSON.stringify({ detail: { message: "key xi-abc123 invalid" } }), { status: 401 }),
  );
  assert.match(auth, /Settings → Keychain/);
  assert.doesNotMatch(auth, /xi-abc123/);

  const quota = await describeScribeFailure(
    new Response(JSON.stringify({ detail: { status: "quota_exceeded", message: "Out of credits." } }), { status: 429 }),
  );
  assert.match(quota, /quota_exceeded: Out of credits\./);

  const invalid = await describeScribeFailure(
    new Response(JSON.stringify({ detail: [{ loc: ["body", "keyterms"], msg: "bad keyterm" }] }), { status: 422 }),
  );
  assert.match(invalid, /bad keyterm/);
});

test("end to end: one request, transcript and words written, second call served from the cache", async () => {
  let calls = 0;
  let seenKey: string | null = null;
  globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    calls += 1;
    seenKey = new Headers(init?.headers).get("xi-api-key");
    return new Response(
      JSON.stringify({
        language_code: "jpn",
        audio_duration_secs: 75,
        text: "おはようございます。はい。",
        words: [word("おはようございます。", 0.5, "speaker_1"), word("はい。", 3, "speaker_0")],
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }) as typeof fetch;

  const first = await run({ workspacePath: REL_AUDIO, language: "ja", keyterms: ["田中"] });
  assert.equal(calls, 1);
  assert.equal(seenKey, "xi-test");
  assert.equal(first.cached, false);
  assert.equal(first.speakers, 2);
  assert.equal(first.duration_seconds, 75);
  assert.equal(first.language, "jpn");
  assert.equal(first.transcript_path, REL_TRANSCRIPT);
  assert.equal(first.words_path, REL_WORDS);
  assert.match(first.text, /^\[0:00:00\] Speaker 1: おはようございます。\n\n\[0:00:03\] Speaker 2: はい。$/);
  const saved = await readFile(join(agentRoot, REL_TRANSCRIPT), "utf8");
  assert.match(saved, /^<!-- transcribe_meeting /);

  delete process.env.ELEVENLABS_API_KEY; // the cache needs no key
  const second = await run({ workspacePath: REL_AUDIO });
  assert.equal(calls, 1);
  assert.equal(second.cached, true);
  assert.equal(second.speakers, 2);
  assert.equal(second.text, first.text);
});

test("no key: a clear instruction, and nothing is sent", async () => {
  delete process.env.ELEVENLABS_API_KEY;
  globalThis.fetch = (async () => {
    throw new Error("must not be called");
  }) as typeof fetch;
  await assert.rejects(run({ workspacePath: REL_AUDIO }), /Settings → Keychain → ElevenLabs/);
});

test("a missing file and an escaping path are refused", async () => {
  await assert.rejects(run({ workspacePath: `${REL_DIR}/nope.m4a` }), /No file at workspace path/);
  await assert.rejects(run({ workspacePath: "../../etc/passwd.wav" }), /escapes the workspace root/);
});
