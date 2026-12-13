import assert from "node:assert/strict";
import { test } from "node:test";

import {
  MAX_TRANSCRIBE_BYTES,
  TRANSCRIBE_MODEL,
  describeAudio,
  hasTranscriptionCredential,
  isAudioMimeType,
  transcribeAudio,
  uploadMediaType,
} from "./voice-transcribe";

// The parts that decide what the AGENT ends up reading are pure, so they are
// testable without a network or an API key. The transcription call itself is
// not mocked here — what matters is that every failure path still produces a
// note the agent can act on, and that none of them throw.

test("audio detection covers what the channels actually deliver", () => {
  // LINE voice notes; Lark/Feishu Opus-in-OGG; mp4-wrapped recordings.
  for (const mimeType of [
    "audio/x-m4a",
    "audio/aac",
    "audio/mpeg",
    "audio/ogg",
    "audio/opus",
    "audio/wav",
    "video/mp4",
    "audio/ogg; codecs=opus",
    "AUDIO/MPEG",
  ]) {
    assert.equal(isAudioMimeType(mimeType), true, mimeType);
  }
});

test("audio detection does not swallow the file and image lanes", () => {
  for (const mimeType of [
    "image/png",
    "image/jpeg",
    "application/pdf",
    "application/octet-stream",
    "text/csv",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    undefined,
    null,
    "",
  ]) {
    assert.equal(isAudioMimeType(mimeType), false, String(mimeType));
  }
});

test("the note names the saved path and the tool — never a transcript", () => {
  const note = describeAudio({
    relPath: "line-inbound/m1/audio.m4a",
    mimeType: "audio/x-m4a",
    bytes: 41231,
    durationSeconds: 7.4,
  });
  assert.match(note, /voice message, 0:07/);
  // The path is both the tool's input and the recording the agent may need
  // to forward — it must appear verbatim.
  assert.match(note, /line-inbound\/m1\/audio\.m4a/);
  // Tool-only design: hydration never transcribes; the agent is pointed at
  // the tool by its exact id.
  assert.match(note, /transcribe_audio/);
  assert.match(note, /workspacePath/);
  // An agent WITHOUT the tool must stay honest about an unheard message.
  assert.match(note, /could not hear it and ask them to send text/);
});

test("duration is omitted rather than faked when the platform withholds it", () => {
  const note = describeAudio({
    relPath: "lark-inbound/m2/file_v3_x.ogg",
    mimeType: "audio/ogg",
    bytes: 900,
  });
  assert.match(note, /^\[voice message — audio saved to workspace path:/);
});

test("a missing key degrades to a note instead of throwing into the message path", async () => {
  const had = process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  try {
    assert.equal(hasTranscriptionCredential(), false);
    const result = await transcribeAudio({
      bytes: Buffer.from("not really audio"),
      mimeType: "audio/x-m4a",
    });
    assert.deepEqual(result, { ok: false, reason: "no-credential" });
  } finally {
    if (had !== undefined) process.env.OPENAI_API_KEY = had;
  }
});

// The SDK picks `response_format` from a hardcoded model allow-list that
// `gpt-transcribe` is not on, and only does so when providerOptions is present.
// A bare call therefore sends neither — but "let's just pass language: 'ja'"
// is a very natural future edit that would silently start sending
// `verbose_json` and break every transcription. Lock the wire format down.
test("the request stays bare — no response_format is sent for gpt-transcribe", async () => {
  const hadKey = process.env.OPENAI_API_KEY;
  const realFetch = globalThis.fetch;
  process.env.OPENAI_API_KEY = "sk-test-not-a-real-key";
  const seen: string[] = [];
  globalThis.fetch = (async (_url: unknown, init: { body?: FormData }) => {
    for (const [key] of (init?.body as FormData).entries()) seen.push(key);
    return new Response(JSON.stringify({ text: "hello" }), {
      headers: { "content-type": "application/json" },
    });
  }) as unknown as typeof fetch;
  try {
    const result = await transcribeAudio({
      bytes: Buffer.from("RIFF....WAVEfmt "),
      mimeType: "audio/wav",
    });
    assert.deepEqual(result, { ok: true, text: "hello" });
    assert.ok(seen.includes("model"), `expected a model field, got ${seen.join(",")}`);
    assert.ok(seen.includes("file"), `expected a file field, got ${seen.join(",")}`);
    assert.ok(
      !seen.includes("response_format"),
      `response_format must not be sent for ${TRANSCRIBE_MODEL} — the SDK would default it to verbose_json`,
    );
  } finally {
    globalThis.fetch = realFetch;
    if (hadKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = hadKey;
  }
});

test("an oversized clip is rejected before it costs a request", async () => {
  const had = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "sk-test-not-used";
  try {
    const result = await transcribeAudio({
      // Allocated, not filled — this must never reach the network.
      bytes: Buffer.alloc(MAX_TRANSCRIBE_BYTES + 1),
      mimeType: "audio/mpeg",
    });
    assert.deepEqual(result, { ok: false, reason: "too-large" });
  } finally {
    if (had === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = had;
  }
});

// The first bytes of real files (ffmpeg output, 2026-11-19).
const HEADERS = {
  m4a: "0000001c667479704d344120",
  mp4: "000000206674797069736f6d",
  mov: "000000146674797071742020",
  wav: "52494646801e030057415645",
  ogg: "4f6767530002000000000000",
  flac: "664c61430000002209000900",
  webm: "1a45dfa39f4286810142f781",
} as const;
const clip = (kind: keyof typeof HEADERS) => Buffer.concat([Buffer.from(HEADERS[kind], "hex"), Buffer.alloc(64)]);

/** Run one transcription against a stand-in endpoint and report what was uploaded. */
async function upload(bytes: Buffer, respond: () => Response) {
  const hadKey = process.env.OPENAI_API_KEY;
  const realFetch = globalThis.fetch;
  const realWarn = console.warn;
  process.env.OPENAI_API_KEY = "sk-test-not-a-real-key";
  let fileName: string | null = null;
  globalThis.fetch = (async (_url: unknown, init: { body?: FormData }) => {
    fileName = ((init?.body as FormData).get("file") as File).name;
    return respond();
  }) as unknown as typeof fetch;
  console.warn = () => {};
  try {
    return { result: await transcribeAudio({ bytes, mimeType: "n/a" }), fileName: fileName as string | null };
  } finally {
    console.warn = realWarn;
    globalThis.fetch = realFetch;
    if (hadKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = hadKey;
  }
}
const heard = () => new Response(JSON.stringify({ text: "hello" }), { headers: { "content-type": "application/json" } });
const refused = (status: number, message: string) => () =>
  new Response(JSON.stringify({ error: { message, type: "invalid_request_error" } }), {
    status,
    headers: { "content-type": "application/json" },
  });

// The SDK looks for MP4's `ftyp` at byte 0, where no real file has it, and
// fell back to naming the upload `audio.wav`. gpt-transcribe refuses that
// with "This model does not support the format you provided", so every m4a
// voice note and every video failed.
test("an m4a, an mp4 and a mov are uploaded as audio.m4a, never as audio.wav", async () => {
  for (const kind of ["m4a", "mp4", "mov"] as const) {
    assert.equal(uploadMediaType(clip(kind)), "audio/mp4", kind);
    const sent = await upload(clip(kind), heard);
    assert.deepEqual(sent.result, { ok: true, text: "hello" }, kind);
    assert.equal(sent.fileName, "audio.m4a", kind);
  }
});

test("the formats the SDK already labels correctly are left to it", async () => {
  for (const [kind, name] of [["wav", "audio.wav"], ["ogg", "audio.ogg"], ["flac", "audio.flac"], ["webm", "audio.webm"]] as const) {
    assert.equal(uploadMediaType(clip(kind)), null, kind);
    assert.equal((await upload(clip(kind), heard)).fileName, name, kind);
  }
  assert.equal(uploadMediaType(Buffer.alloc(0)), null, "an empty file");
});

test("a refusal of the file is told apart from a problem with the key", async () => {
  for (const message of [
    "This model does not support the format you provided.",
    "Unsupported file format aac",
    "Audio file might be corrupted or unsupported",
  ]) {
    const sent = await upload(Buffer.from("fff15c40405ffcde", "hex"), refused(400, message));
    assert.deepEqual(sent.result, { ok: false, reason: "unsupported-format" }, message);
  }
  const badKey = await upload(clip("wav"), refused(401, "Incorrect API key provided."));
  assert.deepEqual(badKey.result, { ok: false, reason: "failed" });
  const badRequest = await upload(clip("wav"), refused(400, "Invalid model."));
  assert.deepEqual(badRequest.result, { ok: false, reason: "failed" });
});
