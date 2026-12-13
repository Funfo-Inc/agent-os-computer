/**
 * A meeting's own sound in the Mac app.
 *
 * A browser gets the other side of a meeting from Chrome's share picker
 * (`getDisplayMedia`). The Mac app's window is WebKit, which has none, so the
 * app listens itself: it taps what this Mac plays and hands it to the page ten
 * times a second (local/mac/SystemAudio.swift, and "A meeting's sound" in
 * AgentOS.swift). This file is the page's half. It plays those pieces into a
 * stream of its own, with no sound coming out of the Mac twice, and returns
 * that stream: to the recorder it is one more `MediaStream`, like the picker's
 * (`session.ts`).
 *
 * The window says it can do this by marking <html> with `data-mac-audio`; an
 * older app has no mark and the recorder stays as it was. The names here are
 * the app's, held to it by `src/lib/mac-app.test.ts`.
 *
 * macOS asks the person once whether Agent OS may record this Mac's sound. A
 * refused tap does not fail, it runs and gives silence, so the app reads the
 * answer before starting and says `refused` instead (`MacAudioError.refused`).
 */
import { macWindowChannel, tellMacWindow } from "@/lib/mac-app";

export const MAC_AUDIO_MARK = "data-mac-audio";
/** The name of a browser on this Mac that records one tab's sound, when there is one. */
export const MAC_CHROMIUM_MARK = "data-mac-chromium";
/** Fired on `window` by the app: `started`, the sound itself, `failed`, `stopped`. */
export const MAC_AUDIO_EVENT = "agent-os:mac-audio";

export type MacAudioMessage =
  | { state: "started"; rate: number }
  /** `refused`: the person has not let the app record the Mac's sound. */
  | { state: "failed"; reason?: "refused"; detail?: string }
  | { state: "stopped" }
  /** 16-bit samples, one channel, low byte first, as base64. */
  | { pcm: string; rate: number };

/** Whether this window records what the Mac plays: the Mac app, and not one from before it could. */
export function macSystemAudioAvailable(doc: Document | undefined = typeof document === "undefined" ? undefined : document): boolean {
  if (!doc?.documentElement.hasAttribute(MAC_AUDIO_MARK)) return false;
  return macWindowChannel();
}

/** "Google Chrome" or "Microsoft Edge" when this Mac has one, for "Open in …". */
export function macChromiumBrowser(): string | null {
  if (typeof document === "undefined") return null;
  return document.documentElement.getAttribute(MAC_CHROMIUM_MARK) || null;
}

/** Opens a page of the app in that browser. False where there is no Mac app to ask. */
export function openInMacChromium(address: string): boolean {
  return tellMacWindow({ openInBrowser: address });
}

/** The app's samples as the numbers Web Audio plays: -1 to 1. */
export function decodePcm16(base64: string): Float32Array<ArrayBuffer> {
  const bytes = atob(base64);
  const count = bytes.length >> 1;
  const samples = new Float32Array(new ArrayBuffer(count * 4));
  for (let i = 0; i < count; i++) {
    const value = bytes.charCodeAt(2 * i) | (bytes.charCodeAt(2 * i + 1) << 8);
    samples[i] = (value >= 0x8000 ? value - 0x10000 : value) / 0x8000;
  }
  return samples;
}

/** The highest rate every browser's Web Audio takes in a buffer. */
export const MAX_BUFFER_RATE = 96_000;

/**
 * Sound at a rate Web Audio takes. An audio interface can run the Mac at
 * 176,400 or 192,000 samples a second; neighbours are averaged until the rate
 * fits, which loses nothing a meeting has.
 */
export function fitRate(samples: Float32Array<ArrayBuffer>, rate: number): { samples: Float32Array<ArrayBuffer>; rate: number } {
  let by = 1;
  while (rate / by > MAX_BUFFER_RATE) by *= 2;
  if (by === 1) return { samples, rate };
  const out = new Float32Array(new ArrayBuffer(Math.floor(samples.length / by) * 4));
  for (let i = 0; i < out.length; i++) {
    let sum = 0;
    for (let j = 0; j < by; j++) sum += samples[i * by + j]!;
    out[i] = sum / by;
  }
  return { samples: out, rate: rate / by };
}

/**
 * How far ahead of now the first piece of sound is placed, so a late delivery
 * leaves no hole. The meeting's track trails the microphone's by this much.
 */
export const LEAD_SECONDS = 0.25;

/**
 * The frame the next piece of sound starts on, counted at the stream's rate.
 * Pieces follow each other frame after frame, so no sample is lost or doubled
 * between them. Only when the line ran dry (the page was busy for longer than
 * what was waiting) does the next piece start afresh, a little ahead of now.
 *
 * Nothing is ever thrown away to catch up. After a busy spell the app hands
 * over all it heard meanwhile, and that much is then waiting to be played: the
 * track trails by the longest spell so far, which is also what makes the next
 * spell of that length harmless.
 */
export function nextStartFrame(next: number | null, nowSeconds: number, rate: number): number {
  const now = nowSeconds * rate;
  if (next === null || next < now) return Math.ceil(now + LEAD_SECONDS * rate);
  return next;
}

export class MacAudioError extends Error {
  constructor(
    message: string,
    /** The person has not allowed it: System Settings is where that changes. */
    readonly refused = false,
  ) {
    super(message);
    this.name = "MacAudioError";
  }
}

export type MacAudioDeps = {
  /** Sends the app a message. False when there is no app. */
  tell: (message: unknown) => boolean;
  /** Hears the app. Returns what stops hearing it. */
  listen: (handler: (message: MacAudioMessage) => void) => () => void;
  /** An audio context running at this rate, or at its own when it can't. */
  createContext: (rate: number) => AudioContext;
  /** How long macOS may take to answer, its question to the person included. */
  startTimeoutMs: number;
  /** How long the stream may take to start running once the app has. */
  runTimeoutMs: number;
};

function windowDeps(): MacAudioDeps {
  return {
    tell: tellMacWindow,
    listen: (handler) => {
      const onEvent = (event: Event) => {
        const detail = (event as CustomEvent<MacAudioMessage | undefined>).detail;
        if (detail && typeof detail === "object") handler(detail);
      };
      window.addEventListener(MAC_AUDIO_EVENT, onEvent);
      return () => window.removeEventListener(MAC_AUDIO_EVENT, onEvent);
    },
    createContext: (rate) => {
      try {
        return new AudioContext({ sampleRate: rate });
      } catch {
        // A rate this browser's output can't run at: its own, and the pieces are converted.
        return new AudioContext();
      }
    },
    // The first time, macOS shows its question and waits for the person.
    startTimeoutMs: 120_000,
    runTimeoutMs: 3_000,
  };
}

/**
 * What this Mac plays, as a stream to record. Resolves once the app is
 * listening. Stopping the stream's track tells the app to stop; when the app
 * stops by itself, the track fires `ended`, as a shared tab's does.
 */
export async function openMacSystemAudio(deps: MacAudioDeps = windowDeps()): Promise<MediaStream> {
  let onMessage: (message: MacAudioMessage) => void = () => undefined;
  const unlisten = deps.listen((message) => onMessage(message));

  const rate = await new Promise<number>((resolve, reject) => {
    const timer = setTimeout(() => reject(new MacAudioError("macOS did not answer in time.")), deps.startTimeoutMs);
    onMessage = (message) => {
      if (!("state" in message)) return;
      clearTimeout(timer);
      if (message.state === "started") resolve(message.rate);
      else if (message.state === "failed") reject(new MacAudioError(message.detail ?? "failed", message.reason === "refused"));
      else reject(new MacAudioError("stopped"));
    };
    if (!deps.tell({ audio: "start" })) {
      clearTimeout(timer);
      reject(new MacAudioError("This window can't record the Mac's sound."));
    }
  }).catch((error: unknown) => {
    unlisten();
    deps.tell({ audio: "stop" });
    throw error;
  });

  const context = deps.createContext(Math.min(rate, MAX_BUFFER_RATE));
  const destination = context.createMediaStreamDestination();
  try {
    // The app sends one channel. Recorded as one, every bit goes to it.
    destination.channelCount = 1;
  } catch {
    // Two identical channels record as well, at a little more cost.
  }
  const track = destination.stream.getAudioTracks()[0];
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    unlisten();
    void context.close().catch(() => undefined);
  };
  if (!track) {
    close();
    deps.tell({ audio: "stop" });
    throw new MacAudioError("The stream has no sound track.");
  }

  // A context that is not running plays nothing into the stream, and the
  // recording would be silent without anyone knowing. Better to fail now.
  await context.resume().catch(() => undefined);
  if (context.state !== "running") {
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, deps.runTimeoutMs);
      context.addEventListener("statechange", () => {
        if (context.state === "running") {
          clearTimeout(timer);
          resolve();
        }
      });
    });
  }
  if (context.state !== "running") {
    close();
    deps.tell({ audio: "stop" });
    throw new MacAudioError("The sound could not be played into the recording.");
  }

  let next: number | null = null;
  onMessage = (message) => {
    if (closed) return;
    if ("pcm" in message) {
      const piece = fitRate(decodePcm16(message.pcm), message.rate);
      if (piece.samples.length === 0) return;
      const buffer = context.createBuffer(1, piece.samples.length, piece.rate);
      buffer.copyToChannel(piece.samples, 0);
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(destination);
      const start = nextStartFrame(next, context.currentTime, context.sampleRate);
      // A hair past the frame, so rounding never lands on the one before.
      source.start((start + 0.01) / context.sampleRate);
      next = start + Math.round(buffer.duration * context.sampleRate);
      return;
    }
    if (message.state === "stopped" || message.state === "failed") {
      close();
      track.dispatchEvent(new Event("ended"));
    }
  };

  // The recorder lets a stream go by stopping its tracks: that is the app's cue.
  const stopTrack = track.stop.bind(track);
  track.stop = () => {
    if (!closed) deps.tell({ audio: "stop" });
    close();
    stopTrack();
  };
  return destination.stream;
}
