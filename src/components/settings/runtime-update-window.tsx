"use client";

import * as React from "react";
import { Loader2 } from "lucide-react";

import { TimeZoneSelect, timeZoneLabel } from "@/components/settings/time-zone-select";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useT } from "@/lib/i18n";
import { defaultUpdateWindow, updateWindowMinutes, updateWindowSchema, MIN_UPDATE_WINDOW_MINUTES, type UpdateWindow } from "@/lib/runtime/update-window";
import { cn } from "@/lib/utils";

/**
 * Update time, under the Automatic updates switch: the hours an awake agent
 * computer may restart for an automatic update (update-window.ts).
 */
export function RuntimeUpdateWindowRow({ hours, canManage, onSave }: {
  hours: UpdateWindow | null;
  canManage: boolean;
  /** `ok` when the save worked and the dialog may close. */
  onSave: (next: UpdateWindow | null) => Promise<{ ok: true } | { ok: false; error: string }>;
}) {
  const t = useT();
  const id = React.useId();
  const [open, setOpen] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const summary = hours
    ? `${hours.startTime}–${hours.endTime} · ${timeZoneLabel(hours.timeZone)}`
    : t("Any time while idle");

  async function save(next: UpdateWindow | null) {
    setSaving(true);
    setError(null);
    try {
      const result = await onSave(next);
      if (result.ok) setOpen(false);
      else setError(result.error);
    } finally {
      setSaving(false);
    }
  }

  return <>
    <div className="flex items-start justify-between gap-4">
      <div className="min-w-0 space-y-1">
        <p id={`${id}-label`} className="text-sm font-medium">{t("Update time")}</p>
        <p className="break-words text-xs leading-5 text-muted-foreground">{summary}</p>
      </div>
      {canManage && <Button type="button" variant="ghost" size="xs" aria-describedby={`${id}-label`}
        onClick={() => { setError(null); setOpen(true); }}>{t("Change")}</Button>}
    </div>
    <Dialog open={open} onOpenChange={(next) => { if (!saving) setOpen(next); }}>
      <DialogContent showCloseButton={!saving}>
        {open && <UpdateWindowForm hours={hours} saving={saving} error={error}
          onCancel={() => setOpen(false)} onSave={(next) => void save(next)} />}
      </DialogContent>
    </Dialog>
  </>;
}

type Mode = "any" | "hours";

export function UpdateWindowForm({ hours, saving, error, onCancel, onSave }: {
  hours: UpdateWindow | null;
  saving: boolean;
  error: string | null;
  onCancel: () => void;
  onSave: (next: UpdateWindow | null) => void;
}) {
  const t = useT();
  const id = React.useId();
  const [mode, setMode] = React.useState<Mode>(hours ? "hours" : "any");
  const [draft, setDraft] = React.useState<UpdateWindow>(() => hours ?? defaultUpdateWindow("UTC"));
  React.useEffect(() => {
    if (!hours) setDraft(defaultUpdateWindow(Intl.DateTimeFormat().resolvedOptions().timeZone));
  }, [hours]);

  const update = (patch: Partial<UpdateWindow>) => setDraft((prev) => ({ ...prev, ...patch }));
  const next = mode === "hours" ? draft : null;
  const tooShort = mode === "hours" && updateWindowMinutes(draft) < MIN_UPDATE_WINDOW_MINUTES;
  const valid = mode === "any" || updateWindowSchema.safeParse(draft).success;
  const dirty = JSON.stringify(next) !== JSON.stringify(hours);
  const overnight = mode === "hours" && draft.startTime > draft.endTime;

  return <>
    <DialogHeader>
      <DialogTitle>{t("Update time")}</DialogTitle>
      <DialogDescription>{t("Choose when automatic updates may restart this agent computer. An update still waits until nothing is running and takes a few minutes.")}</DialogDescription>
    </DialogHeader>
    <form onSubmit={(event) => {
      event.preventDefault();
      if (!saving && dirty && valid) onSave(next);
    }} className="space-y-4 px-5 pt-2 pb-5">
      <fieldset disabled={saving} className="flex w-fit max-w-full flex-wrap gap-1 rounded-lg border bg-muted/30 p-1">
        <legend className="sr-only">{t("Automatic update hours")}</legend>
        {([["any", "Any time"], ["hours", "Set hours"]] as const).map(([value, label]) =>
          <label key={value} className={cn("relative cursor-pointer rounded-md px-3 py-2 text-sm transition-colors has-focus-visible:ring-2 has-focus-visible:ring-ring", mode === value ? "bg-background font-medium shadow-sm" : "text-muted-foreground hover:bg-muted", saving && "cursor-not-allowed opacity-50")}>
            <input type="radio" className="sr-only" name={`${id}-mode`} value={value} checked={mode === value} onChange={() => setMode(value)} />
            {t(label)}
          </label>,
        )}
      </fieldset>

      {mode === "hours" ? <div className="space-y-4 rounded-lg border bg-muted/15 p-4">
        <div>
          <div className="grid max-w-sm grid-cols-2 gap-3">
            <label className="space-y-1.5 text-xs font-medium">{t("Start time")}
              <Input type="time" required value={draft.startTime} disabled={saving} onChange={(event) => update({ startTime: event.target.value })} />
            </label>
            <label className="space-y-1.5 text-xs font-medium">{t("End time")}
              <Input type="time" required value={draft.endTime} disabled={saving} onChange={(event) => update({ endTime: event.target.value })} />
            </label>
          </div>
          {overnight && !tooShort && <p className="mt-2 text-xs text-muted-foreground">{t("Ends the following day.")}</p>}
          {tooShort && <p role="alert" className="mt-2 text-xs text-destructive">{t("Choose a window of at least one hour.")}</p>}
        </div>
        <div className="max-w-sm space-y-1.5">
          <p id={`${id}-zone`} className="text-xs font-medium">{t("Time zone")}</p>
          <TimeZoneSelect labelledBy={`${id}-zone`} value={draft.timeZone} disabled={saving} onValueChange={(timeZone) => update({ timeZone })} />
        </div>
      </div> : <p className="text-xs leading-5 text-muted-foreground">{t("Updates at the first moment nothing is running, at any hour.")}</p>}

      <p className="text-xs leading-5 text-muted-foreground">{t("A sleeping agent computer takes an update when it next wakes, at any hour. Update now works at any time.")}</p>
      {error && <p role="alert" className="break-words text-xs text-destructive">{t(error)}</p>}
    </form>
    <DialogFooter>
      <Button type="button" variant="outline" disabled={saving} onClick={onCancel}>{t("Cancel")}</Button>
      <Button type="button" disabled={saving || !dirty || !valid} onClick={() => onSave(next)}>
        {saving && <Loader2 className="size-3.5 animate-spin" />}{saving ? t("Saving…") : t("Save changes")}
      </Button>
    </DialogFooter>
  </>;
}
