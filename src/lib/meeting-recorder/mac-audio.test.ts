import assert from "node:assert/strict";
import { test } from "node:test";

import {
  LEAD_SECONDS,
  MacAudioError,
  decodePcm16,
  fitRate,
  nextStartFrame,
  openMacSystemAudio,
  type MacAudioDeps,
  type MacAudioMessage,
} from "./mac-audio";

/** 16-bit samples as the app sends them: low byte first, base64. */
function pcm(samples: number[]): string {
  const bytes = Buffer.alloc(samples.length * 2);
  samples.forEach((sample, i) => bytes.writeInt16LE(sample, i * 2));
  return bytes.toString("base64");
}

test("the app's samples become numbers from -1 to 1, negatives included", () => {
  const got = decodePcm16(pcm([0, 16384, -16384, 32767, -32768]));
  assert.deepEqual([...got].map((v) => Number(v.toFixed(4))), [0, 0.5, -0.5, 1, -1]);
  assert.equal(decodePcm16("").length, 0);
});

test("a Mac running faster than Web Audio takes is averaged down; any other rate is left alone", () => {
  const sound = new Float32Array(new ArrayBuffer(16));
  sound.set([0.2, 0.4, -0.2, -0.4]);
  assert.equal(fitRate(sound, 48_000).samples, sound);
  const halved = fitRate(sound, 192_000);
  assert.equal(halved.rate, 96_000);
  assert.deepEqual([...halved.samples].map((v) => Number(v.toFixed(3))), [0.3, -0.3]);
  assert.equal(fitRate(sound, 176_400).rate, 88_200);
});

test("pieces follow each other frame after frame, and start afresh only after the line ran dry", () => {
  const rate = 48_000;
  // The first piece: a little ahead of now.
  const first = nextStartFrame(null, 10, rate);
  assert.equal(first, Math.ceil(10 * rate + LEAD_SECONDS * rate));
  // The next one is due later than now: exactly where the last one ended.
  assert.equal(nextStartFrame(first + 4_800, 10.1, rate), first + 4_800);
  // A late delivery: the line ran dry, so it starts again ahead of now.
  assert.equal(nextStartFrame(first + 4_800, 11, rate), Math.ceil(11 * rate + LEAD_SECONDS * rate));
  // After a busy spell seconds of sound are waiting. They stay in line: none is dropped to catch up.
  assert.equal(nextStartFrame(15 * rate, 10, rate), 15 * rate);
});

type Played = { start: number; frames: number; rate: number };

/** A window and an audio context that only keep what they were asked. */
function fakeWindow(options: { state?: AudioContextState; tell?: boolean } = {}) {
  let hear: (message: MacAudioMessage) => void = () => undefined;
  const told: unknown[] = [];
  const played: Played[] = [];
  const track = Object.assign(new EventTarget(), { stopped: false, stop() { track.stopped = true; } });
  const context = Object.assign(new EventTarget(), {
    sampleRate: 48_000,
    currentTime: 5,
    state: options.state ?? ("running" as AudioContextState),
    closed: false,
    resume: async () => undefined,
    close: async () => { context.closed = true; },
    createMediaStreamDestination: () => ({ channelCount: 2, stream: { getAudioTracks: () => [track] } }),
    createBuffer: (_channels: number, frames: number, rate: number) => ({
      duration: frames / rate, frames, rate, copyToChannel: () => undefined,
    }),
    createBufferSource: () => {
      const source = {
        buffer: null as { frames: number; rate: number } | null,
        connect: () => undefined,
        start: (at: number) => played.push({ start: at, frames: source.buffer!.frames, rate: source.buffer!.rate }),
      };
      return source;
    },
  });
  const deps: MacAudioDeps = {
    tell: (message) => { told.push(message); return options.tell !== false; },
    listen: (handler) => { hear = handler; return () => { hear = () => undefined; }; },
    createContext: (rate) => { context.sampleRate = rate; return context as unknown as AudioContext; },
    startTimeoutMs: 50,
    runTimeoutMs: 20,
  };
  return { deps, told, played, track, context, say: (message: MacAudioMessage) => hear(message) };
}

test("the page asks, waits for the app, and then plays every piece right after the one before", async () => {
  const mac = fakeWindow();
  const opening = openMacSystemAudio(mac.deps);
  assert.deepEqual(mac.told, [{ audio: "start" }]);
  mac.say({ state: "started", rate: 48_000 });
  const stream = await opening;
  assert.equal(stream.getAudioTracks()[0], mac.track as unknown as MediaStreamTrack);

  const tenth = pcm(new Array(4_800).fill(1_000));
  mac.say({ pcm: tenth, rate: 48_000 });
  mac.say({ pcm: tenth, rate: 48_000 });
  mac.say({ pcm: tenth, rate: 48_000 });
  assert.equal(mac.played.length, 3);
  const frames = mac.played.map((piece) => Math.floor(piece.start * 48_000));
  assert.equal(frames[0], nextStartFrame(null, 5, 48_000));
  assert.equal(frames[1], frames[0]! + 4_800);
  assert.equal(frames[2], frames[1]! + 4_800);
});

test("letting the stream go tells the app to stop, once", async () => {
  const mac = fakeWindow();
  const opening = openMacSystemAudio(mac.deps);
  mac.say({ state: "started", rate: 44_100 });
  const stream = await opening;
  stream.getAudioTracks()[0]!.stop();
  stream.getAudioTracks()[0]!.stop();
  assert.deepEqual(mac.told, [{ audio: "start" }, { audio: "stop" }]);
  assert.equal(mac.track.stopped, true);
  assert.equal(mac.context.closed, true);
  // Sound that arrives afterwards is not played.
  mac.say({ pcm: pcm([1, 2, 3]), rate: 44_100 });
  assert.equal(mac.played.length, 0);
});

test("when the app stops by itself the track ends, as a shared tab's does", async () => {
  const mac = fakeWindow();
  const opening = openMacSystemAudio(mac.deps);
  mac.say({ state: "started", rate: 48_000 });
  const stream = await opening;
  let ended = 0;
  stream.getAudioTracks()[0]!.addEventListener("ended", () => ended++);
  mac.say({ state: "stopped" });
  assert.equal(ended, 1);
  assert.equal(mac.context.closed, true);
});

test("a start that fails, never answers or cannot play says so, and the app is told to stop", async () => {
  const failed = fakeWindow();
  const failing = openMacSystemAudio(failed.deps);
  failed.say({ state: "failed", detail: "could not make the tap (Core Audio -1)" });
  await assert.rejects(failing, (error: unknown) => error instanceof MacAudioError && !error.refused && /make the tap/.test(error.message));
  assert.deepEqual(failed.told, [{ audio: "start" }, { audio: "stop" }]);

  // The person has not allowed it: said as that, so the page can say where to.
  const refused = fakeWindow();
  const refusing = openMacSystemAudio(refused.deps);
  refused.say({ state: "failed", reason: "refused", detail: "the person has not allowed it" });
  await assert.rejects(refusing, (error: unknown) => error instanceof MacAudioError && error.refused);

  const silent = fakeWindow();
  await assert.rejects(openMacSystemAudio(silent.deps), (error: unknown) => error instanceof MacAudioError && /in time/.test(error.message));
  assert.deepEqual(silent.told.at(-1), { audio: "stop" });

  const none = fakeWindow({ tell: false });
  await assert.rejects(openMacSystemAudio(none.deps), MacAudioError);

  // A context that never runs would record silence: that is a failure, not a recording.
  const asleep = fakeWindow({ state: "suspended" });
  const waiting = openMacSystemAudio(asleep.deps);
  asleep.say({ state: "started", rate: 48_000 });
  await assert.rejects(waiting, (error: unknown) => error instanceof MacAudioError && /played into/.test(error.message));
  assert.deepEqual(asleep.told.at(-1), { audio: "stop" });
  assert.equal(asleep.context.closed, true);
});
