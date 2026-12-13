"use client";

import * as React from "react";
import { ChevronRight, Loader2, Moon, Radio } from "lucide-react";

import { RuntimeSleepImpact } from "@/components/settings/runtime-sleep-impact";
import { TimeZoneSelect } from "@/components/settings/time-zone-select";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { affectedAgentCount, type SleepChannelImpact } from "@/lib/runtime/always-on-channels";
import { defaultSleepSchedule, sleepScheduleSchema, type SleepSchedule, type SleepSettings } from "@/lib/runtime/sleep-schedule";
import { cn } from "@/lib/utils";

type SleepResponse = SleepSettings & { scheduleSupported: boolean; idleMinutes: number; channelImpact: SleepChannelImpact };

export function RuntimeSleepCard({ canManage, refreshToken = 0 }: { canManage: boolean; refreshToken?: number }) {
  const apiFetch = useWorkspaceApi();
  const workspaceSlug = useWorkspaceSlug();
  // Remount on tenant changes so a late response can never populate another
  // agent computer's form or carry an unsaved schedule across computers.
  return <RuntimeSleepLoader key={workspaceSlug} apiFetch={apiFetch} canManage={canManage} refreshToken={refreshToken} />;
}

function RuntimeSleepLoader({ apiFetch, canManage, refreshToken }: {
  apiFetch: ReturnType<typeof useWorkspaceApi>;
  canManage: boolean;
  refreshToken: number;
}) {
  const t = useT();
  const [settings, setSettings] = React.useState<SleepResponse | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [checking, setChecking] = React.useState(false);
  const [retry, setRetry] = React.useState(0);
  const [open, setOpen] = React.useState(false);
  React.useEffect(() => {
    const controller = new AbortController();
    setError(null);
    void (async () => {
      try {
        const res = await apiFetch("/api/runtime/auto-sleep", { cache: "no-store", signal: controller.signal });
        const body = await res.json();
        if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
        if (!controller.signal.aborted) setSettings(body);
      } catch (err) {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : String(err));
      }
    })();
    return () => controller.abort();
  }, [apiFetch, retry, refreshToken]);

  async function checkChannelImpact(): Promise<SleepChannelImpact> {
    setChecking(true);
    try {
      const res = await apiFetch("/api/runtime/auto-sleep", { cache: "no-store" });
      const body = await res.json();
      if (!res.ok || !body.channelImpact) throw new Error("Could not check affected channels. Try again before saving.");
      return body.channelImpact;
    } finally {
      setChecking(false);
    }
  }

  // True when the save worked and the dialog is closing.
  async function save(next: SleepSettings, channelImpact: SleepChannelImpact): Promise<boolean> {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch("/api/runtime/auto-sleep", {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(next),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
      setSettings((previous) => previous && ({ ...previous, ...body, channelImpact }));
      if (body.wakeError) {
        setError(t("Setting saved, but waking the agent computer failed: {error}", { error: body.wakeError }));
        return false;
      }
      setNotice(t("Sleep settings saved."));
      setOpen(false);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      setSaving(false);
    }
  }

  // New settings reset the form, but only while the dialog is open: a save closes
  // it, and a reset during the fade-out would snap the confirmation back to the
  // much taller form. Closing unmounts the form, so the next open starts fresh.
  const settingsKey = JSON.stringify(settings);
  const [formKey, setFormKey] = React.useState(settingsKey);
  if (open && formKey !== settingsKey) setFormKey(settingsKey);

  const mode = settings ? modeOf(settings) : null;
  const agentCount = settings ? affectedAgentCount(settings.channelImpact) : 0;
  const summary = settings?.schedule && mode === "schedule"
    ? `${settings.schedule.allDay ? t("All day on selected days") : `${settings.schedule.startTime}–${settings.schedule.endTime}`} · ${settings.schedule.timeZone}`
    : mode === "always" ? t("Does not sleep automatically.")
    : settings && settings.idleMinutes > 0 ? t("Sleeps after {minutes} idle minutes.", { minutes: settings.idleMinutes })
    : settings ? t("Automatic idle sleep is currently disabled by the service operator.") : null;
  const errorMessage = error && <div role="alert" className="mt-3 text-xs text-destructive">
    {t(error)}
    {!settings && <Button variant="outline" size="xs" className="ml-2" onClick={() => setRetry(n => n + 1)}>{t("Retry")}</Button>}
  </div>;

  return <>
    <section className="min-w-0 rounded-xl border bg-card p-5">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-medium"><Moon className="size-4 text-muted-foreground" />{t("Power")}</h2>
        <Button variant="ghost" size="xs" disabled={!settings} onClick={() => { setOpen(true); setNotice(null); }}>{t("Settings")}</Button>
      </div>
      {settings ? <p className="text-xl font-medium tracking-tight">{t(mode === "always" ? "Always on" : mode === "schedule" ? "Working hours" : "Auto-sleep")}</p>
        : error ? <p className="text-xl font-medium">{t("Unknown")}</p> : <Skeleton className="h-7 w-32" />}
      {summary && <p className="mt-1.5 break-words text-xs text-muted-foreground">{summary}</p>}
      {agentCount > 0 && <button type="button" onClick={() => { setOpen(true); setNotice(null); }}
        className={cn("mt-4 flex w-full items-start gap-2 border-t pt-3 text-left text-xs focus-visible:rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", mode === "always" ? "text-muted-foreground" : "text-amber-700 dark:text-amber-400")}>
        <Radio className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
        <span className="min-w-0 flex-1 leading-5">{t(agentCount === 1 ? "1 agent needs Always on" : "{count} agents need Always on", { count: agentCount })}</span>
        <ChevronRight className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
      </button>}
      {!open && errorMessage}
      {notice && <p role="status" className="mt-3 text-xs text-emerald-700 dark:text-emerald-300">{notice}</p>}
    </section>
    <Dialog open={open} onOpenChange={(next) => { if (!saving && !checking) setOpen(next); }}>
      <DialogContent showCloseButton={!saving && !checking}>
        {settings && <RuntimeSleepForm key={formKey} settings={settings} canManage={canManage}
          saving={saving} onSave={save} onCheckChannelImpact={checkChannelImpact} error={errorMessage} />}
      </DialogContent>
    </Dialog>
  </>;
}

type Mode = "idle" | "schedule" | "always";
const modeOf = (settings: SleepSettings): Mode => !settings.autoSleepEnabled ? "always" : settings.schedule ? "schedule" : "idle";
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;
const SHORT_DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

// Draws the body of the Power dialog. Confirming a change replaces the form in
// that same dialog, never a second dialog on top of it, and Back returns to the
// form with the draft intact.
export function RuntimeSleepForm({ settings, canManage, saving, onSave, onCheckChannelImpact, error }: {
  settings: SleepResponse;
  canManage: boolean;
  saving: boolean;
  onSave: (next: SleepSettings, channelImpact: SleepChannelImpact) => Promise<boolean>;
  onCheckChannelImpact: () => Promise<SleepChannelImpact>;
  error?: React.ReactNode;
}) {
  const t = useT();
  const id = React.useId();
  const [mode, setMode] = React.useState<Mode>(modeOf(settings));
  const [schedule, setSchedule] = React.useState<SleepSchedule>(() => settings.schedule ?? defaultSleepSchedule("UTC"));
  const [confirming, setConfirming] = React.useState(false);
  const [channelImpact, setChannelImpact] = React.useState(settings.channelImpact);
  const [checking, setChecking] = React.useState(false);
  const [checkError, setCheckError] = React.useState(false);
  React.useEffect(() => {
    if (!settings.schedule) setSchedule(defaultSleepSchedule(Intl.DateTimeFormat().resolvedOptions().timeZone));
  }, [settings.schedule]);

  const next: SleepSettings = { autoSleepEnabled: mode !== "always", schedule: mode === "schedule" ? schedule : null };
  const dirty = mode !== modeOf(settings) || (mode === "schedule" && JSON.stringify(schedule) !== JSON.stringify(settings.schedule));
  const valid = mode !== "schedule" || sleepScheduleSchema.safeParse(schedule).success;
  const disabled = !canManage || saving || checking;
  const update = (patch: Partial<SleepSchedule>) => setSchedule((prev) => ({ ...prev, ...patch }));
  const overnight = !schedule.allDay && schedule.startTime > schedule.endTime;

  async function submit() {
    if (disabled || !dirty || !valid) return;
    setCheckError(false);
    if (mode === "always") {
      setConfirming(true);
      return;
    }
    // Another member may have connected a channel while this form was open.
    // Re-read before deciding whether to confirm, without resetting the draft.
    setChecking(true);
    try {
      const latest = await onCheckChannelImpact();
      setChannelImpact(latest);
      if (affectedAgentCount(latest) > 0) setConfirming(true);
      else await onSave(next, latest);
    } catch {
      setCheckError(true);
    } finally {
      setChecking(false);
    }
  }

  if (confirming) return <>
    <DialogHeader>
      <DialogTitle className="pr-8">{t(mode === "always" ? "Keep this agent computer always-on?" : "Allow sleep with these channels?")}</DialogTitle>
      <DialogDescription>{t(mode === "always"
        ? "The agent computer will run continuously and never scale to zero, so it is billed at a higher rate. It wakes immediately now. You can switch back to auto-sleep any time."
        : "This changes when people can reach your agents. Keep Always on if they need to be available around the clock.")}</DialogDescription>
    </DialogHeader>
    {mode !== "always" && <div className="px-5 pt-2 pb-4"><RuntimeSleepImpact impact={channelImpact} mode={mode} /></div>}
    <DialogFooter>
      <Button type="button" variant="outline" disabled={saving} onClick={() => setConfirming(false)}>{t("Back")}</Button>
      <Button type="button" disabled={saving} onClick={() => void onSave(next, channelImpact).then((closing) => { if (!closing) setConfirming(false); })}>
        {saving ? t("Saving…") : t(mode === "always" ? "Keep always-on" : mode === "schedule" ? "Use working hours" : "Enable auto-sleep")}
      </Button>
    </DialogFooter>
  </>;

  return <>
    <DialogHeader>
      <DialogTitle>{t("Power")}</DialogTitle>
      <DialogDescription>{t("Choose when your agent computer stays awake. Compute is billed while it is awake; local storage is billed continuously.")}</DialogDescription>
    </DialogHeader>
    <form onSubmit={(event) => {
      event.preventDefault();
      void submit();
    }} className="space-y-4 px-5 pt-2 pb-5">
      <fieldset disabled={disabled} className="flex w-fit max-w-full flex-wrap gap-1 rounded-lg border bg-muted/30 p-1">
        <legend className="sr-only">{t("Agent computer sleep behavior")}</legend>
        {([ ["idle", "Auto-sleep"], ["schedule", "Working hours"], ["always", "Always on"] ] as const).map(([value, label]) =>
          <label key={value} className={cn("relative cursor-pointer rounded-md px-3 py-2 text-sm transition-colors has-focus-visible:ring-2 has-focus-visible:ring-ring", mode === value ? "bg-background font-medium shadow-sm" : "text-muted-foreground hover:bg-muted", (disabled || (value === "schedule" && !settings.scheduleSupported)) && "cursor-not-allowed opacity-50")}>
            <input type="radio" className="sr-only" name={`${id}-mode`} value={value} checked={mode === value}
              disabled={value === "schedule" && !settings.scheduleSupported} onChange={() => setMode(value)} />
            {t(label)}
          </label>,
        )}
      </fieldset>

      <RuntimeSleepImpact impact={channelImpact} mode={mode} />

      {mode === "schedule" ? <div className="space-y-4 rounded-lg border bg-muted/15 p-4">
        <p className="text-xs leading-5 text-muted-foreground">{t("Wakes automatically and stays awake during these hours. Outside them, normal idle sleep applies. Active runs always finish first.")}</p>
        <fieldset disabled={disabled}>
          <legend className="mb-2 text-xs font-medium">{t("Working days")}</legend>
          <div className="flex flex-wrap gap-1.5">
            {DAYS.map((day, index) => <button key={day} type="button" aria-label={t(day)} aria-pressed={schedule.days.includes(index + 1)}
              onClick={() => update({ days: schedule.days.includes(index + 1) ? schedule.days.filter((d) => d !== index + 1) : [...schedule.days, index + 1].sort((a, b) => a - b) })}
              className={cn("min-w-10 rounded-md border px-2.5 py-2 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50", schedule.days.includes(index + 1) ? "border-primary bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:bg-muted")}>
              {t(SHORT_DAYS[index])}
            </button>)}
          </div>
          {schedule.days.length === 0 && <p role="alert" className="mt-2 text-xs text-destructive">{t("Choose at least one working day.")}</p>}
        </fieldset>
        <label className="flex w-fit items-center gap-2 text-xs font-medium">
          <input type="checkbox" checked={schedule.allDay} disabled={disabled} onChange={(event) => update({
            allDay: event.target.checked,
            startTime: schedule.startTime || "09:00",
            endTime: schedule.endTime || "18:00",
          })} className="size-4 accent-primary" />
          {t("All day on selected days")}
        </label>
        {!schedule.allDay && <div>
          <div className="grid max-w-sm grid-cols-2 gap-3">
            <label className="space-y-1.5 text-xs font-medium">{t("Start time")}
              <Input type="time" required value={schedule.startTime} disabled={disabled} onChange={(event) => update({ startTime: event.target.value })} />
            </label>
            <label className="space-y-1.5 text-xs font-medium">{t("End time")}
              <Input type="time" required value={schedule.endTime} disabled={disabled} onChange={(event) => update({ endTime: event.target.value })} />
            </label>
          </div>
          {overnight && <p className="mt-2 text-xs text-muted-foreground">{t("Ends the following day.")}</p>}
          {schedule.startTime === schedule.endTime && <p role="alert" className="mt-2 text-xs text-destructive">{t("Choose different start and end times, or select all day.")}</p>}
        </div>}
        <div className="max-w-sm space-y-1.5">
          <p id={`${id}-zone`} className="text-xs font-medium">{t("Time zone")}</p>
          <TimeZoneSelect labelledBy={`${id}-zone`} value={schedule.timeZone} disabled={disabled} onValueChange={(timeZone) => update({ timeZone })} />
        </div>
        <p className="text-xs leading-5 text-muted-foreground">{t("Schedule changes are checked every 5 minutes. Waking can take another minute.")}</p>
      </div> : <p className="text-xs leading-5 text-muted-foreground">
        {mode === "always" ? t("Always-on: the agent computer runs continuously and never scales to zero — billed at a higher rate.")
          : settings.idleMinutes > 0 ? t("Sleeps after {minutes} minutes of inactivity. Opening the web app or a scheduled task can wake it.", { minutes: settings.idleMinutes })
          : t("Automatic idle sleep is currently disabled by the service operator.")}
      </p>}
      {mode === "schedule" && <p className="text-xs leading-5 text-muted-foreground">{t("Outside working hours, requests and scheduled tasks can still wake the agent computer. It sleeps again after {minutes} idle minutes.", { minutes: settings.idleMinutes })}</p>}
      {!canManage && <p className="text-xs text-muted-foreground">{t("Only an owner or admin can change agent computer sleep.")}</p>}
      {checkError && <p role="alert" className="text-xs text-destructive">{t("Could not check affected channels. Try again before saving.")}</p>}
      {canManage && <div className="flex items-center gap-2">
        <Button type="submit" size="sm" disabled={disabled || !dirty || !valid}>
          {(saving || checking) && <Loader2 className="size-3.5 animate-spin" />}{checking ? t("Checking channels…") : saving ? t("Saving…") : t("Save changes")}
        </Button>
        {dirty && <Button type="button" size="sm" variant="ghost" disabled={disabled} onClick={() => {
          setMode(modeOf(settings)); setSchedule(settings.schedule ?? defaultSleepSchedule(Intl.DateTimeFormat().resolvedOptions().timeZone));
          setCheckError(false);
        }}>{t("Cancel")}</Button>}
      </div>}
      {error}
    </form>
  </>;
}
