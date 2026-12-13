"use client";

import * as React from "react";
import { Bell } from "lucide-react";
import { buildModuleUrl, updateShellUrl } from "@/components/shell/navigation";
import type { RuntimeAgentRow } from "@/components/shell/types";
import { useT } from "@/lib/i18n";
import { tellMacWindow } from "@/lib/mac-app";
import {
  MAC_MEETING_PROMPT, changeMeetingPreferences, macMeetingPromptsAvailable, meetingPreferences,
  meetingPreferencesSnapshot, meetingPromptAgent, subscribeMeetingPreferences,
} from "@/lib/meeting-recorder/mac-prompts";
import { useMeetingRecorder } from "./meeting-recorder-provider";
import { startErrorMessage } from "./meeting-recorder-setup";

function useMeetingPreferences() {
  const raw = React.useSyncExternalStore(subscribeMeetingPreferences, meetingPreferencesSnapshot, () => null);
  return React.useMemo(() => meetingPreferences(raw), [raw]);
}

export function MeetingPromptSetting() {
  const t = useT();
  const prefs = useMeetingPreferences();
  const id = React.useId();
  return (
    <div className="border-t bg-muted/30 px-4 py-3 sm:px-5">
      <label className="flex cursor-pointer items-center gap-3">
        <Bell className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <span id={`${id}-label`} className="block text-sm font-medium">{t("Recording reminders")}</span>
          <span id={`${id}-description`} className="mt-0.5 block text-xs leading-5 text-muted-foreground">
            {t("Offer to record when another app uses the microphone for 10 seconds.")}
          </span>
        </span>
        <input type="checkbox" role="switch" aria-labelledby={`${id}-label`} aria-describedby={`${id}-description`}
          className="peer sr-only" checked={prefs.enabled}
          onChange={(event) => changeMeetingPreferences({ enabled: event.target.checked })} />
        <span aria-hidden="true" className={`flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2 ${prefs.enabled ? "agent-os-switch-checked" : "bg-muted-foreground/30"}`}>
          <span className={`size-4 rounded-full bg-white shadow-sm motion-safe:transition-transform ${prefs.enabled ? "translate-x-4" : ""}`} />
        </span>
      </label>
      {prefs.ignored.length > 0 && <button className="mt-1.5 ml-7 rounded-sm text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground" type="button"
        onClick={() => changeMeetingPreferences({ ignored: [] })}>
        {t("Allow prompts again for {apps}", { apps: prefs.ignored.join(", ") })}
      </button>}
    </div>
  );
}

/** The signed-in shell owns the destination and the recording. The native panel
 * watches microphone activity and returns the action the person clicked. */
export function MacMeetingPrompts({ workspaceSlug, agents, mounted }: {
  workspaceSlug: string; agents: RuntimeAgentRow[]; mounted: string[];
}) {
  const t = useT();
  const recorder = useMeetingRecorder();
  const prefs = useMeetingPreferences();
  const enabled = prefs.enabled && recorder?.availability?.app.available && macMeetingPromptsAvailable();
  const agent = enabled ? meetingPromptAgent(agents, mounted) : undefined;
  const snapshot = recorder?.snapshot;
  const tracked = snapshot?.promptApp && snapshot.workspaceSlug === workspaceSlug ? snapshot : null;
  const slug = tracked?.agentSlug ?? agent?.slug;
  const destination = agents.find((row) => row.slug === slug);
  const name = destination?.name || slug;
  const emma = destination?.template_id === "meeting-minutes";
  const target = workspaceSlug && slug ? JSON.stringify([workspaceSlug, slug]) : null;
  const busy = Boolean(snapshot);

  React.useEffect(() => {
    if (!macMeetingPromptsAvailable()) return;
    const config = (enabled || tracked?.id) && target ? {
      target, busy, ignored: prefs.ignored,
      controls: {
        name, emma, detected: t("Meeting detected"), open: t("Open {agent}", { agent: name }),
        expand: t("Show recording controls"), collapse: t("Collapse recording controls"),
        start: t("Start recording"), stop: t("Stop"), pause: t("Pause"), resume: t("Resume"),
        paused: t("Paused"), options: t("More options"), close: t("Close"),
        clockOrigin: tracked?.clockOrigin ?? null, pausedAt: tracked?.pausedAt ?? null,
      },
      recordingID: tracked?.phase === "recording" ? tracked.id : null, source: tracked?.promptApp ?? null,
      startTitle: t("{app} is using the microphone"),
      consent: t("Record your mic and Mac audio. Start once everyone knows."),
      starting: t("Starting recording…"),
      recordingTitle: t("Recording with {agent}", { agent: name }),
      record: t("Record with {agent}", { agent: name }), mute: t("Don’t ask for this app again"),
      dismiss: t("Not now"), stopTitle: t("{app} has stopped using the microphone"),
      stop: t("Stop and attach to {agent}", { agent: name }),
    } : {};
    tellMacWindow({ meetingPrompt: config });
  }, [enabled, target, busy, prefs.ignored, tracked?.id, tracked?.phase, tracked?.promptApp, tracked?.clockOrigin, tracked?.pausedAt, name, emma, t]);

  // The floating tile reads the meter on demand, including when WebKit hides this page.
  const levels = recorder?.levels;
  const meteredID = tracked?.phase === "recording" && tracked.pausedAt === null ? tracked.id : null;
  React.useEffect(() => {
    if (!meteredID || !levels || !macMeetingPromptsAvailable()) return;
    const page = window as Window & { agentOSMeetingLevel?: (id: string) => number };
    page.agentOSMeetingLevel = (id) => {
      if (id !== meteredID) return 0;
      const { you, meeting } = levels();
      return Math.max(you, meeting ?? 0);
    };
    return () => { delete page.agentOSMeetingLevel; };
  }, [meteredID, levels]);

  const act = React.useEffectEvent(async (event: Event) => {
    const detail = (event as CustomEvent<Record<string, string>>).detail;
    if (!detail) return;
    const notice = (message: string) => tellMacWindow({ meetingPrompt: { notice: message, dismiss: t("Close") } });
    if (detail.action === "start") {
      try {
        if (!enabled || !recorder || detail.target !== target || !agent || busy || !detail.app || prefs.ignored.includes(detail.app)) return;
        const error = await recorder.start({ mode: "app", agentSlug: agent.slug, workspaceSlug, promptApp: detail.app });
        if (error) notice(t(startErrorMessage(error, "app")));
      } finally {
        tellMacWindow({ meetingPrompt: { startFinished: true } });
      }
      return;
    }
    if (!recorder || !slug || !target || (detail.target !== undefined && detail.target !== target)) return;
    const openChat = () => updateShellUrl(`${buildModuleUrl(workspaceSlug, "chat", "Direct messages")}?agent=${encodeURIComponent(slug)}`);
    if (detail.action === "open" && detail.target === target) {
      openChat();
      return;
    }
    if (enabled && detail.action === "mute" && detail.app) {
      changeMeetingPreferences({ ignored: [...new Set([...prefs.ignored, detail.app])] });
    }
    if (!tracked || detail.id !== tracked.id || tracked.phase !== "recording") return;
    if (detail.action === "pause" || detail.action === "resume") recorder.setPaused(tracked.id, detail.action === "pause");
    if (detail.action === "stop") {
      openChat();
      try { await recorder.stopForAttachment(tracked.id); }
      catch { notice(t("The recording couldn't be read back from this browser.")); }
    }
  });

  React.useEffect(() => {
    if (!macMeetingPromptsAvailable()) return;
    const handle = (event: Event) => { void act(event); };
    window.addEventListener(MAC_MEETING_PROMPT, handle);
    return () => {
      window.removeEventListener(MAC_MEETING_PROMPT, handle);
      tellMacWindow({ meetingPrompt: {} });
    };
  }, []);
  return null;
}
