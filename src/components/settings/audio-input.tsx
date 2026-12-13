"use client";

import * as React from "react";
import { AlertTriangle, ArrowRight, ArrowUpCircle, ChevronDown, KeyRound, Loader2, Mic } from "lucide-react";
import { useAudioInputSettings } from "@/components/chat/use-audio-input-settings";
import { OPENAI_API_KEY } from "@/components/onboarding/local/provider-step";
import { requestKeychainKey } from "@/components/settings/keychain-providers";
import { updateShellUrl } from "@/components/shell/navigation";
import { useWorkspacePath } from "@/lib/api/workspace-fetch";
import { isLocalEdition } from "@/lib/local-edition";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export function AudioInputSettings({ refreshToken = 0 }: { refreshToken?: number }) {
  const t = useT();
  const workspacePath = useWorkspacePath();
  const settings = useAudioInputSettings();
  const id = React.useId();
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const { refetch } = settings;
  React.useEffect(() => { void refetch(); }, [refreshToken, refetch]);
  const data = settings.data;
  const enabled = data?.enabled ?? false;
  const disabled = saving || settings.isFetching || settings.isError || !data?.supported ||
    !data.canManage || (!data.hasKey && !enabled);
  const needsKey = !settings.isError && data?.supported && data.canManage && !data.hasKey;
  const warning = settings.isError ? t("Unavailable")
    : !data ? null
      : !data.supported ? t("Update required")
        : !data.canManage ? t("Owner or admin required") : null;

  async function toggle() {
    if (disabled) return;
    setSaving(true);
    setError(null);
    try { await settings.save(!enabled); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not save audio input settings."); }
    finally { setSaving(false); }
  }

  return (
    <section className="space-y-2 rounded-xl border bg-card px-5 py-4" aria-labelledby={`${id}-title`}>
      <div className="flex items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-2">
          <Mic className="size-4 shrink-0 text-muted-foreground" />
          <h2 id={`${id}-title`} className="text-balance text-sm font-medium">{t(isLocalEdition() ? "Enable audio input" : "Enable audio input for members")}</h2>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {saving || settings.isFetching ? <Loader2 className="size-3.5 animate-spin text-muted-foreground" aria-label={t(saving ? "Saving…" : "Loading…")} /> : null}
          <button type="button" role="switch" aria-checked={enabled}
            aria-labelledby={`${id}-title`} aria-describedby={`${id}-description ${id}-requirements${warning || needsKey ? ` ${id}-warning` : ""}`}
            disabled={disabled} onClick={() => void toggle()}
            className={cn("flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:opacity-50", enabled ? "agent-os-switch-checked" : "bg-muted-foreground/30")}>
            <span className={cn("size-4 rounded-full shadow-sm transition-transform", enabled ? "translate-x-4 bg-white" : "bg-background")} />
          </button>
        </div>
      </div>
      {needsKey && (
        <button id={`${id}-warning`} type="button" onClick={() => {
          requestKeychainKey(OPENAI_API_KEY);
          updateShellUrl(workspacePath("/settings/providers"));
        }} className="ml-6 inline-flex items-center gap-1.5 rounded-sm text-xs font-medium text-amber-800 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring dark:text-amber-300">
          <KeyRound className="size-3.5" aria-hidden="true" />
          {t("Add an OpenAI API key")}
          <ArrowRight className="size-3" aria-hidden="true" />
        </button>
      )}
      <details className="group/audio-input pl-6">
        <summary className="flex w-fit cursor-pointer list-none flex-wrap items-center gap-x-4 gap-y-1 rounded-sm text-xs leading-5 text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
          <span className="inline-flex shrink-0 items-center gap-1">
            {t("Details")}
            <ChevronDown className="size-3 transition-transform group-open/audio-input:rotate-180" aria-hidden="true" />
          </span>
          {warning ? <span id={`${id}-warning`} className="inline-flex items-center gap-1 text-amber-800 dark:text-amber-300">
            <AlertTriangle className="size-3 shrink-0" aria-hidden="true" />
            {warning}
          </span> : null}
        </summary>
        <div className="mt-3 space-y-3">
          <p id={`${id}-description`} className="text-xs leading-5 text-muted-foreground">
            {t(isLocalEdition()
              ? "Dictate messages using the OpenAI API key in Providers. Recordings are sent to OpenAI for transcription and billed to your OpenAI account. Review the text before sending. Agent OS does not save the audio."
              : "Let members dictate messages using the shared OpenAI API key in Providers. Recordings are sent to OpenAI for transcription and billed to your OpenAI account. Review the text before sending. Agent OS does not save the audio.")}
          </p>
          <div id={`${id}-requirements`}>
            {data && !data.supported ? (
              <div className="flex gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-xs leading-5 text-amber-800 dark:text-amber-300">
                <ArrowUpCircle className="mt-0.5 size-4 shrink-0" />
                <div className="space-y-1">
                  <p className="font-medium">{t("Audio input requires agent computer version {version} or later.", { version: "0.199.0" })}</p>
                  <p>{t("Update the agent computer in Settings → Overview to use audio input.")}</p>
                </div>
              </div>
            )
              : data && !data.hasKey ? <p className="text-xs text-muted-foreground">{t("Add an OpenAI API key in Settings → Providers to enable audio input.")}</p> : null}
            {data && !data.canManage ? <p className="text-xs text-muted-foreground">{t("Only an owner or admin can change audio input settings.")}</p> : null}
          </div>
          {!needsKey && <a href={workspacePath("/settings/providers")}
            className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-ring">
            {t("Open Providers")}<ArrowRight className="size-3" aria-hidden="true" />
          </a>}
        </div>
      </details>
      {error || settings.error ? (
        <div role="alert" className="text-xs text-destructive">
          {t(error ?? settings.error?.message ?? "Could not save audio input settings.")}
          <button type="button" onClick={() => void refetch()} className="ml-2 underline">{t("Retry")}</button>
        </div>
      ) : null}
    </section>
  );
}
