"use client";

/**
 * A playable card for audio in chat: a recording someone attached to their
 * message, or an audio file an agent made and named in its reply.
 *
 * It wears the file card's chrome (`.agent-os-file-card`, audio tint): the
 * tinted square is the play button, and a seek bar with the time sits under
 * the name. It replaces the browser's own `<audio controls>`, which looks
 * different in every browser (WebKit's grey bar in the Mac app) and nothing
 * like the rest of the chat.
 *
 * One card plays at a time: starting one pauses whichever was playing.
 *
 * Every element is phrasing content (spans, button, input, a, audio), so the
 * card is legal inside the `<p>` a reply's markdown wraps it in.
 */
import { Download, LoaderCircle, Pause, Play } from "lucide-react";
import * as React from "react";

import { KIND_TINT_VAR, fileCardSubtitle, fileExtensionOf } from "@/components/chat/file-card-shared";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/** The card that is playing now, so starting another can pause it. */
let nowPlaying: HTMLAudioElement | null = null;

/** `m:ss`, or `h:mm:ss` from an hour up. */
export function formatAudioTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

/** The time shown on the card: the length before it starts, then `elapsed / length`. */
export function audioCardTimeLabel(time: number, duration: number | null, started: boolean): string {
  if (!started) return duration == null ? "" : formatAudioTime(duration);
  return duration == null ? formatAudioTime(time) : `${formatAudioTime(time)} / ${formatAudioTime(duration)}`;
}

type AudioCardState = "idle" | "loading" | "playing" | "paused" | "error";

export type AudioCardProps = {
  name: string;
  /** The file's address when it is known up front (an attachment). */
  src?: string;
  /**
   * Finds the address on the first press instead (a file on the agent
   * computer, where asking for it costs a round trip).
   */
  loadSrc?: () => Promise<string>;
  /** Where the download button goes; no button without one. */
  downloadUrl?: string;
  className?: string;
};

export function AudioCard({ name, src, loadSrc, downloadUrl, className }: AudioCardProps) {
  const t = useT();
  const audioRef = React.useRef<HTMLAudioElement>(null);
  const loadedSrc = React.useRef<Promise<void> | null>(null);
  const [state, setState] = React.useState<AudioCardState>("idle");
  const [time, setTime] = React.useState(0);
  const [duration, setDuration] = React.useState<number | null>(null);

  React.useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const readDuration = () => setDuration(Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : null);
    const onPlay = () => {
      if (nowPlaying && nowPlaying !== audio) nowPlaying.pause();
      nowPlaying = audio;
    };
    const onPlaying = () => setState("playing");
    const onWaiting = () => setState((s) => (s === "playing" ? "loading" : s));
    const onPause = () => {
      if (nowPlaying === audio) nowPlaying = null;
      setState((s) => (s === "error" || s === "idle" ? s : "paused"));
    };
    const onEnded = () => {
      if (nowPlaying === audio) nowPlaying = null;
      audio.currentTime = 0;
      setTime(0);
      setState("idle");
    };
    const onTime = () => setTime(audio.currentTime);
    const onError = () => setState("error");
    audio.addEventListener("loadedmetadata", readDuration);
    audio.addEventListener("durationchange", readDuration);
    audio.addEventListener("play", onPlay);
    audio.addEventListener("playing", onPlaying);
    audio.addEventListener("waiting", onWaiting);
    audio.addEventListener("pause", onPause);
    audio.addEventListener("ended", onEnded);
    audio.addEventListener("timeupdate", onTime);
    audio.addEventListener("error", onError);
    readDuration();
    return () => {
      audio.removeEventListener("loadedmetadata", readDuration);
      audio.removeEventListener("durationchange", readDuration);
      audio.removeEventListener("play", onPlay);
      audio.removeEventListener("playing", onPlaying);
      audio.removeEventListener("waiting", onWaiting);
      audio.removeEventListener("pause", onPause);
      audio.removeEventListener("ended", onEnded);
      audio.removeEventListener("timeupdate", onTime);
      audio.removeEventListener("error", onError);
      audio.pause();
      if (nowPlaying === audio) nowPlaying = null;
    };
  }, []);

  /** Make sure the element has its source, asking for it once if needed. */
  const ensureSrc = React.useCallback((audio: HTMLAudioElement): Promise<void> => {
    if (src || audio.getAttribute("src")) return Promise.resolve();
    if (!loadSrc) return Promise.reject(new Error("no audio source"));
    loadedSrc.current ??= loadSrc().then(
      (url) => {
        audio.src = url;
      },
      (error: unknown) => {
        loadedSrc.current = null;
        throw error;
      },
    );
    return loadedSrc.current;
  }, [src, loadSrc]);

  const toggle = async () => {
    const audio = audioRef.current;
    if (!audio || state === "error") return;
    if (!audio.paused) {
      audio.pause();
      return;
    }
    setState("loading");
    try {
      await ensureSrc(audio);
      await audio.play();
    } catch (error) {
      // A browser that won't start sound after the wait for the address
      // (Safari counts the press as spent) leaves the card ready: the next
      // press plays at once, because the address is there now.
      if (error instanceof DOMException && error.name === "NotAllowedError") {
        setState("paused");
        return;
      }
      if (error instanceof DOMException && error.name === "AbortError") return;
      setState("error");
    }
  };

  const seek = (value: number) => {
    const audio = audioRef.current;
    if (!audio || !Number.isFinite(value)) return;
    audio.currentTime = value;
    setTime(value);
    if (state === "idle") setState("paused");
  };

  const started = state !== "idle" || time > 0;
  // Before the length is known (an agent's file waits for its first press),
  // say what it is, like the other file cards: "Audio · WAV".
  const label =
    state === "error"
      ? t("Can't play this here")
      : audioCardTimeLabel(time, duration, started) ||
        fileCardSubtitle({ t, kind: "audio", extensionUpper: fileExtensionOf(name) });
  const progress = duration ? Math.min(100, (time / duration) * 100) : 0;
  const playing = state === "playing";

  return (
    <span
      className={cn("agent-os-file-card agent-os-audio-card", className)}
      data-state={state}
      style={
        {
          "--agent-os-file-card-tint": KIND_TINT_VAR.audio,
          "--agent-os-audio-progress": `${progress}%`,
        } as React.CSSProperties
      }
    >
      <button
        type="button"
        className="agent-os-file-card__thumb agent-os-audio-card__play"
        aria-label={`${playing ? t("Pause") : t("Play")}: ${name}`}
        disabled={state === "error"}
        onClick={() => void toggle()}
      >
        {state === "loading" ? (
          <LoaderCircle aria-hidden="true" className="agent-os-audio-card__icon animate-spin" />
        ) : playing ? (
          <Pause aria-hidden="true" className="agent-os-audio-card__icon" fill="currentColor" strokeWidth={0} />
        ) : (
          <Play aria-hidden="true" className="agent-os-audio-card__icon agent-os-audio-card__icon--play" fill="currentColor" strokeWidth={0} />
        )}
      </button>
      <span className="agent-os-audio-card__body">
        <span className="agent-os-file-card__name" title={name}>
          {name}
        </span>
        <span className="agent-os-audio-card__track">
          <input
            type="range"
            className="agent-os-audio-card__seek"
            aria-label={t("Playback position")}
            aria-valuetext={audioCardTimeLabel(time, duration, true)}
            min={0}
            max={duration ?? 0}
            step="any"
            value={duration ? Math.min(time, duration) : 0}
            disabled={!duration || state === "error"}
            onChange={(event) => seek(Number(event.currentTarget.value))}
          />
          <span className="agent-os-audio-card__time" aria-live="off">
            {label}
          </span>
        </span>
      </span>
      {downloadUrl ? (
        <a
          className="agent-os-audio-card__download"
          href={downloadUrl}
          download={name}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`${t("Download")}: ${name}`}
          title={t("Download")}
        >
          <Download aria-hidden="true" className="size-3.5" />
        </a>
      ) : null}
      <audio ref={audioRef} src={src} preload={src ? "metadata" : "none"} hidden />
    </span>
  );
}
