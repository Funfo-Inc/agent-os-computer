import { openMicrophone, type MicrophoneChoice } from "./microphones";
import {
  audioBitsPerSecond,
  SLICE_MS,
  displayMediaOptions,
  pickRecordingFormat,
  recordingFileName,
  type RecordingMode,
  type RecordingTrack,
} from "./recording";
import type { RecordingMeta, RecordingStore } from "./store";

/**
 * One meeting recording: the microphone, and for a tab or the computer's sound
 * a second stream from Chrome's share picker, each on its own MediaRecorder.
 * Every slice goes to the store as it arrives (see store.ts), so stopping only
 * has to flush the last one. Browser APIs come in through `SessionDeps`, which
 * keeps this testable without a browser.
 */

export type RecorderStartErrorCode =
  | "busy"
  | "unsupported"
  | "mic-blocked"
  | "share-cancelled"
  | "share-no-audio"
  | "share-failed"
  /** The Mac app could not record what the Mac plays. */
  | "system-audio-failed"
  /** The person has not let the Mac app record what the Mac plays. */
  | "system-audio-blocked";

export class RecorderStartError extends Error {
  constructor(
    readonly code: RecorderStartErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "RecorderStartError";
  }
}

export type SessionDeps = {
  getUserMedia(constraints: MediaStreamConstraints): Promise<MediaStream>;
  /** `enumerateDevices`: finds a chosen microphone again by name when its id changed. */
  listDevices(): Promise<readonly Pick<MediaDeviceInfo, "kind" | "deviceId" | "label">[]>;
  /**
   * The meeting's own sound: Chrome's share picker, or in the Mac app what the
   * Mac plays (`mac-audio.ts`). It may throw a `RecorderStartError` of its own,
   * which is passed on as it is.
   */
  getDisplayMedia(options: DisplayMediaStreamOptions): Promise<MediaStream>;
  createRecorder(stream: MediaStream, options: MediaRecorderOptions): MediaRecorder;
  /** `new MediaStream(tracks)`: one recorder per side needs a stream of just that side's audio. */
  streamOf(tracks: MediaStreamTrack[]): MediaStream;
  isTypeSupported(mime: string): boolean;
  /** Chrome / Edge: records WebM Opus well. Safari (and every iPhone browser) gets MP4 AAC. */
  isChromium: boolean;
  /** Level meters only; null leaves the meters flat and recording unaffected. */
  createAudioContext(): AudioContext | null;
  store: RecordingStore;
  now(): number;
  newId(): string;
};

export type SessionSnapshot = {
  id: string;
  mode: RecordingMode;
  agentSlug: string;
  workspaceSlug: string;
  startedAt: number;
  /** Subtract clockOrigin from pausedAt (or the current time) for recorded time. */
  clockOrigin: number;
  pausedAt: number | null;
  savedMs: number;
  /** The shared tab or screen stopped; the microphone carries on. */
  shareEnded: boolean;
  /** The chosen microphone was not connected, so the system's default is recording. */
  microphoneFellBack: boolean;
  phase: "recording" | "stopping";
  /** The app named on the accepted Mac prompt. Manual recordings have none. */
  promptApp?: string;
};

type TrackRecorder = {
  track: RecordingTrack;
  recorder: MediaRecorder;
  next: number;
  writes: Promise<void>;
  stopped: Promise<void>;
};

export class MeetingRecordingSession {
  private listeners = new Set<() => void>();
  private analysers: Partial<Record<RecordingTrack, { analyser: AnalyserNode; data: Uint8Array<ArrayBuffer> }>> = {};
  private shareEnded = false;
  private phase: SessionSnapshot["phase"] = "recording";
  private pausedAt: number | null = null;
  private pausedMs = 0;
  private cached: SessionSnapshot | null = null;

  private constructor(
    private meta: RecordingMeta,
    private streams: MediaStream[],
    private recorders: TrackRecorder[],
    private context: AudioContext | null,
    private deps: SessionDeps,
    /** The microphone in use, as chosen: under its present id when that changed. `null` is the system's default. */
    readonly microphone: MicrophoneChoice | null,
    private microphoneFellBack: boolean,
    private promptApp?: string,
  ) {}

  static async start(
    input: { mode: RecordingMode; agentSlug: string; workspaceSlug: string; promptApp?: string; microphone?: MicrophoneChoice | null },
    deps: SessionDeps,
  ): Promise<MeetingRecordingSession> {
    const format = pickRecordingFormat(deps.isTypeSupported, deps.isChromium);
    if (!format) throw new RecorderStartError("unsupported", "This browser can't record audio.");

    let mic: MediaStream;
    let opened: Awaited<ReturnType<typeof openMicrophone>>;
    try {
      opened = await openMicrophone(deps, input.microphone ?? null);
      mic = opened.stream;
    } catch (error) {
      throw new RecorderStartError("mic-blocked", errorName(error));
    }

    let shared: MediaStream | null = null;
    if (input.mode !== "room") {
      try {
        shared = await deps.getDisplayMedia(displayMediaOptions(input.mode));
      } catch (error) {
        stopStream(mic);
        if (error instanceof RecorderStartError) throw error;
        const name = errorName(error);
        throw new RecorderStartError(name === "NotAllowedError" ? "share-cancelled" : "share-failed", name);
      }
      if (shared.getAudioTracks().length === 0) {
        stopStream(shared);
        stopStream(mic);
        throw new RecorderStartError("share-no-audio", "The share has no sound.");
      }
    }

    const startedAt = deps.now();
    const meta: RecordingMeta = {
      id: deps.newId(),
      workspaceSlug: input.workspaceSlug,
      agentSlug: input.agentSlug,
      mode: input.mode,
      mime: format.mime,
      type: format.type,
      ext: format.ext,
      tracks: shared ? ["you", "meeting"] : ["you"],
      startedAt,
      savedMs: 0,
      updatedAt: startedAt,
      endedAt: null,
      endReason: null,
    };
    const streams = shared ? [mic, shared] : [mic];
    const context = safeAudioContext(deps);
    const session = new MeetingRecordingSession(meta, streams, [], context, deps, opened.choice, opened.fellBack, input.promptApp);
    try {
      await deps.store.putMeta(meta);
      session.attach("you", deps.streamOf(mic.getAudioTracks()));
      if (shared) {
        session.attach("meeting", deps.streamOf(shared.getAudioTracks()));
        const ended = () => session.markShareEnded();
        shared.getAudioTracks()[0]?.addEventListener("ended", ended);
        shared.getVideoTracks()[0]?.addEventListener("ended", ended);
      }
      return session;
    } catch (error) {
      await session.discard().catch(() => undefined);
      throw error;
    }
  }

  private attach(track: RecordingTrack, stream: MediaStream) {
    const recorder = this.deps.createRecorder(stream, {
      mimeType: this.meta.mime,
      audioBitsPerSecond: audioBitsPerSecond(this.meta.type),
    });
    let resolveStopped!: () => void;
    const entry: TrackRecorder = {
      track,
      recorder,
      next: 0,
      writes: Promise.resolve(),
      stopped: new Promise<void>((resolve) => {
        resolveStopped = resolve;
      }),
    };
    recorder.ondataavailable = (event: BlobEvent) => {
      if (!event.data || event.data.size === 0) return;
      const index = entry.next++;
      entry.writes = entry.writes
        .then(() => this.deps.store.appendSlice(this.meta.id, track, index, event.data))
        .then(() => this.saved())
        .catch((error) => console.warn("[meeting-recorder] slice_write_failed", error));
    };
    recorder.onstop = () => resolveStopped();
    this.recorders.push(entry);
    if (this.context) {
      try {
        const analyser = this.context.createAnalyser();
        analyser.fftSize = 512;
        this.context.createMediaStreamSource(stream).connect(analyser);
        this.analysers[track] = { analyser, data: new Uint8Array(new ArrayBuffer(analyser.fftSize)) };
      } catch {
        // Meters are cosmetic.
      }
    }
    recorder.start(SLICE_MS);
  }

  setPaused(paused: boolean) {
    if (this.phase !== "recording" || paused === (this.pausedAt !== null)) return;
    const now = this.deps.now();
    for (const { recorder } of this.recorders) {
      if (paused && recorder.state === "recording") {
        recorder.requestData();
        recorder.pause();
      } else if (!paused && recorder.state === "paused") {
        recorder.resume();
      }
    }
    for (const stream of this.streams) {
      for (const track of stream.getAudioTracks()) track.enabled = !paused;
    }
    if (this.pausedAt !== null) this.pausedMs += Math.max(0, now - this.pausedAt);
    this.pausedAt = paused ? now : null;
    this.emit();
  }

  /** Paused recorders produce no slices. Keep this session live for other tabs. */
  async keepPausedAlive() {
    if (this.phase !== "recording" || this.pausedAt === null) return;
    this.meta.updatedAt = this.deps.now();
    await this.deps.store.putMeta(this.meta);
  }

  private elapsed(now: number): number {
    return Math.max(0, (this.pausedAt ?? now) - this.meta.startedAt - this.pausedMs);
  }

  private async saved() {
    const now = this.deps.now();
    this.meta.savedMs = Math.max(this.meta.savedMs, this.elapsed(now));
    this.meta.updatedAt = now;
    await this.deps.store.putMeta(this.meta);
    this.emit();
  }

  private markShareEnded() {
    if (this.shareEnded) return;
    this.shareEnded = true;
    this.emit();
  }

  private emit() {
    this.cached = null;
    for (const listener of this.listeners) listener();
  }

  get id(): string {
    return this.meta.id;
  }

  /** Stable between changes, for useSyncExternalStore. */
  snapshot(): SessionSnapshot {
    this.cached ??= {
      id: this.meta.id,
      mode: this.meta.mode,
      agentSlug: this.meta.agentSlug,
      workspaceSlug: this.meta.workspaceSlug,
      startedAt: this.meta.startedAt,
      clockOrigin: this.meta.startedAt + this.pausedMs,
      pausedAt: this.pausedAt,
      savedMs: this.meta.savedMs,
      shareEnded: this.shareEnded,
      microphoneFellBack: this.microphoneFellBack,
      phase: this.phase,
      promptApp: this.promptApp,
    };
    return this.cached;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** 0–1 loudness per track right now; null for a track this recording doesn't have. */
  levels(): { you: number; meeting: number | null } {
    const read = (track: RecordingTrack): number | null => {
      const meter = this.analysers[track];
      if (!meter || this.pausedAt !== null) return this.meta.tracks.includes(track) ? 0 : null;
      meter.analyser.getByteTimeDomainData(meter.data);
      let sum = 0;
      for (const value of meter.data) sum += ((value - 128) / 128) ** 2;
      return Math.min(1, Math.sqrt(sum / meter.data.length) * 4);
    };
    return { you: read("you") ?? 0, meeting: read("meeting") };
  }

  /** Flush the last slice of every track and mark the recording ended. */
  async stop(reason: "stopped" | "limit" = "stopped"): Promise<RecordingMeta> {
    this.phase = "stopping";
    this.emit();
    for (const entry of this.recorders) {
      if (entry.recorder.state !== "inactive") entry.recorder.stop();
    }
    await Promise.all(this.recorders.map((entry) => entry.stopped));
    await Promise.all(this.recorders.map((entry) => entry.writes));
    this.release();
    const now = this.deps.now();
    this.meta.savedMs = Math.max(this.meta.savedMs, this.elapsed(now));
    this.meta.updatedAt = now;
    this.meta.endedAt = now;
    this.meta.endReason = reason;
    await this.deps.store.putMeta(this.meta);
    return { ...this.meta };
  }

  /** Throw the recording away: nothing is kept. */
  async discard(): Promise<void> {
    this.phase = "stopping";
    this.emit();
    for (const entry of this.recorders) {
      entry.recorder.ondataavailable = null;
      if (entry.recorder.state !== "inactive") entry.recorder.stop();
    }
    await Promise.all(this.recorders.map((entry) => entry.writes));
    this.release();
    await this.deps.store.remove(this.meta.id);
  }

  private release() {
    for (const stream of this.streams) stopStream(stream);
    void this.context?.close().catch(() => undefined);
    this.context = null;
    this.analysers = {};
  }
}

/** A finished (or interrupted) recording's files, ready to attach. */
export async function recordingFiles(store: RecordingStore, meta: RecordingMeta): Promise<File[]> {
  const startedAt = new Date(meta.startedAt);
  const files: File[] = [];
  for (const track of meta.tracks) {
    const blob = await store.trackBlob(meta.id, track, meta.type);
    if (blob.size === 0) continue;
    const name = recordingFileName(startedAt, meta.ext, meta.tracks.length > 1 ? track : null);
    files.push(new File([blob], name, { type: meta.type, lastModified: meta.updatedAt }));
  }
  return files;
}

function stopStream(stream: MediaStream) {
  for (const track of stream.getTracks()) track.stop();
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name || error.message : String(error);
}

function safeAudioContext(deps: SessionDeps): AudioContext | null {
  try {
    const context = deps.createAudioContext();
    void context?.resume().catch(() => undefined);
    return context;
  } catch {
    return null;
  }
}
