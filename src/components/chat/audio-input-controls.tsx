"use client";

import { Loader2, Mic } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import type { AudioInput } from "./use-audio-input";

const iconButtonClassName = "size-7 shrink-0 rounded-md p-0 [@media(pointer:coarse)]:size-11";

export function AudioInputControls({ input, disabled }: { input: AudioInput; disabled?: boolean }) {
  const t = useT();
  if (!input.visible) return null;
  const recording = input.phase === "recording";
  const time = `${Math.floor(input.seconds / 60)}:${String(input.seconds % 60).padStart(2, "0")}`;
  const status = recording ? t("Recording · Stops after 3 minutes")
    : input.phase === "requesting" ? t("Waiting for microphone permission…") : t("Transcribing…");
  const label = recording ? t("Stop recording and transcribe")
    : input.busy ? status : input.supported ? t("Dictate a message")
      : t("Audio input needs a browser with microphone recording support.");
  return (
    <div role="group" aria-label={t("Audio input")}
      className="inline-flex shrink-0 items-center gap-2">
      {input.busy ? <>
        <span role="status" className="sr-only">{status}</span>
        <span title={recording ? t("Recording {time} · Stops after 3 minutes", { time }) : status}
          className="inline-flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          {recording ? <>
            <span className="size-1.5 shrink-0 rounded-full bg-destructive" aria-hidden="true" />
            <span role="timer" aria-live="off" className="tabular-nums">{time}</span>
          </> : <span aria-hidden="true" className="max-w-24 truncate">{status}</span>}
        </span>
      </> : null}
      <Button type="button" variant={recording ? "secondary" : "ghost"} size="sm"
        aria-label={label} title={label} onClick={recording ? input.stop : input.start}
        disabled={disabled || !input.supported || (input.busy && !recording)}
        className={cn(iconButtonClassName, recording
          ? "rounded-lg bg-muted-foreground/10 text-foreground/70 hover:bg-muted-foreground/20 hover:text-foreground"
          : "text-muted-foreground")}>
        {input.busy && !recording ? <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          : <Mic className="size-4" aria-hidden="true" />}
      </Button>
    </div>
  );
}

export function AudioInputStatus({ input }: { input: AudioInput }) {
  const t = useT();
  return input.error ? <p role="alert" className="px-3 pb-2 text-xs text-destructive">{t(input.error)}</p> : null;
}
