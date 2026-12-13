"use client";

import * as React from "react";
import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { audioInputError } from "@/lib/audio-input/protocol";
import { AudioInputRecorder, type RecordingPhase } from "@/lib/audio-input/recorder";
import { useAudioInputSettings } from "./use-audio-input-settings";

export function useAudioInput({ scope, onText, disabled = false }: {
  scope: string | null;
  onText: (text: string) => void;
  disabled?: boolean;
}) {
  const apiFetch = useWorkspaceApi();
  const slug = useWorkspaceSlug();
  const settings = useAudioInputSettings();
  const [phase, setPhase] = React.useState<RecordingPhase>("idle");
  const [error, setError] = React.useState<string | null>(null);
  const [seconds, setSeconds] = React.useState(0);
  const [supported, setSupported] = React.useState(false);
  const recorder = React.useRef<AudioInputRecorder | null>(null);
  const latest = React.useRef({ onText, apiFetch });
  React.useLayoutEffect(() => { latest.current = { onText, apiFetch }; });
  React.useEffect(() => {
    setSupported(typeof navigator.mediaDevices?.getUserMedia === "function" && typeof MediaRecorder !== "undefined");
  }, []);

  // Recreate on conversation/computer changes. A late permission or HTTP result
  // can never put words into a different conversation, even if the hook survives.
  React.useLayoutEffect(() => {
    setError(null);
    if (!settings.available || disabled || !supported) return;
    const session = new AudioInputRecorder({
      getStream: () => navigator.mediaDevices.getUserMedia({ audio: true }),
      createRecorder: (stream) => {
        const mimeType = ["audio/webm;codecs=opus", "audio/mp4", "audio/webm", "audio/ogg;codecs=opus"]
          .find((type) => MediaRecorder.isTypeSupported(type));
        if (!mimeType) throw new Error("Unsupported recording format");
        return new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 64_000 });
      },
      transcribe: async (audio, signal) => {
        const response = await latest.current.apiFetch("/api/audio-input/transcriptions", {
          method: "POST", headers: { "Content-Type": audio.type }, body: audio,
          signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]),
        });
        const body = await response.json().catch(() => null);
        if (!response.ok) throw new Error(audioInputError(body?.code));
        if (typeof body?.text !== "string" || !body.text.trim()) throw new Error(audioInputError("empty"));
        return body.text;
      },
      onPhase: setPhase,
      onText: (text) => latest.current.onText(text),
      onError: setError,
    });
    recorder.current = session;
    return () => { session.cancel(); recorder.current = null; };
  }, [scope, slug, settings.available, disabled, supported]);

  React.useEffect(() => {
    if (phase !== "recording") return;
    const start = Date.now();
    setSeconds(0);
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 250);
    return () => clearInterval(timer);
  }, [phase]);

  return {
    visible: settings.available,
    supported,
    phase,
    seconds,
    error,
    busy: phase !== "idle",
    start: () => { setError(null); void recorder.current?.start(); },
    stop: () => recorder.current?.stop(),
    cancel: () => { recorder.current?.cancel(); setError(null); },
  };
}
export type AudioInput = ReturnType<typeof useAudioInput>;
