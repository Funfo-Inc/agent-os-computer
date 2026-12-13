"use client";

import { Mic, Phone } from "lucide-react";
import * as React from "react";

import { useRuntimeSecretStatus } from "@/components/settings/use-runtime-secret-status";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { VoiceClient, type VoiceStatus } from "@/lib/voice/voice-client";

import { VoiceCallPanel, type VoiceTranscriptLine } from "./voice-call-panel";

/**
 * Talk to an agent with your voice, in the browser — as a dialog, so any
 * surface with an agent id can offer a call without hosting the transcript
 * inline (the channels card, the chat header, an agent list row…).
 *
 * The same realtime session a phone call uses — only the codec differs — so
 * anything the agent can do on a call it can do here, and anything the voice
 * tool policy withholds is withheld here too. That is surfaced rather than left
 * to be discovered mid-sentence.
 *
 * Opening the dialog starts the call (opening IS the "talk" gesture); closing
 * it ends the call and discards the transcript. The saved transcript lives
 * server-side as a chat thread, same as a phone call, so nothing is lost.
 */
export function VoiceCallDialog({
  agentId,
  agentName,
  open,
  onOpenChange,
}: {
  agentId: string;
  /** Shown in the title; the dialog falls back to a generic one without it. */
  agentName?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  // A stray click outside mid-conversation must not hang up the call — while
  // live, only an explicit gesture (End call, the X, Esc) closes the dialog.
  const [live, setLive] = React.useState(false);
  return (
    <Dialog open={open} onOpenChange={onOpenChange} disablePointerDismissal={live}>
      <DialogContent className="w-[calc(100%-1.5rem)] max-w-[440px] rounded-3xl max-md:max-w-[440px]">
        {/* Mounted only while open: mounting starts the call, unmounting tears
            down the mic, both AudioContexts and the billed realtime session. */}
        {open ? <VoiceCallSession agentId={agentId} agentName={agentName} onLiveChange={setLive} /> : null}
      </DialogContent>
    </Dialog>
  );
}

/**
 * The common trigger: a "Talk to this agent" button that owns its dialog.
 * Drop it anywhere an agent id (and ideally a name) is at hand.
 */
export function VoiceCallButton({
  agentId,
  agentName,
  size = "sm",
  variant = "default",
  className,
  compact = false,
  hideWithoutKey = false,
}: {
  agentId: string;
  agentName?: string;
  size?: React.ComponentProps<typeof Button>["size"];
  variant?: React.ComponentProps<typeof Button>["variant"];
  className?: string;
  compact?: boolean;
  /** Profile headers only offer calls once an OpenAI key is confirmed. */
  hideWithoutKey?: boolean;
}) {
  const t = useT();
  const [open, setOpen] = React.useState(false);
  // The realtime session runs on the workspace's OPENAI_API_KEY runtime
  // secret. When the key is POSITIVELY known to be missing, starting a call
  // is pointless — it would die a second in — so the button says why instead.
  // Unknown status (loading, asleep runtime, embed viewer) fails open: the
  // token route re-checks server-side and returns a clear error.
  const { keys, ready } = useRuntimeSecretStatus();
  const missingKey = ready && keys != null && !keys.has("OPENAI_API_KEY");
  // A background key-status refresh must not unmount a call already in progress.
  if (hideWithoutKey && !open && (!ready || !keys?.has("OPENAI_API_KEY"))) return null;
  return (
    <>
      <Button
        size={size}
        variant={variant}
        className={className}
        disabled={missingKey}
        title={missingKey ? t("Add an OpenAI API key to the agent computer keychain first.") : undefined}
        onClick={() => setOpen(true)}
      >
        {compact ? <Phone className="size-3.5" /> : <Mic className="mr-1 size-3.5" />}
        {t(compact ? "Call" : "Talk to this agent")}
      </Button>
      <VoiceCallDialog
        agentId={agentId}
        agentName={agentName}
        open={open}
        onOpenChange={setOpen}
      />
    </>
  );
}

/** An attempt owns its token request and audio client, including cancellation. */
type CallSession = { client: VoiceClient | null; controller: AbortController };

function VoiceCallSession({ agentId, agentName, onLiveChange }: {
  agentId: string;
  agentName?: string;
  onLiveChange: (live: boolean) => void;
}) {
  const apiFetch = useWorkspaceApi();
  const [status, setStatus] = React.useState<VoiceStatus>("connecting");
  const [lines, setLines] = React.useState<VoiceTranscriptLine[]>([]);
  const [withheld, setWithheld] = React.useState<string[]>([]);
  const [error, setError] = React.useState<string | null>(null);
  const [muted, setMuted] = React.useState(false);
  const [audioLevel, setAudioLevel] = React.useState(0);
  const [elapsedSeconds, setElapsedSeconds] = React.useState(0);
  const connectedAtRef = React.useRef<number | null>(null);
  const activeRef = React.useRef<CallSession | null>(null);

  const start = React.useCallback(async () => {
    setError(null);
    setLines([]);
    setWithheld([]);
    setMuted(false);
    setAudioLevel(0);
    setElapsedSeconds(0);
    connectedAtRef.current = null;
    setStatus("connecting");
    const session: CallSession = { client: null, controller: new AbortController() };
    activeRef.current = session;
    const current = () => activeRef.current === session;
    try {
      const res = await apiFetch(`/api/agents/${encodeURIComponent(agentId)}/voice/token`, {
        method: "POST",
        signal: session.controller.signal,
      });
      const body = (await res.json().catch(() => null)) as
        | { wsUrl?: string; token?: string; agentSlug?: string; error?: string }
        | null;
      if (!res.ok || !body?.wsUrl || !body.token || !body.agentSlug) {
        throw new Error(body?.error ?? `could not start voice (${res.status})`);
      }
      if (!current()) return;
      const client = new VoiceClient({
        onStatus: (next) => {
          if (!current()) return;
          if (next === "listening") connectedAtRef.current = Date.now();
          setStatus(next);
        },
        onReady: (tools) => { if (current()) setWithheld(tools); },
        onError: (message) => { if (current()) setError(message); },
        onAudioLevel: (level) => { if (current()) setAudioLevel(level); },
        onTranscript: (role, text) => {
          if (current()) setLines((lines) => [...lines, { role, text }]);
        },
      });
      session.client = client;
      await client.start({ wsUrl: body.wsUrl, token: body.token, agentSlug: body.agentSlug });
      if (!current()) void client.stop();
    } catch (err) {
      if (!current()) return;
      setError(err instanceof Error ? err.message : String(err));
      setStatus("idle");
    }
  }, [agentId, apiFetch]);

  const stop = React.useCallback(() => {
    const session = activeRef.current;
    activeRef.current = null;
    session?.controller.abort();
    void session?.client?.stop();
  }, []);

  React.useEffect(() => {
    void start();
    return stop;
  }, [start, stop]);

  React.useEffect(() => {
    onLiveChange(status === "listening" || status === "connecting");
    return () => onLiveChange(false);
  }, [status, onLiveChange]);

  React.useEffect(() => {
    if (status !== "listening") return;
    const timer = window.setInterval(() => {
      if (connectedAtRef.current != null) {
        setElapsedSeconds(Math.floor((Date.now() - connectedAtRef.current) / 1000));
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [status]);

  return <VoiceCallPanel
    agentId={agentId} agentName={agentName} status={status} muted={muted}
    audioLevel={audioLevel} elapsedSeconds={elapsedSeconds} lines={lines}
    hasWithheldTools={withheld.length > 0} error={error}
    onToggleMute={() => {
      const next = !muted;
      activeRef.current?.client?.setMuted(next);
      setMuted(next);
    }}
    onEnd={() => { stop(); setStatus("closed"); setAudioLevel(0); }}
    onRetry={() => { stop(); void start(); }}
  />;
}
