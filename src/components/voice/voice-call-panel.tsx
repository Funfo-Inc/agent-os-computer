"use client";

import { ChevronDown, Info, Loader2, Mic, MicOff, Phone, PhoneOff } from "lucide-react";
import * as React from "react";

import { AgentAvatar } from "@/components/agent-art/agent-avatar";
import { Button } from "@/components/ui/button";
import { DialogClose, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import type { VoiceStatus } from "@/lib/voice/voice-client";

export type VoiceTranscriptLine = { role: "user" | "assistant"; text: string };

/** Shared by the live call and the development preview; owns no audio resources. */
export function VoiceCallPanel({
  agentId, agentName, status, muted, audioLevel, elapsedSeconds,
  lines, hasWithheldTools, error, onToggleMute, onEnd, onRetry,
}: {
  agentId: string;
  agentName?: string;
  status: VoiceStatus;
  muted: boolean;
  audioLevel: number;
  elapsedSeconds: number;
  lines: VoiceTranscriptLine[];
  hasWithheldTools: boolean;
  error: string | null;
  onToggleMute: () => void;
  onEnd: () => void;
  onRetry: () => void;
}) {
  const t = useT();
  const [transcriptOpen, setTranscriptOpen] = React.useState(false);
  const transcriptRef = React.useRef<HTMLDivElement>(null);
  const live = status === "listening";
  const connecting = status === "connecting";
  const ended = !live && !connecting;
  const duration = `${Math.floor(elapsedSeconds / 60).toString().padStart(2, "0")}:${(elapsedSeconds % 60).toString().padStart(2, "0")}`;
  const level = live && !muted ? Math.min(1, Math.max(0, audioLevel)) : 0;

  React.useEffect(() => {
    const node = transcriptRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [lines, transcriptOpen]);

  return (
    <>
      <DialogHeader className="px-6 pt-5 pb-0">
        <DialogTitle className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
          <Phone className="size-3.5" />{t("Voice call")}
        </DialogTitle>
        <DialogDescription className="sr-only">
          {t("The agent hears you through your microphone and replies out loud.")}
        </DialogDescription>
      </DialogHeader>

      <div className="px-6 pt-9 pb-7 text-center">
        <div className="relative mx-auto mb-5 flex size-28 items-center justify-center rounded-full bg-cyan-500/5">
          <div className="absolute inset-2 rounded-full border border-cyan-500/10" />
          <AgentAvatar slug={agentId} name={agentName} px={80} className="relative size-20" />
        </div>
        <h2 className="mx-auto max-w-80 text-lg leading-relaxed font-semibold text-balance break-words">
          {agentName || t("Agent")}
        </h2>
        <div className="mt-2 flex h-5 items-center justify-center gap-2 text-xs text-muted-foreground">
          {connecting ? <Loader2 className="size-3 animate-spin motion-reduce:animate-none" /> : (
            <span className={cn("size-1.5 rounded-full", live ? "bg-emerald-500" : "bg-muted-foreground/40")} />
          )}
          <span role="status">{t(connecting ? "Connecting…" : live ? "Connected" : error ? "Couldn't connect" : "Call ended.")}</span>
          {!connecting && <><span aria-hidden="true">·</span><span className="tabular-nums">{duration}</span></>}
        </div>

        <div className="mt-7 flex h-10 items-center justify-center gap-1" aria-hidden="true">
          {[0.22, 0.38, 0.65, 0.45, 0.85, 0.6, 1, 0.72, 0.95, 0.5, 0.68, 0.35, 0.2].map((weight, index) => (
            <span key={index} className={cn("w-1 rounded-full transition-[height,background-color] duration-100 motion-reduce:transition-none", live && !muted ? "bg-cyan-500 dark:bg-cyan-400" : "bg-muted-foreground/25")}
              style={{ height: 4 + weight * level * 36 }} />
          ))}
        </div>
        <p className="mt-3 min-h-10 text-xs leading-5 text-muted-foreground" role="status">
          {t(connecting ? "Allow microphone access if prompted." : live ? muted ? "Microphone muted" : "Listening — just start talking" : error ? "Check your connection and microphone, then try again." : "Your microphone is off.")}
        </p>

        <div className="mt-5 flex items-start justify-center gap-9">
          {ended ? (
            <>
              <DialogClose render={<Button variant="outline" className="rounded-full px-6" />}>{t("Close")}</DialogClose>
              <Button className="rounded-full px-5" onClick={onRetry}><Phone className="size-4" />{t("Call again")}</Button>
            </>
          ) : (
            <>
              <div className="flex w-20 flex-col items-center gap-2.5">
                <Button variant="outline" size="icon" className={cn("size-13 rounded-full", muted && "border-foreground/20 bg-muted")}
                  disabled={!live} aria-pressed={muted} aria-label={t(muted ? "Unmute" : "Mute")} onClick={onToggleMute}>
                  {muted ? <MicOff className="size-5" /> : <Mic className="size-5" />}
                </Button>
                <span className="text-xs text-muted-foreground">{t(muted ? "Unmute" : "Mute")}</span>
              </div>
              <div className="flex w-20 flex-col items-center gap-2.5">
                <Button variant="destructive" size="icon" className="size-13 rounded-full bg-red-500 text-white hover:bg-red-600" aria-label={t("End call")} onClick={onEnd}>
                  <PhoneOff className="size-5" />
                </Button>
                <span className="text-xs text-muted-foreground">{t("End call")}</span>
              </div>
            </>
          )}
        </div>
      </div>

      {error && (
        <details className="mx-6 mb-5 rounded-xl bg-amber-500/8 px-3.5 py-3 text-xs text-amber-700 dark:text-amber-400">
          <summary className="cursor-pointer font-medium">{t("Call details")}</summary>
          <p className="mt-2 leading-5 break-words">{t(error)}</p>
        </details>
      )}
      {(lines.length > 0 || hasWithheldTools) && (
        <div className="rounded-b-3xl border-t bg-muted/25 px-6 py-4">
          {lines.length > 0 && (
            <>
              <button type="button" className="flex w-full items-center justify-between gap-2 text-xs text-muted-foreground hover:text-foreground"
                aria-expanded={transcriptOpen} onClick={() => setTranscriptOpen((value) => !value)}>
                {t("Transcript")}<ChevronDown className={cn("size-3.5 transition-transform motion-reduce:transition-none", transcriptOpen && "rotate-180")} />
              </button>
              {transcriptOpen && (
                <div ref={transcriptRef} role="log" aria-label={t("Transcript")} className="mt-4 max-h-40 space-y-3 overflow-y-auto text-xs leading-5">
                  {lines.map((line, index) => <p key={index} className="break-words"><span className="font-medium text-muted-foreground">{line.role === "user" ? t("You") : agentName || t("Agent")}: </span>{line.text}</p>)}
                </div>
              )}
            </>
          )}
          {hasWithheldTools && <p className={cn("flex items-start gap-2 text-[11px] leading-4 text-muted-foreground", lines.length > 0 && "mt-4")}>
            <Info className="mt-0.5 size-3 shrink-0" />{t("Actions that need confirmation are available in chat.")}
          </p>}
        </div>
      )}
    </>
  );
}
