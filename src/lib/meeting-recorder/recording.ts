/**
 * Meeting recording in the browser: the pure rules (who gets the button, which
 * modes this browser can do, what Chrome is asked for, file names, limits).
 * The session (streams, recorders) is `session.ts`; the slices on disk are
 * `store.ts`; docs/meeting-minutes.md has the overview.
 *
 * Three ways to record, because a meeting's sound comes from different places:
 *   - room:  the microphone only — an in-person meeting. Any browser.
 *   - tab:   the microphone plus a browser tab's sound (Google Meet, or Zoom /
 *            Teams on the web) through Chrome's share picker.
 *   - app:   the microphone plus the computer's sound (the Zoom or Teams app)
 *            through "Entire screen" + "Also share system audio".
 * In the Mac app there is no share picker: the app itself records what the Mac
 * plays (`mac-audio.ts`). A browser and a desktop app are then recorded the
 * same way, so the Mac app offers two ways, not three: `room` and `app`
 * (`offeredModes`).
 * The microphone and the shared sound are recorded as TWO files, so the agent
 * knows exactly which lines are the person's and which are the other side's,
 * and speakers' sound isn't doubled by the microphone picking it up.
 */

import { macSystemAudioAvailable } from "./mac-audio";

/** The tool that makes a recording useful: holding it is what shows the button. */
export const MEETING_TRANSCRIBE_TOOL = "transcribe_meeting";

/** An agent can take a meeting recording only when it can transcribe one. */
export function canRecordMeetings(toolNames: readonly string[] | null | undefined): boolean {
  return Array.isArray(toolNames) && toolNames.includes(MEETING_TRANSCRIBE_TOOL);
}

export type RecordingMode = "room" | "tab" | "app";
export const RECORDING_MODES: readonly RecordingMode[] = ["room", "tab", "app"];

/**
 * The ways a person is offered here. In the Mac app `tab` and `app` would
 * record the very same thing, everything the Mac plays, so they are one choice.
 */
export function offeredModes(env: Pick<RecorderEnvironment, "macSystemAudio">): readonly RecordingMode[] {
  return env.macSystemAudio ? ["room", "app"] : RECORDING_MODES;
}

/** A remembered way, as one of those offered here: `tab` kept from a browser is `app` in the Mac app. */
export function offeredMode(mode: RecordingMode, offered: readonly RecordingMode[]): RecordingMode {
  if (offered.includes(mode)) return mode;
  return mode === "tab" && offered.includes("app") ? "app" : "room";
}

export type RecordingTrack = "you" | "meeting";

/** Four hours: past it the files outgrow a chat attachment and a sitting. */
export const MAX_RECORDING_MS = 4 * 60 * 60 * 1000;
/** Each slice reaches the browser's storage this often; a crash loses at most this much. */
export const SLICE_MS = 10_000;
/**
 * Opus from Chrome, Edge or Firefox (libopus, 20 ms frames) carries full-band
 * speech at 32 kbps: about 14 MB per track per hour, 58 MB at the 4-hour cap.
 */
export const OPUS_BITS_PER_SECOND = 32_000;
/**
 * AAC (Safari) needs about twice Opus's rate for the same sound: about 29 MB per
 * hour, 115 MB at the 4-hour cap, still under the 150 MB chat attachment cap.
 */
export const AAC_BITS_PER_SECOND = 64_000;
/** A recording whose tab stopped writing this long ago was interrupted, not still running elsewhere. */
export const STALE_RECORDING_MS = 45_000;

export type RecorderEnvironment = {
  hasGetUserMedia: boolean;
  hasGetDisplayMedia: boolean;
  hasMediaRecorder: boolean;
  /** Chrome, Edge or another Chromium: the only browsers that share sound. */
  isChromium: boolean;
  isMobile: boolean;
  /** The Mac app, which records what the Mac plays itself: no share picker needed. */
  macSystemAudio: boolean;
};

export type ModeAvailability = {
  available: boolean;
  /** Why not, as an English i18n key; null when available. */
  reason: string | null;
};

export function modeAvailability(env: RecorderEnvironment): Record<RecordingMode, ModeAvailability> {
  const canRecord = env.hasGetUserMedia && env.hasMediaRecorder;
  const room: ModeAvailability = canRecord
    ? { available: true, reason: null }
    : { available: false, reason: "This browser can't record audio." };
  const share = (): ModeAvailability => {
    if (!canRecord) return room;
    if (env.isMobile) return { available: false, reason: "Phones can only record the room." };
    if (env.macSystemAudio) return { available: true, reason: null };
    if (!env.hasGetDisplayMedia || !env.isChromium) {
      return { available: false, reason: "Recording a meeting's sound needs Chrome or Edge." };
    }
    return { available: true, reason: null };
  };
  return { room, tab: share(), app: share() };
}

/** Read the live browser. Client-only. */
export function detectRecorderEnvironment(
  nav: Navigator = navigator,
  win: Window & typeof globalThis = window,
): RecorderEnvironment {
  const brands = (nav as Navigator & { userAgentData?: { brands?: { brand: string }[]; mobile?: boolean } })
    .userAgentData;
  const ua = nav.userAgent;
  const isChromium = brands?.brands
    ? brands.brands.some((b) => /Chromium|Google Chrome|Microsoft Edge/.test(b.brand))
    : /Chrome\/|Edg\//.test(ua) && !/OPR\//.test(ua);
  const isMobile = brands?.mobile ?? /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
  return {
    hasGetUserMedia: typeof nav.mediaDevices?.getUserMedia === "function",
    hasGetDisplayMedia: typeof nav.mediaDevices?.getDisplayMedia === "function",
    hasMediaRecorder: typeof win.MediaRecorder === "function",
    isChromium,
    isMobile,
    macSystemAudio: macSystemAudioAvailable(win.document),
  };
}

/**
 * What Chrome's share picker is asked for. Video is required by the API but
 * never recorded; the picker opens on the right pane, hides this tab, and
 * keeps the meeting audible to the person while it's captured.
 */
export function displayMediaOptions(mode: Exclude<RecordingMode, "room">): DisplayMediaStreamOptions & Record<string, unknown> {
  return {
    video: { frameRate: 1 },
    audio: {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      suppressLocalAudioPlayback: false,
    } as MediaTrackConstraints,
    systemAudio: "include",
    selfBrowserSurface: "exclude",
    surfaceSwitching: "include",
    monitorTypeSurfaces: mode === "app" ? "include" : "exclude",
    displaySurface: mode === "app" ? "monitor" : "browser",
  };
}

export type RecordingFormat = { mime: string; type: string; ext: "webm" | "m4a" | "ogg" };

/**
 * The first format this browser records well. Chrome / Edge / Firefox: WebM Opus.
 * Safari, which is every browser on an iPhone: MP4 AAC, even though Safari 18.4+
 * also records WebM Opus. WebKit's Opus encoder sends 2.5 ms frames at a constant
 * rate, about 10 bytes a frame at 32 kbps, so it drops to narrowband: nothing
 * above 4 kHz, the sound of a phone line (two iPhone recordings, 2026-11-13).
 * AAC frames are a fixed 1024 samples and Apple's encoder keeps the full band.
 */
export function pickRecordingFormat(
  isTypeSupported: (mime: string) => boolean,
  isChromium: boolean,
): RecordingFormat | null {
  const opus = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus"];
  const aac = ["audio/mp4;codecs=mp4a.40.2", "audio/mp4"];
  for (const mime of isChromium ? [...opus, ...aac] : [...aac, ...opus]) {
    if (!isTypeSupported(mime)) continue;
    const type = mime.split(";")[0]!;
    const ext = type === "audio/mp4" ? "m4a" : type === "audio/ogg" ? "ogg" : "webm";
    return { mime, type, ext };
  }
  return null;
}

/** What each recorder is asked for: the rate that keeps speech full-band in that codec. */
export function audioBitsPerSecond(type: string): number {
  return type === "audio/mp4" ? AAC_BITS_PER_SECOND : OPUS_BITS_PER_SECOND;
}

/**
 * `meeting-20261112-1402-you.webm` / `-meeting.webm`, or no suffix when only
 * the room was recorded. The suffixes are what the `meeting-minutes` skill
 * reads to tell the two sides apart, and both files start at the same moment,
 * so their timestamps line up.
 */
export function recordingFileName(startedAt: Date, ext: string, track: RecordingTrack | null): string {
  const p = (n: number) => String(n).padStart(2, "0");
  const stamp = `${startedAt.getFullYear()}${p(startedAt.getMonth() + 1)}${p(startedAt.getDate())}-${p(startedAt.getHours())}${p(startedAt.getMinutes())}`;
  return `meeting-${stamp}${track ? `-${track}` : ""}.${ext}`;
}

/** "0:42:13". */
export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

/** "38 min" style length for the recovery banner, rounded to whole minutes (min 1). */
export function roundedMinutes(ms: number): number {
  return Math.max(1, Math.round(ms / 60_000));
}
