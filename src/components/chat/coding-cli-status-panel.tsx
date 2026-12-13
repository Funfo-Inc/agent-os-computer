"use client";

import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { readToolInstallResult, requestToolInstall } from "@/lib/api/runtime-tool-install-client";
import { cliUpdateAvailable } from "@/lib/api/runtime-tool-versions";
import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useLocale } from "@/lib/i18n";
import type { CodingCliPicker } from "@/lib/models/coding-cli-options";
import type { CodingCliUsage } from "@/lib/models/coding-cli-usage";
import type { CodingCliVersionStatus } from "@/lib/api/runtime-tool-versions";
import { integrationsKeys } from "@/lib/query/keys";
import { useWorkspaceJsonFetcher } from "@/lib/query/use-workspace-query";

const usageMessages = {
  unavailable: "Plan usage is unavailable.",
  asleep: "The agent computer is asleep.",
  disconnected: "No plan is connected.",
  "update-computer": "Update the agent computer to see plan usage here.",
} as const;

export function useCodingCliVersion(cli: CodingCliPicker["cli"], enabled: boolean) {
  const workspace = useWorkspaceSlug();
  const fetchJson = useWorkspaceJsonFetcher();
  const key = [...integrationsKeys.runtimeTools(workspace), "version", cli] as const;
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => fetchJson<CodingCliVersionStatus>(`/api/integrations/runtime-tools/${cli}/version`, { signal }),
    enabled,
    staleTime: 5 * 60_000,
    retry: false,
    refetchInterval: (query) => query.state.data?.state === "updating" ? 4000 : false,
  });
  const status: CodingCliVersionStatus | undefined = query.data;
  const info = status && "version" in status ? status : null;
  const available = !!info && cliUpdateAvailable(info.version, info.latest);
  return { query, info, available, mutationKey: [...key, "update"] };
}

export function CodingCliStatusPanel({ picker, agentSlug, version }: {
  picker: CodingCliPicker;
  agentSlug: string;
  version: ReturnType<typeof useCodingCliVersion>;
}) {
  const { locale, t } = useLocale();
  const workspace = useWorkspaceSlug();
  const api = useWorkspaceApi();
  const fetchJson = useWorkspaceJsonFetcher();
  const client = useQueryClient();
  const { query, info, available, mutationKey } = version;
  const usageKey = ["coding-cli-usage", workspace, agentSlug, picker.cli] as const;
  const usage = useQuery({
    queryKey: usageKey,
    queryFn: ({ signal }) => fetchJson<CodingCliUsage>(`/api/agents/${encodeURIComponent(agentSlug)}/coding-cli-usage`, { signal }),
    staleTime: 60_000,
    retry: false,
  });
  const update = useMutation({
    mutationKey,
    mutationFn: async () => {
      const res = await requestToolInstall(api, picker.cli, { createAgent: false, update: true });
      if (res.status === 409 && (await res.json()).installing) return;
      if (!res.ok || !res.body) throw new Error("Update failed");
      const result = await readToolInstallResult(res.body);
      if (!result.ok) throw new Error(result.error);
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: usageKey });
      return client.invalidateQueries({ queryKey: integrationsKeys.runtimeTools(workspace) });
    },
  });
  const updating = useIsMutating({ mutationKey }) > 0 || query.data?.state === "updating";
  const requests = usage.data?.recentRequests;
  const provider = picker.cli === "codex" ? "ChatGPT" : "Claude";
  const dashboard = picker.cli === "codex" ? "https://chatgpt.com/codex/settings/usage" : "https://claude.ai/settings/usage";
  const state = usage.data?.state ?? "unavailable";
  const dateFormat = new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

  let installedLabel = info?.version ?? t("Unavailable");
  if (updating && !info?.version) installedLabel = t("Updating…");
  else if (query.isPending) installedLabel = t("Checking…");
  else if (info?.installed === false) installedLabel = t("Not installed");

  function windowLabel(minutes: number) {
    if (minutes === 10080) return t("Weekly limit");
    if (minutes % 60 === 0) return t("{hours}-hour limit", { hours: minutes / 60 });
    return t("{minutes}-minute limit", { minutes });
  }

  return (
    <div className="text-xs">
      <section className="space-y-3 px-3.5 pb-3.5 pt-2">
        <div className="flex items-center justify-between">
          <h3 className="font-medium">{t("Plan usage")}</h3>
          <Button type="button" variant="ghost" size="icon-xs" aria-label={t("Refresh")}
            disabled={usage.isFetching || query.isFetching || updating}
            onClick={() => { void usage.refetch(); void query.refetch(); }}>
            <RefreshCw className="size-3.5" />
          </Button>
        </div>
        {state === "ready" ? usage.data?.windows.map((window, index) => {
          const label = windowLabel(window.minutes);
          return (
            <div key={index} className="space-y-1">
              <div className="flex justify-between gap-2">
                <span>{label}</span>
                <span className="font-medium tabular-nums">{t("{percent}% used", { percent: window.percent })}</span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                <div className="h-full rounded-full [background:var(--button-primary-background)]" style={{ width: `${window.percent}%` }} />
              </div>
              {window.resetsAt !== null && <p className="text-[11px] text-muted-foreground">
                {t("Resets {time}", { time: dateFormat.format(window.resetsAt) })}
              </p>}
            </div>
          );
        }) : <p className="text-muted-foreground">{usage.isPending ? t("Checking…") : t(usageMessages[state])}</p>}
        {state === "unavailable" && requests && (
          <div className="space-y-1.5">
            <h4 className="font-medium">{t("Requests by this agent")}</h4>
            <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-muted-foreground">
              <dt>{t("Last 24 hours")}</dt><dd className="text-right tabular-nums">{requests.day.toLocaleString(locale)}</dd>
              <dt>{t("Last 7 days")}</dt><dd className="text-right tabular-nums">{requests.week.toLocaleString(locale)}</dd>
            </dl>
          </div>
        )}
        <a className="inline-flex items-center gap-1 text-muted-foreground underline-offset-2 hover:underline"
          href={dashboard} target="_blank" rel="noopener noreferrer">
          {t("View usage on {provider}", { provider })}<ArrowUpRight className="size-3" aria-hidden="true" />
        </a>
      </section>
      <section className="space-y-2 border-t px-3.5 py-3" aria-live="polite">
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="font-medium">{t("{tool} version", { tool: picker.name })}</h3>
          <span className="tabular-nums">{installedLabel}</span>
        </div>
        {updating && info?.version && <p className="text-muted-foreground">{t("Updating…")}</p>}
        {!updating && available && info?.canUpdate && <Button type="button" size="sm" variant="outline"
          className="w-full" onClick={() => update.mutate()}>
          {t("Update to {version}", { version: info.latest })}
        </Button>}
        {!updating && available && info && !info.canUpdate && <p className="text-muted-foreground">
          {t("An owner or admin can update to {version}.", { version: info.latest })}
        </p>}
        {!updating && info?.version && info.latest && !available && <p className="text-muted-foreground">{t("Up to date")}</p>}
        {!updating && info?.version && !info.latest && <p className="text-muted-foreground">{t("Could not check for updates.")}</p>}
        {query.data?.state === "asleep" && <p className="text-muted-foreground">{t("The agent computer is asleep.")}</p>}
        {update.isError && <p role="alert" className="text-destructive">{t("Update failed. Try again.")}</p>}
      </section>
    </div>
  );
}
