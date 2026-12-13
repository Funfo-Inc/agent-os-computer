"use client";

import { Bot, Check, Copy, Download, Loader2 } from "lucide-react";
import * as React from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import type { ChannelConnection } from "./use-agent-channels";

export type TeamsAppType = "SingleTenant" | "MultiTenant";
export type TeamsCredentials = {
  appId: string;
  appPassword: string;
  tenantId: string;
  appType: TeamsAppType;
};

/** Inline copy control shared by the endpoint URL and the CLI command. */
function CopyableValue({ value, label }: { value: string; label: string }) {
  const t = useT();
  const [copied, setCopied] = React.useState(false);
  return (
    <div className="flex items-center gap-1.5">
      <code className="min-w-0 flex-1 truncate rounded bg-muted px-1.5 py-1 font-mono text-[10px]">
        {value}
      </code>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="h-6 shrink-0 px-1.5"
        onClick={() => {
          void navigator.clipboard.writeText(value).then(() => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1_500);
          });
        }}
      >
        {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
        <span className="sr-only">{t(label)}</span>
      </Button>
    </div>
  );
}

/**
 * Inline connect form for Microsoft Teams — a BYO-bot paste flow like LINE's.
 * There is no app-mint API we can drive, so the operator registers their own
 * Entra app + Azure Bot (the Teams CLI automates all of it) pointing at the
 * messaging endpoint shown here, then pastes the app credentials.
 */
export function TeamsConnectForm({
  busy,
  agentName,
  webhookUrl,
  onSubmit,
  onCancel,
}: {
  busy: boolean;
  agentName: string;
  /** Precomputed messaging endpoint; null while the runtime has no public URL. */
  webhookUrl: string | null;
  onSubmit: (credentials: TeamsCredentials) => void;
  onCancel: () => void;
}) {
  const t = useT();
  const [appId, setAppId] = React.useState("");
  const [appPassword, setAppPassword] = React.useState("");
  const [tenantId, setTenantId] = React.useState("");
  const [appType, setAppType] = React.useState<TeamsAppType>("SingleTenant");
  const canSubmit =
    appId.trim().length > 0 &&
    appPassword.trim().length > 0 &&
    (appType === "MultiTenant" || tenantId.trim().length > 0);

  const cliCommand = `npx @microsoft/teams.cli app create --name "${agentName}" --endpoint "${webhookUrl ?? "…"}"`;

  return (
    <div className="space-y-3 rounded-md border bg-muted/30 p-3">
      <ol className="list-decimal space-y-2 pl-4 text-[11px] leading-4 text-muted-foreground">
        <li>
          <span>
            {t(
              "Copy this messaging endpoint — the bot you register must point at it.",
            )}
          </span>
          {webhookUrl ? (
            <div className="mt-1">
              <CopyableValue value={webhookUrl} label="Copy messaging endpoint" />
            </div>
          ) : (
            <p className="mt-1 text-amber-600 dark:text-amber-500">
              {t("This agent computer has no public URL yet — provision it first.")}
            </p>
          )}
        </li>
        <li>
          <span>
            {t(
              "Register the bot with Microsoft's Teams CLI (sign in with `teams login` first) — it creates the Entra app, client secret and bot registration in one step:",
            )}
          </span>
          <div className="mt-1">
            <CopyableValue value={cliCommand} label="Copy CLI command" />
          </div>
          <p className="mt-1">
            {t(
              "Or register manually in the Azure portal: an app registration with a client secret, plus an Azure Bot resource with this messaging endpoint and the Teams channel enabled.",
            )}
          </p>
        </li>
        <li>
          {t(
            "Paste the Application (client) ID, the client secret's value, and the Directory (tenant) ID below.",
          )}
        </li>
      </ol>
      <div className="grid gap-2">
        <Input
          autoComplete="off"
          placeholder={t("Application (client) ID")}
          value={appId}
          onChange={(event) => setAppId(event.target.value)}
        />
        <Input
          type="password"
          autoComplete="off"
          placeholder={t("Client secret")}
          value={appPassword}
          onChange={(event) => setAppPassword(event.target.value)}
        />
        <Input
          autoComplete="off"
          placeholder={
            appType === "MultiTenant"
              ? t("Directory (tenant) ID — optional for multi-tenant")
              : t("Directory (tenant) ID")
          }
          value={tenantId}
          onChange={(event) => setTenantId(event.target.value)}
        />
      </div>
      <div className="space-y-1">
        <p className="text-[11px] font-medium">{t("How is the bot's Entra app registered?")}</p>
        <div className="flex gap-1.5">
          <Button
            type="button"
            size="sm"
            variant={appType === "SingleTenant" ? "default" : "outline"}
            onClick={() => setAppType("SingleTenant")}
          >
            {t("Single tenant")}
          </Button>
          <Button
            type="button"
            size="sm"
            variant={appType === "MultiTenant" ? "default" : "outline"}
            onClick={() => setAppType("MultiTenant")}
          >
            {t("Multi tenant")}
          </Button>
        </div>
        <p className="text-[11px] leading-4 text-muted-foreground">
          {t(
            "Single tenant is the default for new registrations; pick multi-tenant only if the app registration says \"multiple organizations\".",
          )}
        </p>
      </div>
      <div className="flex gap-2">
        <Button
          size="sm"
          disabled={!canSubmit || busy || !webhookUrl}
          onClick={() =>
            onSubmit({
              appId: appId.trim(),
              appPassword: appPassword.trim(),
              tenantId: tenantId.trim(),
              appType,
            })
          }
        >
          {busy ? <Loader2 className="mr-1 size-3.5 animate-spin" /> : null}
          {t("Connect Teams")}
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={onCancel}>
          {t("Cancel")}
        </Button>
      </div>
    </div>
  );
}

/**
 * Connected-state panel: the bot's identity, the messaging endpoint (to verify
 * against the Azure Bot), and the finished Teams app package — the zip the
 * operator uploads in Teams so the agent shows up as an installable app.
 */
export function TeamsConnectedPanel({
  agentId,
  conn,
  onError,
}: {
  agentId: string;
  conn: ChannelConnection;
  onError: (message: string) => void;
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const [downloading, setDownloading] = React.useState(false);

  const downloadPackage = React.useCallback(async () => {
    setDownloading(true);
    try {
      const res = await apiFetch(
        `/api/agents/${encodeURIComponent(agentId)}/channels/teams/manifest`,
        { cache: "no-store" },
      );
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? `package download failed ${res.status}`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `${agentId}-teams-app.zip`;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setDownloading(false);
    }
  }, [agentId, apiFetch, onError]);

  return (
    <div className="space-y-3">
      <div className="flex items-start gap-2 rounded-md bg-muted/50 px-2 py-1.5">
        <div className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-muted">
          <Bot className="size-3.5 text-muted-foreground" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs font-medium">
            {conn.displayName
              ? t("Connected as {name}", { name: conn.displayName })
              : t("Connected Teams bot")}
          </p>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
            {conn.externalAppId ? <span className="font-mono">{conn.externalAppId}</span> : null}
            {conn.appType ? (
              <span className="rounded bg-muted px-1">
                {conn.appType === "MultiTenant" ? t("Multi tenant") : t("Single tenant")}
              </span>
            ) : null}
          </p>
          {conn.connectedBy ? (
            <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
              {t("Connected by {name}", { name: conn.connectedBy })}
            </p>
          ) : null}
        </div>
      </div>

      {conn.webhookUrl ? (
        <div className="space-y-1">
          <p className="text-[11px] font-medium">{t("Messaging endpoint")}</p>
          <CopyableValue value={conn.webhookUrl} label="Copy messaging endpoint" />
          <p className="text-[11px] leading-4 text-muted-foreground">
            {t(
              "The Azure Bot's messaging endpoint must match this URL exactly — if messages don't arrive, check it first (`npx @microsoft/teams.cli app doctor` diagnoses the registration).",
            )}
          </p>
        </div>
      ) : null}

      <div className="space-y-1">
        <p className="text-[11px] font-medium">{t("Install the agent in Teams")}</p>
        <Button size="sm" variant="outline" disabled={downloading} onClick={() => void downloadPackage()}>
          {downloading ? (
            <Loader2 className="mr-1 size-3.5 animate-spin" />
          ) : (
            <Download className="mr-1 size-3.5" />
          )}
          {t("Download Teams app package")}
        </Button>
        <p className="text-[11px] leading-4 text-muted-foreground">
          {t(
            "Upload the zip in Teams under Apps → Manage your apps → Upload a custom app (or have a Teams admin publish it for the whole org). Then chat with the agent 1-on-1, or add it to a team and @mention it.",
          )}
        </p>
      </div>
    </div>
  );
}
