import assert from "node:assert/strict";
import { test } from "node:test";

import {
  canRecordMeetings,
  displayMediaOptions,
  formatElapsed,
  modeAvailability,
  offeredMode,
  offeredModes,
  audioBitsPerSecond,
  pickRecordingFormat,
  recordingFileName,
  type RecorderEnvironment,
} from "./recording";
import {
  MICROPHONE_KEY,
  choiceIn,
  loadMicrophones,
  microphoneConstraints,
  microphonesFrom,
  openMicrophone,
  readMicrophoneChoice,
  writeMicrophoneChoice,
} from "./microphones";
import { MeetingRecordingSession, RecorderStartError, recordingFiles, type SessionDeps } from "./session";
import { createMemoryRecordingStore, pendingRecordingsFor, type RecordingMeta } from "./store";

const chromeOnMac: RecorderEnvironment = {
  hasGetUserMedia: true,
  hasGetDisplayMedia: true,
  hasMediaRecorder: true,
  isChromium: true,
  isMobile: false,
  macSystemAudio: false,
};

test("the button follows the tool, not the specialist", () => {
  assert.equal(canRecordMeetings(["ask_user", "transcribe_meeting"]), true);
  assert.equal(canRecordMeetings(["transcribe_audio"]), false);
  assert.equal(canRecordMeetings(null), false);
});

test("modes: Chrome on a computer gets all three; Safari and phones only the room, with the reason", () => {
  const chrome = modeAvailability(chromeOnMac);
  assert.deepEqual([chrome.room.available, chrome.tab.available, chrome.app.available], [true, true, true]);

  const safari = modeAvailability({ ...chromeOnMac, isChromium: false });
  assert.equal(safari.room.available, true);
  assert.equal(safari.tab.available, false);
  assert.match(safari.tab.reason ?? "", /Chrome or Edge/);

  const phone = modeAvailability({ ...chromeOnMac, isMobile: true, hasGetDisplayMedia: false });
  assert.equal(phone.room.available, true);
  assert.match(phone.app.reason ?? "", /Phones/);

  const none = modeAvailability({ ...chromeOnMac, hasMediaRecorder: false });
  assert.equal(none.room.available, false);
  assert.equal(none.tab.available, false);
});

test("modes: the Mac app records a meeting's sound without a share picker, because it listens to the Mac itself", () => {
  // WebKit: not Chromium, and no picker that shares sound.
  const macApp = modeAvailability({ ...chromeOnMac, isChromium: false, hasGetDisplayMedia: false, macSystemAudio: true });
  assert.deepEqual([macApp.room.available, macApp.tab.available, macApp.app.available], [true, true, true]);
  // An app from before it could: as any Safari.
  const older = modeAvailability({ ...chromeOnMac, isChromium: false, hasGetDisplayMedia: false });
  assert.equal(older.tab.available, false);
  assert.match(older.app.reason ?? "", /Chrome or Edge/);
  // Nothing records without a recorder, whatever the window can do.
  const none = modeAvailability({ ...chromeOnMac, hasMediaRecorder: false, macSystemAudio: true });
  assert.equal(none.app.available, false);
});

test("the Mac app offers two ways, not three: a browser and a desktop app are recorded the same there", () => {
  const mac = offeredModes({ macSystemAudio: true });
  assert.deepEqual(mac, ["room", "app"]);
  assert.deepEqual(offeredModes({ macSystemAudio: false }), ["room", "tab", "app"]);
  // "Browser", remembered from before or from Chrome, is the Mac's one online choice.
  assert.equal(offeredMode("tab", mac), "app");
  assert.equal(offeredMode("app", mac), "app");
  assert.equal(offeredMode("room", mac), "room");
  assert.equal(offeredMode("tab", ["room", "tab", "app"]), "tab");
});

test("Chrome's picker opens on the right pane, hides this tab and keeps the meeting audible", () => {
  const tab = displayMediaOptions("tab");
  assert.equal(tab.displaySurface, "browser");
  assert.equal(tab.selfBrowserSurface, "exclude");
  assert.equal(tab.systemAudio, "include");
  assert.equal((tab.audio as Record<string, unknown>).suppressLocalAudioPlayback, false);
  assert.equal(displayMediaOptions("app").displaySurface, "monitor");
  assert.equal(displayMediaOptions("app").monitorTypeSurfaces, "include");
});

test("format: WebM Opus in Chrome, MP4 AAC in Safari even when it offers WebM, none when nothing records", () => {
  const all = () => true;
  assert.deepEqual(pickRecordingFormat(all, true), {
    mime: "audio/webm;codecs=opus",
    type: "audio/webm",
    ext: "webm",
  });
  // Safari 18.4+ says yes to WebM Opus, but its encoder sends 2.5 ms frames that
  // fall to narrowband (nothing above 4 kHz) at speech bitrates.
  assert.deepEqual(pickRecordingFormat(all, false), {
    mime: "audio/mp4;codecs=mp4a.40.2",
    type: "audio/mp4",
    ext: "m4a",
  });
  assert.equal(pickRecordingFormat((m) => m === "audio/mp4", false)?.mime, "audio/mp4");
  assert.equal(pickRecordingFormat((m) => m === "audio/mp4", true)?.ext, "m4a");
  assert.equal(pickRecordingFormat((m) => m.startsWith("audio/webm"), false)?.ext, "webm");
  assert.equal(pickRecordingFormat(() => false, true), null);
  assert.equal(audioBitsPerSecond("audio/webm"), 32_000);
  assert.equal(audioBitsPerSecond("audio/mp4"), 64_000);
});

test("file names carry the start time and, for two tracks, which side", () => {
  const at = new Date(2026, 10, 12, 14, 2);
  assert.equal(recordingFileName(at, "webm", "you"), "meeting-20261112-1402-you.webm");
  assert.equal(recordingFileName(at, "webm", "meeting"), "meeting-20261112-1402-meeting.webm");
  assert.equal(recordingFileName(at, "m4a", null), "meeting-20261112-1402.m4a");
  assert.equal(formatElapsed(2_533_000), "0:42:13");
});

const meta = (over: Partial<RecordingMeta>): RecordingMeta => ({
  id: "r1",
  workspaceSlug: "ws",
  agentSlug: "emma",
  mode: "tab",
  mime: "audio/webm;codecs=opus",
  type: "audio/webm",
  ext: "webm",
  tracks: ["you", "meeting"],
  startedAt: 1_000,
  savedMs: 60_000,
  updatedAt: 61_000,
  endedAt: null,
  endReason: null,
  ...over,
});

test("recovery offers ended and interrupted recordings, never one still being written", () => {
  const scope = { workspaceSlug: "ws", agentSlug: "emma", activeId: null, now: 200_000, staleMs: 45_000 };
  const offered = pendingRecordingsFor(
    [
      meta({ id: "ended", endedAt: 90_000, endReason: "limit" }),
      meta({ id: "interrupted", updatedAt: 100_000 }),
      meta({ id: "live-elsewhere", updatedAt: 190_000 }),
      meta({ id: "other-agent", agentSlug: "sam", endedAt: 90_000 }),
      meta({ id: "empty", savedMs: 0, endedAt: 90_000 }),
    ],
    scope,
  ).map((m) => m.id);
  assert.deepEqual(offered.sort(), ["ended", "interrupted"]);
  assert.deepEqual(
    pendingRecordingsFor([meta({ id: "ended", endedAt: 90_000 })], { ...scope, activeId: "ended" }),
    [],
  );
});

test("a recording attached and still uploading isn't offered; let go, it is again", () => {
  const scope = { workspaceSlug: "ws", agentSlug: "emma", activeId: null, now: 200_000, staleMs: 45_000 };
  const stopped = meta({ id: "stopped", endedAt: 90_000, endReason: "stopped" });
  assert.deepEqual(pendingRecordingsFor([stopped], { ...scope, heldIds: new Set(["stopped"]) }), []);
  assert.deepEqual(
    pendingRecordingsFor([stopped], { ...scope, heldIds: new Set() }).map((m) => m.id),
    ["stopped"],
  );
});

// --- the session, on fake browser APIs ------------------------------------------

class FakeTrack extends EventTarget {
  stopped = false;
  constructor(readonly kind: "audio" | "video") {
    super();
  }
  stop() {
    this.stopped = true;
  }
  end() {
    this.dispatchEvent(new Event("ended"));
  }
}

class FakeStream {
  constructor(readonly tracks: FakeTrack[]) {}
  getTracks() {
    return this.tracks;
  }
  getAudioTracks() {
    return this.tracks.filter((t) => t.kind === "audio");
  }
  getVideoTracks() {
    return this.tracks.filter((t) => t.kind === "video");
  }
}

class FakeRecorder {
  state: RecordingState = "inactive";
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  constructor(
    readonly label: string,
    readonly options: MediaRecorderOptions = {},
  ) {}
  start() {
    this.state = "recording";
  }
  pause() { this.state = "paused"; }
  resume() { this.state = "recording"; }
  requestData() { this.emit(this.label + "-flush"); }
  emit(text: string) {
    if (this.state === "paused") return;
    this.ondataavailable?.({ data: new Blob([text]) });
  }
  stop() {
    this.emit(`${this.label}-last`);
    this.state = "inactive";
    this.onstop?.();
  }
}

function fakeDeps(
  options: {
    shareAudio?: boolean;
    shareError?: string;
    shareThrows?: Error;
    micError?: string;
    safari?: boolean;
    /** The microphones connected, by id; an `exact` id that is not among them is refused as a browser does. */
    microphones?: { deviceId: string; label: string }[];
  } = {},
) {
  const store = createMemoryRecordingStore();
  const recorders: FakeRecorder[] = [];
  const mic = new FakeStream([new FakeTrack("audio")]);
  const shared = new FakeStream(options.shareAudio === false ? [new FakeTrack("video")] : [new FakeTrack("video"), new FakeTrack("audio")]);
  let clock = 1_000_000;
  /** The id each microphone request asked for; `null` is the system's default. */
  const asked: (string | null)[] = [];
  const deps: SessionDeps = {
    getUserMedia: async (constraints) => {
      if (options.micError) throw Object.assign(new Error("no"), { name: options.micError });
      const audio = constraints.audio as MediaTrackConstraints;
      const id = (audio.deviceId as { exact?: string } | undefined)?.exact ?? null;
      asked.push(id);
      if (id && !(options.microphones ?? []).some((entry) => entry.deviceId === id)) {
        throw Object.assign(new Error("no such microphone"), { name: "OverconstrainedError" });
      }
      return mic as unknown as MediaStream;
    },
    listDevices: async () => (options.microphones ?? []).map((entry) => ({ ...entry, kind: "audioinput" as const })),
    getDisplayMedia: async () => {
      if (options.shareThrows) throw options.shareThrows;
      if (options.shareError) throw Object.assign(new Error("no"), { name: options.shareError });
      return shared as unknown as MediaStream;
    },
    createRecorder: (_stream, recorderOptions) => {
      const recorder = new FakeRecorder(recorders.length === 0 ? "you" : "meeting", recorderOptions);
      recorders.push(recorder);
      return recorder as unknown as MediaRecorder;
    },
    streamOf: (tracks) => new FakeStream(tracks as unknown as FakeTrack[]) as unknown as MediaStream,
    isTypeSupported: options.safari ? () => true : (mime) => mime === "audio/webm;codecs=opus",
    isChromium: !options.safari,
    createAudioContext: () => null,
    store,
    now: () => (clock += 10_000),
    newId: () => "rec-1",
  };
  return { deps, store, recorders, mic, shared, asked };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test("a tab recording writes both sides as they come and joins them on stop", async () => {
  const { deps, store, recorders, mic, shared } = fakeDeps();
  const session = await MeetingRecordingSession.start({ mode: "tab", agentSlug: "emma", workspaceSlug: "ws" }, deps);
  assert.equal(recorders.length, 2);
  recorders[0]!.emit("you-1");
  recorders[1]!.emit("meeting-1");
  await settle();
  assert.ok(session.snapshot().savedMs > 0, "progress is recorded as slices land");

  const ended = await session.stop();
  assert.equal(ended.endReason, "stopped");
  assert.ok(ended.endedAt);
  assert.ok(mic.tracks.every((t) => t.stopped) && shared.tracks.every((t) => t.stopped), "devices released");

  const files = await recordingFiles(store, ended);
  assert.deepEqual(files.map((f) => f.name.replace(/\d{8}-\d{4}/, "T")), ["meeting-T-you.webm", "meeting-T-meeting.webm"]);
  assert.equal(await files[0]!.text(), "you-1you-last");
  assert.equal(await files[1]!.text(), "meeting-1meeting-last");
  assert.equal(files[0]!.type, "audio/webm");
});

test("pausing freezes both tracks and elapsed time, including when stopped while paused", async () => {
  const { deps, store, recorders } = fakeDeps();
  let now = 1000;
  deps.now = () => now;
  const session = await MeetingRecordingSession.start({ mode: "app", agentSlug: "emma", workspaceSlug: "ws" }, deps);
  now += 4000;
  session.setPaused(true);
  session.setPaused(true);
  assert.deepEqual(recorders.map((r) => r.state), ["paused", "paused"]);
  now += 60_000;
  for (const r of recorders) r.emit("during-pause");
  await session.keepPausedAlive();
  await settle();
  const [meta] = await store.listMeta();
  assert.equal(meta?.updatedAt, now);
  assert.equal(meta?.savedMs, 4000);
  session.setPaused(false);
  assert.deepEqual(recorders.map((r) => r.state), ["recording", "recording"]);
  assert.equal(now - session.snapshot().clockOrigin, 4000);
  now += 3000;
  session.setPaused(true);
  now += 7000;
  const ended = await session.stop();
  assert.equal(ended.savedMs, 7000);
  const files = await recordingFiles(store, ended);
  assert.equal(files.length, 2);
  for (const file of files) assert.doesNotMatch(await file.text(), /during-pause/);
});

test("sharing stopped mid-meeting is reported while the microphone carries on", async () => {
  const { deps, shared } = fakeDeps();
  const session = await MeetingRecordingSession.start({ mode: "tab", agentSlug: "emma", workspaceSlug: "ws" }, deps);
  let changes = 0;
  session.subscribe(() => changes++);
  shared.getAudioTracks()[0]!.end();
  assert.equal(session.snapshot().shareEnded, true);
  assert.ok(changes > 0);
  assert.equal(session.snapshot().phase, "recording");
});

test("a room recording is one file with no suffix", async () => {
  const { deps, store, recorders } = fakeDeps();
  const session = await MeetingRecordingSession.start({ mode: "room", agentSlug: "emma", workspaceSlug: "ws" }, deps);
  assert.equal(recorders.length, 1);
  const files = await recordingFiles(store, await session.stop("limit"));
  assert.equal(files.length, 1);
  assert.match(files[0]!.name, /^meeting-\d{8}-\d{4}\.webm$/);
});

test("an iPhone room recording is AAC at 64 kbps in an .m4a; Chrome's is Opus at 32 kbps", async () => {
  const phone = fakeDeps({ safari: true });
  const session = await MeetingRecordingSession.start({ mode: "room", agentSlug: "emma", workspaceSlug: "ws" }, phone.deps);
  assert.deepEqual(phone.recorders[0]!.options, { mimeType: "audio/mp4;codecs=mp4a.40.2", audioBitsPerSecond: 64_000 });
  const files = await recordingFiles(phone.store, await session.stop("limit"));
  assert.match(files[0]!.name, /^meeting-\d{8}-\d{4}\.m4a$/);
  assert.equal(files[0]!.type, "audio/mp4");

  const chrome = fakeDeps();
  await MeetingRecordingSession.start({ mode: "room", agentSlug: "emma", workspaceSlug: "ws" }, chrome.deps);
  assert.deepEqual(chrome.recorders[0]!.options, { mimeType: "audio/webm;codecs=opus", audioBitsPerSecond: 32_000 });
});

test("discard leaves nothing behind", async () => {
  const { deps, store, recorders } = fakeDeps();
  const session = await MeetingRecordingSession.start({ mode: "tab", agentSlug: "emma", workspaceSlug: "ws" }, deps);
  recorders[0]!.emit("you-1");
  await settle();
  await session.discard();
  assert.deepEqual(await store.listMeta(), []);
});

test("start failures say which step failed and release the microphone", async () => {
  const noAudio = fakeDeps({ shareAudio: false });
  await assert.rejects(
    MeetingRecordingSession.start({ mode: "tab", agentSlug: "emma", workspaceSlug: "ws" }, noAudio.deps),
    (error: unknown) => error instanceof RecorderStartError && error.code === "share-no-audio",
  );
  assert.ok(noAudio.mic.tracks.every((t) => t.stopped));

  const cancelled = fakeDeps({ shareError: "NotAllowedError" });
  await assert.rejects(
    MeetingRecordingSession.start({ mode: "app", agentSlug: "emma", workspaceSlug: "ws" }, cancelled.deps),
    (error: unknown) => error instanceof RecorderStartError && error.code === "share-cancelled",
  );

  // The Mac app's own reason is passed on as it is, and the microphone is let go.
  const macFailed = fakeDeps({ shareThrows: new RecorderStartError("system-audio-failed", "no tap") });
  await assert.rejects(
    MeetingRecordingSession.start({ mode: "app", agentSlug: "emma", workspaceSlug: "ws" }, macFailed.deps),
    (error: unknown) => error instanceof RecorderStartError && error.code === "system-audio-failed",
  );
  assert.ok(macFailed.mic.tracks.every((t) => t.stopped));

  const blocked = fakeDeps({ micError: "NotAllowedError" });
  await assert.rejects(
    MeetingRecordingSession.start({ mode: "room", agentSlug: "emma", workspaceSlug: "ws" }, blocked.deps),
    (error: unknown) => error instanceof RecorderStartError && error.code === "mic-blocked",
  );
});

test("the chosen microphone records; with none chosen, the system's default with voice processing on", async () => {
  const usual = fakeDeps();
  const plain = await MeetingRecordingSession.start({ mode: "room", agentSlug: "emma", workspaceSlug: "ws" }, usual.deps);
  assert.deepEqual(usual.asked, [null]);
  assert.equal(plain.snapshot().microphoneFellBack, false);
  assert.deepEqual(microphoneConstraints(null), { audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });

  const picked = fakeDeps({ microphones: [{ deviceId: "usb-1", label: "Desk Microphone" }] });
  const session = await MeetingRecordingSession.start(
    { mode: "room", agentSlug: "emma", workspaceSlug: "ws", microphone: { id: "usb-1", label: "Desk Microphone" } },
    picked.deps,
  );
  assert.deepEqual(picked.asked, ["usb-1"]);
  assert.equal(session.snapshot().microphoneFellBack, false);
  assert.deepEqual(session.microphone, { id: "usb-1", label: "Desk Microphone" });
});

test("a chosen microphone that is not connected does not stop the meeting: the default records and the recording says so", async () => {
  const gone = fakeDeps({ microphones: [{ deviceId: "built-in", label: "MacBook Pro Microphone" }] });
  const session = await MeetingRecordingSession.start(
    { mode: "room", agentSlug: "emma", workspaceSlug: "ws", microphone: { id: "pods", label: "AirPods" } },
    gone.deps,
  );
  assert.deepEqual(gone.asked, ["pods", null]);
  assert.equal(session.snapshot().microphoneFellBack, true);
});

test("a chosen microphone whose id changed is found again by its name", async () => {
  const renamed = fakeDeps({ microphones: [{ deviceId: "new-id", label: "Desk Microphone" }] });
  const session = await MeetingRecordingSession.start(
    { mode: "room", agentSlug: "emma", workspaceSlug: "ws", microphone: { id: "old-id", label: "Desk Microphone" } },
    renamed.deps,
  );
  assert.deepEqual(renamed.asked, ["old-id", null, "new-id"]);
  assert.equal(session.snapshot().microphoneFellBack, false);
  assert.deepEqual(session.microphone, { id: "new-id", label: "Desk Microphone" });
});

test("a refused microphone is not asked for twice", async () => {
  const refusals: (string | null)[] = [];
  await assert.rejects(
    openMicrophone(
      {
        getUserMedia: async (constraints) => {
          refusals.push(((constraints.audio as MediaTrackConstraints).deviceId as { exact?: string } | undefined)?.exact ?? null);
          throw Object.assign(new Error("no"), { name: "NotAllowedError" });
        },
        listDevices: async () => [],
      },
      { id: "usb-1", label: "Desk Microphone" },
    ),
    (error: unknown) => error instanceof Error && error.name === "NotAllowedError",
  );
  assert.deepEqual(refusals, ["usb-1"]);
});

test("the microphone list: named microphones once each, without Chrome's second entries for the default", () => {
  const list = microphonesFrom([
    { kind: "audioinput", deviceId: "default", label: "Default - MacBook Pro Microphone (Built-in)" },
    { kind: "audioinput", deviceId: "communications", label: "Communications - Headset" },
    { kind: "audioinput", deviceId: "a", label: "MacBook Pro Microphone (Built-in)" },
    { kind: "audioinput", deviceId: "a", label: "MacBook Pro Microphone (Built-in)" },
    { kind: "audioinput", deviceId: "b", label: " AirPods " },
    { kind: "audiooutput", deviceId: "c", label: "Speakers" },
    { kind: "videoinput", deviceId: "d", label: "Camera" },
    // Before the page may use a microphone: one entry with no name and no id.
    { kind: "audioinput", deviceId: "", label: "" },
  ]);
  assert.deepEqual(list, [
    { id: "a", label: "MacBook Pro Microphone (Built-in)" },
    { id: "b", label: "AirPods" },
  ]);
});

test("loading the list opens the microphone only when the names are missing, and lets it go again", async () => {
  const track = new FakeTrack("audio");
  let opened = 0;
  let allowed = false;
  const deps = {
    getUserMedia: async () => {
      opened += 1;
      allowed = true;
      return new FakeStream([track]) as unknown as MediaStream;
    },
    listDevices: async () =>
      allowed
        ? [{ kind: "audioinput" as const, deviceId: "a", label: "MacBook Pro Microphone" }]
        : [{ kind: "audioinput" as const, deviceId: "", label: "" }],
  };
  assert.deepEqual(await loadMicrophones(deps), [{ id: "a", label: "MacBook Pro Microphone" }]);
  assert.equal(opened, 1);
  assert.equal(track.stopped, true);
  // The names are there now: nothing is opened again.
  assert.deepEqual(await loadMicrophones(deps), [{ id: "a", label: "MacBook Pro Microphone" }]);
  assert.equal(opened, 1);
});

test("a remembered microphone against a loaded list: kept, found by name, or back to the default", () => {
  const list = [{ id: "a", label: "Built-in" }, { id: "b", label: "AirPods" }];
  assert.deepEqual(choiceIn({ id: "b", label: "AirPods" }, list), { id: "b", label: "AirPods" });
  assert.deepEqual(choiceIn({ id: "old", label: "AirPods" }, list), { id: "b", label: "AirPods" });
  assert.equal(choiceIn({ id: "x", label: "Desk Microphone" }, list), null);
  assert.equal(choiceIn(null, list), null);
});

test("the microphone choice is kept in the browser and survives a storage that refuses", () => {
  const kept = new Map<string, string>();
  const storage = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
  };
  assert.equal(readMicrophoneChoice(storage), null);
  writeMicrophoneChoice(storage, { id: "b", label: "AirPods" });
  assert.deepEqual(readMicrophoneChoice(storage), { id: "b", label: "AirPods" });
  writeMicrophoneChoice(storage, null);
  assert.equal(readMicrophoneChoice(storage), null);
  kept.set(MICROPHONE_KEY, "{not json");
  assert.equal(readMicrophoneChoice(storage), null);
  kept.set(MICROPHONE_KEY, JSON.stringify({ id: 3 }));
  assert.equal(readMicrophoneChoice(storage), null);
  const refusing = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); }, removeItem: () => undefined };
  assert.equal(readMicrophoneChoice(refusing), null);
  assert.doesNotThrow(() => writeMicrophoneChoice(refusing, { id: "b", label: "AirPods" }));
  assert.equal(readMicrophoneChoice(undefined), null);
});
