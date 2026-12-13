import assert from "node:assert/strict";
import { test } from "node:test";
import { AudioInputRecorder, type RecordingPhase } from "./recorder";
import { AUDIO_INPUT_MAX_BYTES } from "./protocol";

function fixture(options: { stream?: Promise<MediaStream>; transcribe?: (blob: Blob, signal: AbortSignal) => Promise<string> } = {}) {
  let stops = 0;
  let calls = 0;
  const phases: RecordingPhase[] = [];
  const texts: string[] = [];
  const errors: string[] = [];
  const stream = { getTracks: () => [{ stop: () => { stops++; } }] } as unknown as MediaStream;
  const fake = {
    state: "inactive", mimeType: "audio/mp4",
    ondataavailable: null as MediaRecorder["ondataavailable"],
    onstop: null as MediaRecorder["onstop"],
    start() { fake.state = "recording"; },
    stop() {
      fake.state = "inactive";
      queueMicrotask(() => {
        fake.ondataavailable?.call(media, { data: new Blob(["recording"]) } as BlobEvent);
        void fake.onstop?.call(media, new Event("stop"));
      });
    },
  };
  const media = fake as unknown as MediaRecorder;
  const session = new AudioInputRecorder({
    getStream: () => options.stream ?? Promise.resolve(stream),
    createRecorder: () => media,
    transcribe: async (blob, signal) => {
      calls++;
      return options.transcribe ? options.transcribe(blob, signal) : "hello";
    },
    onPhase: (phase) => phases.push(phase), onText: (text) => texts.push(text), onError: (error) => errors.push(error),
  });
  return { session, media, stream, phases, texts, errors, stops: () => stops, calls: () => calls };
}
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

test("stop releases the microphone and returns text once without sending a message", async () => {
  const f = fixture({ transcribe: async (blob) => {
    assert.equal(blob.type, "audio/mp4"); assert.equal(await blob.text(), "recording"); return "日本語 中文 English";
  } });
  await f.session.start(); f.session.stop(); f.session.stop(); await flush();
  assert.deepEqual(f.texts, ["日本語 中文 English"]); assert.equal(f.calls(), 1); assert.equal(f.stops(), 1);
  assert.equal(f.phases.at(-1), "idle");
});

test("navigation/cancel during the permission prompt closes the late microphone", async () => {
  let grant!: (stream: MediaStream) => void;
  const f = fixture({ stream: new Promise((resolve) => { grant = resolve; }) });
  const starting = f.session.start(); f.session.cancel(); grant(f.stream); await starting;
  assert.equal(f.stops(), 1); assert.equal(f.calls(), 0); assert.deepEqual(f.texts, []);
});

test("cancel aborts transcription and ignores even a late successful response", async () => {
  let finish!: (text: string) => void;
  let signal: AbortSignal | undefined;
  const f = fixture({ transcribe: async (_blob, s) => {
    signal = s; return new Promise((resolve) => { finish = resolve; });
  } });
  await f.session.start(); f.session.stop(); await flush(); f.session.cancel();
  assert.equal(signal?.aborted, true); finish("wrong conversation"); await flush();
  assert.deepEqual(f.texts, []); assert.deepEqual(f.errors, []);
});

test("cancel while recording and oversized recordings never upload", async () => {
  for (const oversized of [false, true]) {
    const f = fixture(); await f.session.start();
    if (oversized) f.media.ondataavailable?.call(f.media, { data: new Blob([new Uint8Array(AUDIO_INPUT_MAX_BYTES + 1)]) } as BlobEvent);
    else f.session.cancel();
    await flush(); assert.equal(f.calls(), 0); assert.equal(f.stops(), 1);
    assert.equal(f.errors.length, oversized ? 1 : 0);
  }
});

test("microphone denial returns to idle with an actionable error", async () => {
  const f = fixture({ stream: Promise.reject(new DOMException("denied", "NotAllowedError")) });
  await f.session.start(); assert.equal(f.phases.at(-1), "idle"); assert.match(f.errors[0], /access was denied/);
});

test("recording automatically stops at three minutes", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = fixture(); await f.session.start(); t.mock.timers.tick(180_000); await flush();
  assert.equal(f.calls(), 1); assert.equal(f.stops(), 1); assert.equal(f.phases.at(-1), "idle");
});
