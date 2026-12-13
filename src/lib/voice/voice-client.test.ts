import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { pcm16Base64ToFloat } from "./pcm";
import { VoiceClient, type VoiceStatus } from "./voice-client";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

function browser(t: TestContext, options: { permission?: Promise<MediaStream>; module?: Promise<void> } = {}) {
  const track = { enabled: true, stops: 0, stop() { this.stops++; } };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] } as unknown as MediaStream;
  const sockets: Socket[] = [];
  const contexts: Context[] = [];
  const worklets: Worklet[] = [];
  const socketCreated = deferred<Socket>();
  const moduleRequested = deferred<void>();

  class Socket extends EventTarget {
    static OPEN = 1;
    readyState = 0;
    sent: { type: string; audio?: string }[] = [];
    constructor() { super(); sockets.push(this); socketCreated.resolve(this); }
    send(message: string) { this.sent.push(JSON.parse(message)); }
    open() { this.readyState = 1; this.dispatchEvent(new Event("open")); }
    close() { this.readyState = 3; this.dispatchEvent(new Event("close")); }
  }
  class Context {
    closed = false;
    destination = {};
    audioWorklet = { addModule: () => { moduleRequested.resolve(); return options.module ?? Promise.resolve(); } };
    constructor() { contexts.push(this); }
    createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
    async close() { this.closed = true; }
  }
  class Worklet {
    port = { onmessage: (_event: { data: Float32Array }) => {}, close() {} };
    constructor() { worklets.push(this); }
    connect() {}
    disconnect() {}
  }
  for (const [name, value] of Object.entries({
    navigator: { mediaDevices: { getUserMedia: () => options.permission ?? Promise.resolve(stream) } },
    WebSocket: Socket, AudioContext: Context, AudioWorkletNode: Worklet,
  })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, name, original);
      else Reflect.deleteProperty(globalThis, name);
    });
  }
  return { track, stream, sockets, contexts, worklets, socketCreated, moduleRequested };
}

const input = { wsUrl: "wss://voice.example.test", token: "test-token", agentSlug: "test-agent" };

test("mute disables the microphone and silences queued frames; unmute resumes audio", async (t) => {
  const b = browser(t);
  const levels: number[] = [];
  const client = new VoiceClient({ onAudioLevel: (level) => levels.push(level) });
  const starting = client.start(input);
  const socket = await b.socketCreated.promise;
  socket.open();
  await starting;
  const capture = b.worklets[0].port;
  const frame = new Float32Array([0.5, -0.5]);
  client.setMuted(true);
  assert.equal(b.track.enabled, false);
  assert.equal(levels.at(-1), 0);
  capture.onmessage({ data: frame });
  assert.deepEqual([...pcm16Base64ToFloat(socket.sent.at(-1)!.audio!)], [0, 0]);

  client.setMuted(false);
  assert.equal(b.track.enabled, true);
  capture.onmessage({ data: frame });
  assert.ok(pcm16Base64ToFloat(socket.sent.at(-1)!.audio!)[0] > 0.49);
  await client.stop();
  assert.equal(b.track.stops, 1);
  assert.ok(b.contexts.every((context) => context.closed));
  const sent = socket.sent.length;
  capture.onmessage({ data: frame });
  assert.equal(socket.sent.length, sent, "late worklet frames cannot escape after hang-up");
});

test("ending during the permission prompt releases a late microphone without opening a socket", async (t) => {
  const permission = deferred<MediaStream>();
  const b = browser(t, { permission: permission.promise });
  const states: VoiceStatus[] = [];
  const client = new VoiceClient({ onStatus: (status) => states.push(status) });
  const starting = client.start(input);
  await client.stop();
  permission.resolve(b.stream);
  await starting;
  assert.equal(b.track.stops, 1);
  assert.equal(b.sockets.length, 0);
  assert.deepEqual(states, ["connecting", "closed"]);
});

test("ending while the audio module loads cannot restart capture", async (t) => {
  const module = deferred<void>();
  const b = browser(t, { module: module.promise });
  const states: VoiceStatus[] = [];
  const client = new VoiceClient({ onStatus: (status) => states.push(status) });
  const starting = client.start(input);
  (await b.socketCreated.promise).open();
  await b.moduleRequested.promise;
  await client.stop();
  module.resolve();
  await starting;
  assert.equal(b.worklets.length, 0);
  assert.equal(b.track.stops, 1);
  assert.ok(b.contexts.every((context) => context.closed));
  assert.deepEqual(states, ["connecting", "closed"]);
});

test("ending a pending socket settles start without showing a connection error", async (t) => {
  const b = browser(t);
  const errors: string[] = [];
  const client = new VoiceClient({ onError: (error) => errors.push(error) });
  const starting = client.start(input);
  await b.socketCreated.promise;
  await client.stop();
  await starting;
  assert.equal(b.track.stops, 1);
  assert.deepEqual(errors, []);
});

test("an unexpected disconnect during setup reports failure and releases the mic", async (t) => {
  const b = browser(t);
  const errors: string[] = [];
  const states: VoiceStatus[] = [];
  const client = new VoiceClient({ onError: (error) => errors.push(error), onStatus: (status) => states.push(status) });
  const starting = client.start(input);
  (await b.socketCreated.promise).close();
  await starting;
  assert.equal(errors.length, 1);
  assert.match(errors[0], /closed before the call started/);
  assert.equal(b.track.stops, 1);
  assert.deepEqual(states, ["connecting", "closed"]);
});
