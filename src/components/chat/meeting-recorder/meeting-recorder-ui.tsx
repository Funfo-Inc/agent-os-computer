"use client";

import { AlertTriangle, Loader2 } from "lucide-react";
import * as React from "react";

import { buildModuleUrl, updateShellUrl } from "@/components/shell/navigation";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useT } from "@/lib/i18n";
import {
  formatElapsed,
  roundedMinutes,
} from "@/lib/meeting-recorder/recording";
import type { SessionSnapshot } from "@/lib/meeting-recorder/session";
import type { RecordingMeta } from "@/lib/meeting-recorder/store";
import { cn } from "@/lib/utils";

import { useMeetingRecorder } from "./meeting-recorder-provider";
import { MeetingRecorderSetup } from "./meeting-recorder-setup";

/** Existing chats use the same setup as the agent's welcome screen. */
export function MeetingRecorderDialog({
  open,
  onOpenChange,
  agentSlug,
  workspaceSlug,
  keyMissing,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  agentSlug: string;
  workspaceSlug: string;
  keyMissing: boolean;
}) {
  const t = useT();
  const [starting, setStarting] = React.useState(false);
  return (
    <Dialog open={open} onOpenChange={(next) => !starting && onOpenChange(next)}>
      <DialogContent showCloseButton={!starting} className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("Record a meeting")}</DialogTitle>
          <DialogDescription>{t("Choose where the meeting's sound comes from.")}</DialogDescription>
        </DialogHeader>
        <div className="px-5 pb-5 pt-1">
          <MeetingRecorderSetup
            agentSlug={agentSlug}
            workspaceSlug={workspaceSlug}
            keyMissing={keyMissing}
            onStartingChange={setStarting}
            onStarted={() => onOpenChange(false)}
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}

function useElapsed(snapshot: SessionSnapshot | null): number {
  const start = snapshot?.clockOrigin;
  const pausedAt = snapshot?.pausedAt;
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    if (start == null || pausedAt != null) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [start, pausedAt]);
  return start == null ? 0 : Math.max(0, (pausedAt ?? now) - start);
}

function LevelBar({ level, tone }: { level: React.RefObject<HTMLSpanElement | null>; tone: "you" | "meeting" }) {
  return (
    <span className="h-1.5 overflow-hidden rounded-full bg-muted">
      <span
        ref={level}
        className={cn("block h-full w-0 rounded-full transition-[width] duration-75", tone === "you" ? "bg-violet-500" : "bg-teal-500")}
      />
    </span>
  );
}

/** The composer while it records: time, both sides' levels, what's saved, Stop and Discard. */
export function MeetingRecorderBar({
  snapshot,
  onStop,
}: {
  snapshot: SessionSnapshot;
  /** Stop, and put the files into this composer. */
  onStop: () => void;
}) {
  const t = useT();
  const recorder = useMeetingRecorder();
  const elapsed = useElapsed(snapshot);
  const you = React.useRef<HTMLSpanElement | null>(null);
  const meeting = React.useRef<HTMLSpanElement | null>(null);
  const [confirmDiscard, setConfirmDiscard] = React.useState(false);
  const stopping = snapshot.phase === "stopping";

  React.useEffect(() => {
    if (!recorder) return;
    let frame = 0;
    const draw = () => {
      const levels = recorder.levels();
      if (you.current) you.current.style.width = `${Math.round(levels.you * 100)}%`;
      if (meeting.current) meeting.current.style.width = `${Math.round((levels.meeting ?? 0) * 100)}%`;
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [recorder]);

  React.useEffect(() => {
    if (!confirmDiscard) return;
    const timer = window.setTimeout(() => setConfirmDiscard(false), 4000);
    return () => window.clearTimeout(timer);
  }, [confirmDiscard]);

  // In the Mac app the second track is what the Mac plays, whichever mode was picked.
  const macAudio = recorder?.macSystemAudio === true;
  const otherLabel = macAudio ? t("This Mac's sound") : snapshot.mode === "tab" ? t("Meeting tab") : t("Computer sound");
  return (
    <div className="mx-1 mb-1 border-b px-2 pb-2.5 pt-1" role="group" aria-label={t("Meeting recording")}>
      <div className="flex items-center gap-2">
        <span className={cn("size-2 shrink-0 rounded-full bg-destructive", !stopping && snapshot.pausedAt === null && "animate-pulse motion-reduce:animate-none")} aria-hidden="true" />
        <span className="text-sm font-semibold">{stopping ? t("Stopping…") : snapshot.pausedAt !== null ? t("Paused") : t("Recording")}</span>
        <span role="timer" aria-live="off" className="text-sm tabular-nums text-muted-foreground">{formatElapsed(elapsed)}</span>
        <span className="ml-auto flex items-center gap-1.5">
          <Button
            type="button"
            size="xs"
            variant={confirmDiscard ? "destructive" : "outline"}
            disabled={stopping}
            onClick={() => (confirmDiscard ? void recorder?.discard() : setConfirmDiscard(true))}
          >
            {confirmDiscard ? t("Delete recording?") : t("Discard")}
          </Button>
          {snapshot.promptApp && <Button type="button" size="xs" variant="outline" disabled={stopping}
            onClick={() => recorder?.setPaused(snapshot.id, snapshot.pausedAt === null)}>
            {snapshot.pausedAt === null ? t("Pause") : t("Resume")}
          </Button>}
          <Button type="button" size="xs" disabled={stopping} onClick={onStop}>
            {stopping ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> : null}
            {t("Stop")}
          </Button>
        </span>
      </div>
      <div className="mt-2 grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground">
        <span>{t("You")}</span>
        <LevelBar level={you} tone="you" />
        {snapshot.mode !== "room" ? (
          <>
            <span>{otherLabel}</span>
            <LevelBar level={meeting} tone="meeting" />
          </>
        ) : null}
      </div>
      <p className="mt-1.5 text-[11px] text-muted-foreground">
        {snapshot.shareEnded
          ? t(macAudio
              ? "This Mac's sound is no longer being recorded. Your microphone is still recording."
              : "Sharing stopped, so the meeting's sound is no longer recorded. Your microphone is still recording.")
          : snapshot.savedMs > 0
            ? t("Saved in this browser up to {time}. Keep this tab open; closing the computer's lid stops the recording.", { time: formatElapsed(snapshot.savedMs) })
            : t("Keep this tab open; closing the computer's lid stops the recording.")}
      </p>
      {snapshot.microphoneFellBack ? (
        <p className="mt-1 text-[11px] text-muted-foreground">{t("The microphone you chose wasn't found, so the default microphone is recording.")}</p>
      ) : null}
    </div>
  );
}

function startedLabel(ms: number): string {
  const date = new Date(ms);
  const sameDay = new Date().toDateString() === date.toDateString();
  return date.toLocaleString(undefined, sameDay
    ? { hour: "2-digit", minute: "2-digit" }
    : { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

/** A recording this browser kept that never reached a message: attach it or throw it away. */
export function MeetingRecoveryBanner({
  meta,
  onAttach,
}: {
  meta: RecordingMeta;
  onAttach: (meta: RecordingMeta) => void;
}) {
  const t = useT();
  const recorder = useMeetingRecorder();
  const vars = { time: startedLabel(meta.startedAt), minutes: String(roundedMinutes(meta.savedMs)) };
  const message =
    meta.endReason === "limit"
      ? t("A recording from {time} stopped at the 4-hour limit.", vars)
      : meta.endedAt === null
        ? t("A recording from {time} ({minutes} min) wasn't finished: the tab closed. What was saved is here.", vars)
        : t("A recording from {time} ({minutes} min) is ready to attach.", vars);
  return (
    <div role="status" className="mx-2 mb-1 mt-1 flex flex-wrap items-center gap-2 rounded-lg border bg-muted/60 px-3 py-2 text-xs">
      <AlertTriangle className="size-3.5 shrink-0 text-amber-500" aria-hidden="true" />
      <span className="min-w-0 flex-1">{message}</span>
      <Button type="button" size="xs" onClick={() => onAttach(meta)}>{t("Attach it")}</Button>
      <Button type="button" size="xs" variant="outline" onClick={() => void recorder?.discardPending(meta)}>{t("Discard")}</Button>
    </div>
  );
}

/** In the header on every page while a recording runs; leads back to its chat. */
export function MeetingRecordingPill() {
  const t = useT();
  const recorder = useMeetingRecorder();
  const snapshot = recorder?.snapshot ?? null;
  const elapsed = useElapsed(snapshot);
  if (!snapshot) return null;
  const open = () => {
    updateShellUrl(
      `${buildModuleUrl(snapshot.workspaceSlug, "chat", "Direct messages")}?agent=${encodeURIComponent(snapshot.agentSlug)}`,
    );
  };
  return (
    <button
      type="button"
      onClick={open}
      title={t("Go to the recording")}
      className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border bg-background px-3 text-xs font-semibold hover:bg-muted"
    >
      <span className={cn("size-2 rounded-full bg-destructive", snapshot.pausedAt === null && "animate-pulse motion-reduce:animate-none")} aria-hidden="true" />
      {t(snapshot.pausedAt === null ? "Recording {time}" : "Paused {time}", { time: formatElapsed(elapsed) })}
    </button>
  );
}
