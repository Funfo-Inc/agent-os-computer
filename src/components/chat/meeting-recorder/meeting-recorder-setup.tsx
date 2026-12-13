"use client";

import { AlertTriangle, AppWindow, ChevronDown, ChevronRight, Loader2, Mic, Monitor, MonitorSpeaker } from "lucide-react";
import * as React from "react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useT } from "@/lib/i18n";
import { MAC_MICROPHONE_BLOCKED, MAC_SYSTEM_AUDIO_BLOCKED, inMacApp } from "@/lib/mac-app";
import { macChromiumBrowser, openInMacChromium } from "@/lib/meeting-recorder/mac-audio";
import type { MicrophoneChoice } from "@/lib/meeting-recorder/microphones";
import { RECORDING_MODES, offeredMode, type RecordingMode } from "@/lib/meeting-recorder/recording";
import type { RecorderStartErrorCode } from "@/lib/meeting-recorder/session";
import { cn } from "@/lib/utils";

import { useMeetingRecorder } from "./meeting-recorder-provider";

const MODE_COPY = {
  room: { title: "In person", icon: Mic, hint: "Record the room through your microphone." },
  tab: { title: "Browser", icon: AppWindow, hint: "Choose the meeting's tab and turn on “Also share tab audio”. Your microphone is recorded too." },
  app: { title: "Desktop app", icon: Monitor, hint: "Choose Entire Screen and turn on “Also share system audio” to record Zoom or Teams and your microphone." },
} satisfies Record<RecordingMode, { title: string; icon: typeof Mic; hint: string }>;

/**
 * In the Mac app the app records what the Mac plays, for a browser and for a
 * desktop app alike: no share picker, nothing to choose. So the two are one
 * choice there (`offeredModes`), and this is what it says.
 */
const MAC_ONLINE = {
  title: "Online meeting",
  icon: MonitorSpeaker,
  hint: "Records your microphone and everything this Mac plays, so a meeting in any browser or in the Zoom or Teams app is recorded.",
} satisfies (typeof MODE_COPY)[RecordingMode];

const MICROPHONE_BLOCKED = "The microphone is blocked. Allow it from the icon in the address bar, then try again.";

export function startErrorMessage(code: RecorderStartErrorCode, mode: RecordingMode): string {
  switch (code) {
    case "busy":
      return "A meeting recording is already in progress.";
    case "unsupported":
      return "This browser can't record audio.";
    case "mic-blocked":
      return inMacApp() ? MAC_MICROPHONE_BLOCKED : MICROPHONE_BLOCKED;
    case "share-cancelled":
      return "Sharing was cancelled. Choose the meeting's tab or Entire Screen and enable audio sharing, then try again.";
    case "share-no-audio":
      return mode === "tab"
        ? "That share has no sound. Try again and keep “Also share tab audio” on."
        : "That share has no sound. Try again: choose Entire Screen and turn on “Also share system audio”. On a Mac this needs Chrome 141 or newer and macOS 14.2 or newer.";
    case "share-failed":
      return "Couldn't start sharing. Try again.";
    case "system-audio-blocked":
      return MAC_SYSTEM_AUDIO_BLOCKED;
    case "system-audio-failed":
      return "Couldn't record this Mac's sound. Try again. If it keeps failing, quit Agent OS and open it again.";
  }
}

/**
 * Which microphone records. Its list is loaded when the menu opens, not before:
 * a browser names its microphones only once the page may use one, which can
 * mean opening the microphone for a moment (`microphones.ts`).
 */
function MicrophonePicker({ disabled }: { disabled: boolean }) {
  const t = useT();
  const recorder = useMeetingRecorder();
  const [list, setList] = React.useState<MicrophoneChoice[] | null>(null);
  const [state, setState] = React.useState<"idle" | "loading" | "blocked" | "none">("idle");
  const chosen = recorder?.microphone ?? null;
  // Until the list is here, the remembered choice is the one entry to show checked.
  const shown = list ?? (chosen ? [chosen] : []);
  const name = chosen?.label ?? t("System default");

  const load = async () => {
    if (!recorder) return;
    setState("loading");
    try {
      const found = await recorder.listMicrophones();
      setList(found);
      setState(found.length === 0 ? "none" : "idle");
    } catch (error) {
      setList(null);
      setState(error instanceof Error && error.name === "NotFoundError" ? "none" : "blocked");
    }
  };

  return (
    <DropdownMenu onOpenChange={(open) => { if (open) void load(); }}>
      <DropdownMenuTrigger
        disabled={disabled}
        aria-label={t("Microphone: {name}", { name })}
        className="mx-auto mt-2 inline-flex h-7 max-w-full items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground outline-none transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 data-popup-open:bg-muted"
      >
        <Mic className="size-3.5 shrink-0" aria-hidden="true" />
        <span className="truncate">{name}</span>
        <ChevronDown className="size-3 shrink-0" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="center" className="w-72" aria-label={t("Microphone")}>
        <DropdownMenuRadioGroup
          value={chosen?.id ?? ""}
          onValueChange={(id) => recorder?.setMicrophone(shown.find((entry) => entry.id === id) ?? null)}
        >
          <DropdownMenuRadioItem value="" closeOnClick className="py-1.5 text-xs">{t("System default")}</DropdownMenuRadioItem>
          {shown.map((entry) => (
            <DropdownMenuRadioItem key={entry.id} value={entry.id} closeOnClick className="py-1.5 text-xs">
              <span className="min-w-0 flex-1 truncate">{entry.label}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        {state === "loading" ? (
          <p role="status" className="flex items-center gap-1.5 px-1.5 py-1.5 text-xs text-muted-foreground">
            <Loader2 className="size-3 animate-spin" aria-hidden="true" />
            {t("Loading microphones…")}
          </p>
        ) : state === "blocked" ? (
          <p role="alert" className="px-1.5 py-1.5 text-xs leading-relaxed text-destructive">{t(inMacApp() ? MAC_MICROPHONE_BLOCKED : MICROPHONE_BLOCKED)}</p>
        ) : state === "none" ? (
          <p role="status" className="px-1.5 py-1.5 text-xs text-muted-foreground">{t("No microphone was found.")}</p>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The same setup on the welcome screen and in an existing chat's dialog. */
export function MeetingRecorderSetup({
  agentSlug,
  workspaceSlug,
  keyMissing,
  onStarted,
  onStartingChange,
}: {
  agentSlug: string;
  workspaceSlug: string;
  keyMissing: boolean;
  onStarted?: () => void;
  onStartingChange?: (starting: boolean) => void;
}) {
  const t = useT();
  const recorder = useMeetingRecorder();
  const groupName = React.useId();
  const hintId = React.useId();
  const [consent, setConsent] = React.useState(false);
  const [starting, setStarting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const availability = recorder?.availability;
  const macAudio = recorder?.macSystemAudio === true;
  // Read after mount: the Mac app's marks are not there when the server draws the page.
  const [chromium, setChromium] = React.useState<string | null>(null);
  React.useEffect(() => setChromium(macChromiumBrowser()), []);
  const modes = recorder?.modes ?? RECORDING_MODES;
  const preferredMode = offeredMode(recorder?.preferredMode ?? "room", modes);
  const mode = availability?.[preferredMode].available === false ? "room" : preferredMode;
  const copy = (option: RecordingMode) => (macAudio && option === "app" ? MAC_ONLINE : MODE_COPY[option]);
  const busyElsewhere = Boolean(recorder?.snapshot);
  const canStart = Boolean(recorder) && consent && !starting && !busyElsewhere && availability?.[mode].available === true;
  const unavailableReasons = [...new Set(modes.flatMap((option) => {
    const state = availability?.[option];
    return state?.available === false && state.reason ? [state.reason] : [];
  }))];

  const begin = async () => {
    if (!recorder || !canStart) return;
    setStarting(true);
    onStartingChange?.(true);
    setError(null);
    const failure = await recorder.start({ mode, agentSlug, workspaceSlug });
    setStarting(false);
    onStartingChange?.(false);
    if (failure) setError(t(startErrorMessage(failure, mode)));
    else {
      setConsent(false);
      onStarted?.();
    }
  };

  return (
    <div className="mx-auto w-full max-w-md text-center @container/meeting-setup">
      <fieldset disabled={starting || busyElsewhere} className={cn("mx-auto inline-grid max-w-full gap-1 rounded-xl bg-muted/60 p-1", modes.length === 2 ? "grid-cols-[auto_auto]" : "grid-cols-[auto_auto_auto]")}>
        <legend className="sr-only">{t("Where the sound comes from")}</legend>
        {modes.map((option) => {
          const { title, icon: Icon } = copy(option);
          const state = availability?.[option];
          const disabled = state?.available === false;
          return (
            <label key={option} title={disabled && state.reason ? t(state.reason) : undefined} className={cn("relative min-w-0", disabled && "cursor-not-allowed opacity-50")}>
              <input
                className="peer sr-only"
                type="radio"
                name={groupName}
                value={option}
                checked={mode === option}
                disabled={disabled}
                onChange={() => {
                  recorder?.setPreferredMode(option);
                  setError(null);
                }}
              />
              <span className="flex h-full cursor-pointer flex-col items-center justify-center gap-1.5 rounded-lg px-2.5 py-2.5 text-xs text-muted-foreground peer-checked:bg-background peer-checked:text-foreground peer-checked:shadow-sm peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring peer-disabled:cursor-not-allowed @min-[380px]/meeting-setup:flex-row @min-[380px]/meeting-setup:px-3">
                <Icon className="size-4 shrink-0" aria-hidden="true" />
                <span>{t(title)}</span>
              </span>
            </label>
          );
        })}
      </fieldset>
      {unavailableReasons.map((reason) => <p key={reason} className="mt-2 text-xs text-muted-foreground">{t(reason)}</p>)}
      <div><MicrophonePicker disabled={starting || busyElsewhere || !recorder} /></div>
      <label className="mx-auto mt-4 flex w-fit max-w-full cursor-pointer items-start gap-2 text-left text-xs leading-5 text-muted-foreground">
        <input type="checkbox" checked={consent} disabled={starting || busyElsewhere} onChange={(event) => setConsent(event.currentTarget.checked)} className="mt-0.5 size-4 shrink-0 accent-primary" />
        <span>{t("Everyone in the meeting knows it's being recorded")}</span>
      </label>
      <Button type="button" className="mx-auto mt-3 h-12 min-w-56 max-w-full gap-3 rounded-xl px-6 text-sm" onClick={() => void begin()} disabled={!canStart} aria-describedby={hintId}>
        {starting ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <span className="size-2.5 rounded-full bg-destructive ring-4 ring-destructive/15" aria-hidden="true" />}
        {starting ? t("Starting…") : t("Start recording")}
      </Button>
      <p id={hintId} className="mx-auto mt-3 max-w-sm text-xs leading-relaxed text-muted-foreground">{t(copy(mode).hint)}</p>
      {macAudio && mode !== "room" ? (
        <details className="group mx-auto mt-2 max-w-sm text-xs leading-relaxed text-muted-foreground">
          <summary className="mx-auto flex w-fit cursor-pointer list-none items-center gap-1 rounded-sm focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
            <ChevronRight className="size-3 transition-transform group-open:rotate-90" aria-hidden="true" />
            {t("Details")}
          </summary>
          <div className="mt-3 space-y-3 rounded-xl bg-muted/60 p-4 text-left">
            <p>{t("The first time, macOS asks whether Agent OS may record this Mac's sound. Choose Allow.")}</p>
            <p>{t("To change the answer later, open Settings → Overview here, or System Settings → Privacy & Security → Screen & System Audio Recording, the list “System Audio Recording Only”.")}</p>
            <p>{t("The meeting's meter moves only while this Mac is playing sound.")}</p>
            <p>{t("Only audio is saved.")}</p>
            {/* Not a step: recording works here. Kept out of the main line so it
                does not read as one (a person asked "do we have to open Chrome?"). */}
            {chromium ? (
              <p>
                {t("Recording works right here, with no other program. Only if you want one browser tab and nothing else in the recording, record in {browser} instead:", { browser: chromium })}{" "}
                <button
                  type="button"
                  className="rounded-sm underline underline-offset-2 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                  onClick={() => openInMacChromium(window.location.href)}
                >
                  {t("Open this page in {browser}", { browser: chromium })}
                </button>
              </p>
            ) : null}
          </div>
        </details>
      ) : mode === "app" ? (
        <details className="group mx-auto mt-2 max-w-sm text-xs leading-relaxed text-muted-foreground">
          <summary className="mx-auto flex w-fit cursor-pointer list-none items-center gap-1 rounded-sm focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
            <ChevronRight className="size-3 transition-transform group-open:rotate-90" aria-hidden="true" />
            {t("First-time setup")}
          </summary>
          <div className="mt-3 space-y-3 rounded-xl bg-muted/60 p-4 text-left">
            <p><strong className="font-medium text-foreground">Windows</strong><br />{t("Use Chrome or Edge. Choose Entire Screen, enable “Also share system audio”, and allow your microphone.")}</p>
            <p><strong className="font-medium text-foreground">Mac</strong><br />{t("In Chrome, choose Entire Screen and enable system audio. Under System Settings → Privacy & Security → Screen & System Audio Recording, allow Chrome. You may need to reopen Chrome, so set this up before the meeting.")}</p>
            <p>{t("Only audio is saved.")}</p>
          </div>
        </details>
      ) : null}
      {keyMissing ? (
        <p className="mt-4 flex gap-2 rounded-xl border border-dashed p-3 text-left text-xs leading-relaxed text-muted-foreground">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber-500" aria-hidden="true" />
          {t("Transcription needs an ElevenLabs API key, which the agent computer's owner adds under Settings → Keychain. You can record now and send it later.")}
        </p>
      ) : null}
      {busyElsewhere ? <p role="status" className="mt-3 text-xs text-muted-foreground">{t("A recording is already running.")}</p> : null}
      {error ? <p role="alert" className="mt-3 text-xs text-destructive">{error}</p> : null}
    </div>
  );
}
