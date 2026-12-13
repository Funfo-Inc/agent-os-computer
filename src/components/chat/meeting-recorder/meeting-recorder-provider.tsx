"use client";

import * as React from "react";

import { MacAudioError, macSystemAudioAvailable, openMacSystemAudio } from "@/lib/meeting-recorder/mac-audio";
import {
  choiceIn,
  loadMicrophones,
  readMicrophoneChoice,
  writeMicrophoneChoice,
  type MicrophoneChoice,
} from "@/lib/meeting-recorder/microphones";
import {
  MAX_RECORDING_MS,
  RECORDING_MODES,
  STALE_RECORDING_MS,
  detectRecorderEnvironment,
  modeAvailability,
  offeredModes,
  type ModeAvailability,
  type RecordingMode,
} from "@/lib/meeting-recorder/recording";
import {
  MeetingRecordingSession,
  RecorderStartError,
  recordingFiles,
  type RecorderStartErrorCode,
  type SessionDeps,
  type SessionSnapshot,
} from "@/lib/meeting-recorder/session";
import {
  openRecordingStore,
  pendingRecordingsFor,
  type RecordingMeta,
  type RecordingStore,
} from "@/lib/meeting-recorder/store";

/**
 * The one meeting recording this tab may be making, held ABOVE the pages
 * (mounted around the app shell), so moving to a Project or another agent
 * doesn't stop it. The composer of the agent it was started for shows the
 * recording bar; every other page shows the header pill that leads back.
 * docs/meeting-minutes.md → "Recording in the browser".
 */

/** A recording read back for a composer, still kept in this browser. */
export type CollectedRecording = { id: string; files: File[] };

type MeetingRecorderValue = {
  snapshot: SessionSnapshot | null;
  /** Live loudness, read by the meters on each animation frame. */
  levels: () => { you: number; meeting: number | null };
  availability: Record<RecordingMode, ModeAvailability> | null;
  /** The ways offered here: all three in a browser, two in the Mac app. */
  modes: readonly RecordingMode[];
  /** The Mac app records the meeting's sound itself, so the setup says so (see `mac-audio.ts`). */
  macSystemAudio: boolean;
  preferredMode: RecordingMode;
  setPreferredMode: (mode: RecordingMode) => void;
  /** The microphone the person chose; `null` is the system's default. Kept in this browser. */
  microphone: MicrophoneChoice | null;
  setMicrophone: (choice: MicrophoneChoice | null) => void;
  /**
   * The microphones to choose from, loaded when the person opens the list
   * (`microphones.ts` says why not sooner). Rejects when the microphone is
   * refused or there is none.
   */
  listMicrophones: () => Promise<MicrophoneChoice[]>;
  start: (input: { mode: RecordingMode; agentSlug: string; workspaceSlug: string; promptApp?: string }) => Promise<RecorderStartErrorCode | null>;
  setPaused: (id: string, paused: boolean) => void;
  /**
   * Stop and hand back the files to attach. The recording stays in this
   * browser, held out of the "ready to attach" offer, until the composer says
   * how its upload ended: `recordingUploaded` or `recordingNotAttached`.
   */
  stopAndCollect: () => Promise<CollectedRecording>;
  /** Stop now, even if the destination composer has not mounted yet. */
  stopForAttachment: (id: string) => Promise<void>;
  takeAttachmentRequest: (id: string) => boolean;
  discard: () => Promise<void>;
  /** Unattached recordings this browser holds for one agent's composer. */
  pendingFor: (workspaceSlug: string, agentSlug: string) => RecordingMeta[];
  collectPending: (meta: RecordingMeta) => Promise<CollectedRecording>;
  discardPending: (meta: RecordingMeta) => Promise<void>;
  /** Its files are uploaded (they're in Drive now): drop the browser's copy. */
  recordingUploaded: (id: string) => Promise<void>;
  /** The composer let it go before the upload finished: offer it again. */
  recordingNotAttached: (id: string) => void;
};

const MeetingRecorderContext = React.createContext<MeetingRecorderValue | null>(null);

export function useMeetingRecorder(): MeetingRecorderValue | null {
  return React.useContext(MeetingRecorderContext);
}

const noSnapshot = () => null;
const noSubscribe = () => () => undefined;
const PREFERRED_MODE_KEY = "agent-os:meeting-recording-mode";

/** This browser's storage, or nothing where reading it throws (private browsing). */
function safeStorage(): Storage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

const microphoneDeps = {
  getUserMedia: (constraints: MediaStreamConstraints) => navigator.mediaDevices.getUserMedia(constraints),
  listDevices: () => navigator.mediaDevices.enumerateDevices(),
};

function browserDeps(store: RecordingStore): SessionDeps {
  return {
    ...microphoneDeps,
    // The Mac app has no share picker: it records what the Mac plays itself.
    getDisplayMedia: (options) =>
      macSystemAudioAvailable()
        ? openMacSystemAudio().catch((error: unknown) => {
            throw new RecorderStartError(
              error instanceof MacAudioError && error.refused ? "system-audio-blocked" : "system-audio-failed",
              error instanceof Error ? error.message : String(error),
            );
          })
        : navigator.mediaDevices.getDisplayMedia(options),
    createRecorder: (stream, options) => new MediaRecorder(stream, options),
    streamOf: (tracks) => new MediaStream(tracks),
    isTypeSupported: (mime) => MediaRecorder.isTypeSupported(mime),
    isChromium: detectRecorderEnvironment().isChromium,
    createAudioContext: () => (typeof AudioContext === "function" ? new AudioContext() : null),
    store,
    now: () => Date.now(),
    newId: () => crypto.randomUUID(),
  };
}

export function MeetingRecorderProvider({ children }: { children: React.ReactNode }) {
  const storeRef = React.useRef<Promise<RecordingStore> | null>(null);
  const getStore = React.useCallback(() => (storeRef.current ??= openRecordingStore()), []);
  const [session, setSession] = React.useState<MeetingRecordingSession | null>(null);
  const occupied = React.useRef(false);
  const requestedAttachment = React.useRef<string | null>(null);
  const [pending, setPending] = React.useState<RecordingMeta[]>([]);
  // Recordings this tab has handed to a composer whose upload hasn't finished.
  // Kept in the browser but not offered: their chips are already attached.
  // Only this tab knows; a reload forgets, which is right, since a reload
  // also ends the upload.
  const [held, setHeld] = React.useState<ReadonlySet<string>>(() => new Set());
  const hold = React.useCallback((id: string, on: boolean) => {
    setHeld((current) => {
      if (current.has(id) === on) return current;
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);
  const [availability, setAvailability] = React.useState<MeetingRecorderValue["availability"]>(null);
  const [modes, setModes] = React.useState<readonly RecordingMode[]>(RECORDING_MODES);
  const [macSystemAudio, setMacSystemAudio] = React.useState(false);
  const [preferredMode, updatePreferredMode] = React.useState<RecordingMode>("room");
  const setPreferredMode = React.useCallback((mode: RecordingMode) => {
    updatePreferredMode(mode);
    try { window.localStorage.setItem(PREFERRED_MODE_KEY, mode); } catch { /* Private browsing can deny storage. */ }
  }, []);
  const [microphone, updateMicrophone] = React.useState<MicrophoneChoice | null>(null);
  const setMicrophone = React.useCallback((choice: MicrophoneChoice | null) => {
    updateMicrophone(choice);
    writeMicrophoneChoice(safeStorage(), choice);
  }, []);
  const listMicrophones = React.useCallback(async () => {
    const list = await loadMicrophones(microphoneDeps);
    // What the list shows is what records: a choice that is not connected goes back to the default.
    const kept = choiceIn(readMicrophoneChoice(safeStorage()), list);
    updateMicrophone((current) => (current?.id === kept?.id ? current : kept));
    writeMicrophoneChoice(safeStorage(), kept);
    return list;
  }, []);

  const subscribe = React.useMemo(
    () => (session ? (listener: () => void) => session.subscribe(listener) : noSubscribe),
    [session],
  );
  const getSnapshot = React.useMemo(() => (session ? () => session.snapshot() : noSnapshot), [session]);
  const snapshot = React.useSyncExternalStore(subscribe, getSnapshot, noSnapshot);

  const refreshPending = React.useCallback(async () => {
    try {
      setPending(await (await getStore()).listMeta());
    } catch {
      setPending([]);
    }
  }, [getStore]);

  React.useEffect(() => {
    const environment = detectRecorderEnvironment();
    setAvailability(modeAvailability(environment));
    setModes(offeredModes(environment));
    setMacSystemAudio(environment.macSystemAudio);
    updateMicrophone(readMicrophoneChoice(safeStorage()));
    try {
      const saved = window.localStorage.getItem(PREFERRED_MODE_KEY);
      if (saved === "room" || saved === "tab" || saved === "app") updatePreferredMode(saved);
    } catch { /* The room remains the default when storage is unavailable. */ }
    void refreshPending();
    // Another tab may have finished (or died mid-) recording meanwhile.
    const onVisible = () => {
      if (document.visibilityState === "visible") void refreshPending();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [refreshPending]);

  // While recording: the tab says so, the screen stays awake, leaving asks
  // first, and the 4-hour cap ends it (the files then wait in the agent's
  // composer as a finished recording).
  React.useEffect(() => {
    if (!session) return;
    const original = document.title;
    document.title = `● ${original}`;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    let wakeLock: { release: () => Promise<void> } | null = null;
    const lock = async () => {
      try {
        wakeLock = (await (navigator as Navigator & { wakeLock?: { request: (type: "screen") => Promise<{ release: () => Promise<void> }> } }).wakeLock?.request("screen")) ?? null;
      } catch {
        wakeLock = null;
      }
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void lock();
    };
    void lock();
    document.addEventListener("visibilitychange", onVisible);
    const limit = window.setTimeout(() => {
      if (session.snapshot().phase !== "recording") return;
      void session.stop("limit").finally(() => {
        occupied.current = false;
        setSession(null);
        void refreshPending();
      });
    }, Math.max(0, MAX_RECORDING_MS - (Date.now() - session.snapshot().startedAt)));
    return () => {
      document.title = document.title.startsWith("● ") ? document.title.slice(2) : original;
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("visibilitychange", onVisible);
      window.clearTimeout(limit);
      void wakeLock?.release().catch(() => undefined);
    };
  }, [refreshPending, session]);

  const start = React.useCallback<MeetingRecorderValue["start"]>(
    async (input) => {
      if (occupied.current) return "busy";
      occupied.current = true;
      try {
        const next = await MeetingRecordingSession.start({ ...input, microphone }, browserDeps(await getStore()));
        // Found again under a new id: remember that one.
        if (next.microphone && next.microphone.id !== microphone?.id) setMicrophone(next.microphone);
        setSession(next);
        return null;
      } catch (error) {
        occupied.current = false;
        return error instanceof RecorderStartError ? error.code : "share-failed";
      }
    },
    [getStore, microphone, setMicrophone],
  );

  // Read a recording back for a composer and hold it. Its slices stay until
  // the upload finishes (`recordingUploaded`): deleting them here lost the
  // meeting whenever the page closed during that upload.
  const collect = React.useCallback(
    async (meta: RecordingMeta): Promise<CollectedRecording> => {
      hold(meta.id, true);
      try {
        const files = await recordingFiles(await getStore(), meta);
        if (files.length === 0) throw new Error("No audio was saved.");
        await refreshPending();
        return { id: meta.id, files };
      } catch (error) {
        hold(meta.id, false);
        throw error;
      }
    },
    [getStore, hold, refreshPending],
  );

  const stopSession = React.useCallback(async () => {
    if (!session || session.snapshot().phase !== "recording") throw new Error("Recording already stopped.");
    try {
      return await session.stop();
    } finally {
      occupied.current = false;
      setSession(null);
    }
  }, [session]);

  const setPaused = React.useCallback((id: string, paused: boolean) => {
    if (session?.id === id) session.setPaused(paused);
  }, [session]);
  const paused = snapshot?.pausedAt != null;
  React.useEffect(() => {
    if (!session || !paused) return;
    const timer = window.setInterval(() => {
      void session.keepPausedAlive().catch((error) => console.warn("[meeting-recorder] paused_heartbeat_failed", error));
    }, STALE_RECORDING_MS / 3);
    return () => window.clearInterval(timer);
  }, [session, paused]);

  const stopAndCollect = React.useCallback(async () => collect(await stopSession()), [collect, stopSession]);

  const stopForAttachment = React.useCallback(async (id: string) => {
    if (!session || session.id !== id || session.snapshot().phase !== "recording") return;
    await stopSession();
    requestedAttachment.current = id;
    await refreshPending();
  }, [refreshPending, session, stopSession]);

  const takeAttachmentRequest = React.useCallback((id: string) => {
    if (requestedAttachment.current !== id) return false;
    requestedAttachment.current = null;
    return true;
  }, []);

  const recordingUploaded = React.useCallback(
    async (id: string) => {
      try {
        await (await getStore()).remove(id);
      } finally {
        hold(id, false);
        await refreshPending();
      }
    },
    [getStore, hold, refreshPending],
  );

  const recordingNotAttached = React.useCallback((id: string) => hold(id, false), [hold]);

  const discard = React.useCallback(async () => {
    if (!session || session.snapshot().phase !== "recording") return;
    try {
      await session.discard();
    } finally {
      occupied.current = false;
      setSession(null);
      await refreshPending();
    }
  }, [refreshPending, session]);

  const discardPending = React.useCallback(
    async (meta: RecordingMeta) => {
      await (await getStore()).remove(meta.id);
      await refreshPending();
    },
    [getStore, refreshPending],
  );

  // A recording another tab stopped writing becomes "interrupted" only once it
  // has been quiet for STALE_RECORDING_MS; re-check at that moment, so a tab
  // reopened right after closing still offers what was saved.
  const [staleTick, setStaleTick] = React.useState(0);
  React.useEffect(() => {
    const now = Date.now();
    const waits = pending
      .filter((meta) => meta.endedAt === null && meta.id !== session?.id)
      .map((meta) => meta.updatedAt + STALE_RECORDING_MS - now)
      .filter((ms) => ms >= 0);
    if (waits.length === 0) return;
    const timer = window.setTimeout(() => setStaleTick((n) => n + 1), Math.min(...waits) + 250);
    return () => window.clearTimeout(timer);
  }, [pending, session, staleTick]);

  const pendingFor = React.useCallback(
    (workspaceSlug: string, agentSlug: string) =>
      pendingRecordingsFor(pending, {
        workspaceSlug,
        agentSlug,
        activeId: session?.id ?? null,
        heldIds: held,
        now: Date.now(),
        staleMs: STALE_RECORDING_MS,
      }),
    // `staleTick` re-runs this when a quiet recording turns stale.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [held, pending, session, staleTick],
  );

  const levels = React.useCallback(
    () => session?.levels() ?? { you: 0, meeting: null },
    [session],
  );

  const value = React.useMemo<MeetingRecorderValue>(
    () => ({
      snapshot,
      levels,
      availability,
      modes,
      macSystemAudio,
      preferredMode,
      setPreferredMode,
      microphone,
      setMicrophone,
      listMicrophones,
      start,
      setPaused,
      stopAndCollect,
      stopForAttachment,
      takeAttachmentRequest,
      discard,
      pendingFor,
      collectPending: collect,
      discardPending,
      recordingUploaded,
      recordingNotAttached,
    }),
    [availability, collect, discard, discardPending, levels, listMicrophones, macSystemAudio, microphone, modes, pendingFor, preferredMode, recordingNotAttached, recordingUploaded, setMicrophone, setPreferredMode, snapshot, start, setPaused, stopAndCollect, stopForAttachment, takeAttachmentRequest],
  );

  return <MeetingRecorderContext.Provider value={value}>{children}</MeetingRecorderContext.Provider>;
}
