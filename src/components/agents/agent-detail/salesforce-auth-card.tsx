"use client";

import * as React from "react";
import { Check, Cloud, Copy, Loader2, Trash2 } from "lucide-react";

import { StatusDot, type StatusTone } from "@/components/integrations/integration-status";
import { useRuntimeResource } from "@/components/settings/use-runtime-resource";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { settingsKeys } from "@/lib/query/keys";

/**
 * Per-agent Salesforce connection card (Connections tab / agent hub) — the
 * credential-PASTE sibling of the Exa card, for the credential that is about
 * IDENTITY rather than cost: the auth URL decides which Salesforce org this
 * agent exports from and as which user, so each agent connects its own.
 *
 * Like the Exa card, "not connected" is a working state: without an agent
 * credential the agent falls back to the workspace-wide `SFDX_AUTH_URL`, so
 * the card reports which credential is in play rather than treating the
 * absence of an agent one as a fault.
 */

/**
 * One numbered setup step: what it does, and the exact command to run. The
 * commands are copyable because they are the whole point of the step — a
 * mistyped `--target-org` is the difference between an auth URL and an error,
 * and the CLI identifiers stay verbatim in every locale.
 */
function SetupStep({ n, note, command }: { n: number; note: string; command: string }) {
  const t = useT();
  const [copied, setCopied] = React.useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(command);
    } catch {
      // Older/locked-down contexts: fall back to the selection trick.
      const area = document.createElement("textarea");
      area.value = command;
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      try {
        document.execCommand("copy");
      } finally {
        document.body.removeChild(area);
      }
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };

  return (
    <li className="flex gap-2.5">
      <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border text-[9px] font-semibold text-muted-foreground">
        {n}
      </span>
      <div className="min-w-0 flex-1 space-y-1">
        <p className="text-[11px] leading-4 text-muted-foreground">{note}</p>
        <div className="flex items-center gap-1.5">
          <code className="min-w-0 flex-1 overflow-x-auto rounded-md border bg-muted/30 px-2 py-1 font-mono text-[11px] text-foreground/90">
            {command}
          </code>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => void copy()}
            aria-label={t("Copy command")}
            title={t("Copy command")}
            className="size-7 shrink-0 p-0"
          >
            {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
          </Button>
        </div>
      </div>
    </li>
  );
}

export type SalesforceAuthStatusPayload = {
  status: "active" | "disconnected";
  source: "agent" | "workspace" | null;
  keyHint: string | null;
  workspaceKeySet: boolean;
  updatedAt: string | null;
  error: string | null;
  canManage?: boolean;
  shared?: boolean;
  ownerOnly?: boolean;
};

export function SalesforceAuthConnectCard({
  agentSlug,
  variant = "card",
}: {
  agentSlug: string;
  /** `row` = chrome-less body for a ConnectionsChecklist row (no header/status dot). */
  variant?: "card" | "row";
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();

  // Query key matches the checklist row's `useConnectionLaneStatuses`, so the
  // row and this embedded card ride ONE fetch and one post-connect refresh.
  const { data, tenantId, error, loading, refresh, setData } =
    useRuntimeResource<SalesforceAuthStatusPayload | null>(
      settingsKeys.runtime(`connections:salesforce:${agentSlug}`),
      React.useCallback(
        async (id: string, signal: AbortSignal) => {
          const r = await apiFetch(
            `/api/admin/tenants/${id}/connections/salesforce?agent=${encodeURIComponent(agentSlug)}`,
            { cache: "no-store", signal },
          );
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return (await r.json()) as SalesforceAuthStatusPayload;
        },
        [apiFetch, agentSlug],
      ),
    );

  const [authUrl, setAuthUrl] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [opError, setOpError] = React.useState<string | null>(null);

  const hasOwnAuth = data?.source === "agent";
  const usingWorkspaceAuth = data?.source === "workspace";
  const canManage = data?.canManage !== false;

  const onConnect = async () => {
    if (!tenantId || !authUrl.trim()) return;
    setBusy(true);
    setOpError(null);
    try {
      const r = await apiFetch(`/api/admin/tenants/${tenantId}/connections/salesforce`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ agentSlug, authUrl: authUrl.trim() }),
      });
      const body = (await r.json().catch(() => ({}))) as
        | (SalesforceAuthStatusPayload & { error?: string })
        | { error?: string };
      if (!r.ok) throw new Error((body as { error?: string }).error ?? `HTTP ${r.status}`);
      setData(body as SalesforceAuthStatusPayload);
      setAuthUrl("");
      await refresh();
    } catch (err) {
      setOpError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const onDisconnect = async () => {
    if (!tenantId) return;
    setBusy(true);
    setOpError(null);
    try {
      const r = await apiFetch(
        `/api/admin/tenants/${tenantId}/connections/salesforce?agent=${encodeURIComponent(agentSlug)}`,
        { method: "DELETE" },
      );
      if (!r.ok) {
        const body = (await r.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `HTTP ${r.status}`);
      }
      await refresh();
    } catch (err) {
      setOpError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const status: { tone: StatusTone; label: string } = hasOwnAuth
    ? {
        tone: "success",
        label: data?.keyHint
          ? t("Using this agent's own org connection") + ` · ${data.keyHint}`
          : t("Using this agent's own org connection"),
      }
    : usingWorkspaceAuth
      ? { tone: "success", label: t("Using the agent computer connection") }
      : { tone: "warning", label: t("No Salesforce connection — exports won't run") };

  const showForm = canManage;

  // Shared blocks — composed by the standalone card AND the checklist-row
  // variant (which drops the header/status-dot chrome; the row carries them).
  const intro = (
    <div className="space-y-2.5">
      <p className="text-xs leading-5 text-muted-foreground">
        {t(
          "The credential decides which Salesforce org this agent exports from, and as which user — sign in as the user whose access it should have. Run these on your own computer: browser sign-in cannot complete on the agent computer.",
        )}
      </p>
      <ol className="space-y-2">
        <SetupStep
          n={1}
          note={t("Skip if you already have the `sf` command.")}
          command="npm install -g @salesforce/cli"
        />
        <SetupStep
          n={2}
          note={t("Opens a browser. For a sandbox, add `--instance-url` with its login URL.")}
          command="sf org login web --alias agent-os"
        />
        <SetupStep
          n={3}
          note={t(
            "Prints the auth URL: one line starting with `force://` — the same value the keychain calls SFDX_AUTH_URL. Paste the whole line below, never into a chat message.",
          )}
          command="sf org auth show-sfdx-auth-url --target-org agent-os"
        />
      </ol>
    </div>
  );
  const scopeNote = (
    <p className="text-[11px] leading-4 text-muted-foreground">
      {hasOwnAuth
        ? t(
            "The credential is stored encrypted on this agent computer, scoped to this agent alone. Remove it and the agent falls back to the agent computer-wide connection.",
          )
        : usingWorkspaceAuth
          ? t(
              "This agent currently exports on the agent computer-wide Salesforce connection (Settings → Keychain, SFDX_AUTH_URL), shared with every other agent that uses it.",
            )
          : t(
              "No Salesforce credential is set for this agent or for the agent computer, so its exports will fail. Paste an auth URL here, or set the agent computer-wide SFDX_AUTH_URL under Settings → Keychain.",
            )}
    </p>
  );
  const connectedInfo =
    hasOwnAuth && data?.keyHint ? (
      <div className="rounded-lg border bg-muted/20 p-3 text-xs">
        <p className="text-muted-foreground">
          {t("Credential")}:{" "}
          <span className="font-mono text-foreground/80">{data.keyHint}</span>
        </p>
      </div>
    ) : null;
  const form = showForm ? (
    <Input
      value={authUrl}
      onChange={(e) => setAuthUrl(e.target.value)}
      placeholder={
        hasOwnAuth
          ? t("Paste a new auth URL to replace it")
          : t("Paste the force:// auth URL")
      }
      type="password"
      autoComplete="off"
      className="h-8 font-mono text-xs"
    />
  ) : null;
  const permissionNote = !canManage ? (
    <p className="text-[11px] text-muted-foreground">
      {data?.ownerOnly
        ? t("Only the agent's owner can connect this agent.")
        : t("Only an agent computer owner/admin (or the agent's owner) can connect this agent.")}
    </p>
  ) : null;
  const errorText =
    error || opError ? (
      <p className="line-clamp-3 text-[11px] text-rose-700 dark:text-rose-300">
        {error ?? opError}
      </p>
    ) : null;
  const connectAction = showForm ? (
    <Button
      size="sm"
      onClick={() => void onConnect()}
      disabled={busy || !tenantId || !authUrl.trim()}
      className="gap-1.5"
    >
      {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Cloud className="size-3.5" />}
      {busy ? t("Saving…") : hasOwnAuth ? t("Replace connection") : t("Connect this org")}
    </Button>
  ) : null;
  const removeAction =
    hasOwnAuth && canManage ? (
      <Button
        size="sm"
        variant="destructive"
        onClick={() => void onDisconnect()}
        disabled={busy}
        className="gap-1.5"
      >
        {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
        {t("Remove connection")}
      </Button>
    ) : null;
  const actions =
    connectAction || removeAction ? (
      <div className="flex items-center gap-2">
        {connectAction}
        {removeAction}
      </div>
    ) : null;

  if (variant === "row") {
    return (
      <div className="max-w-prose space-y-3">
        {intro}
        {scopeNote}
        {connectedInfo}
        {form}
        {permissionNote}
        {errorText}
        {actions}
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col rounded-xl border bg-card p-4">
      <div className="flex items-start gap-3">
        <div className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-lg border bg-background">
          <Cloud className="size-5 text-muted-foreground" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h3 className="truncate text-sm font-semibold tracking-tight">Salesforce</h3>
            <Badge
              variant="outline"
              className="shrink-0 text-[9px] font-medium uppercase tracking-wide text-muted-foreground"
            >
              {t("Integration")}
            </Badge>
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">{t("Org connection")}</p>
        </div>
      </div>

      <div className="mt-3">{intro}</div>
      <div className="mt-1.5">{scopeNote}</div>
      {connectedInfo ? <div className="mt-3">{connectedInfo}</div> : null}
      {form ? <div className="mt-3">{form}</div> : null}
      {permissionNote ? <div className="mt-2">{permissionNote}</div> : null}
      {errorText ? <div className="mt-2">{errorText}</div> : null}

      <div className="mt-4 flex items-center justify-between gap-3">
        {loading && !data ? (
          <Skeleton className="h-4 w-24" />
        ) : (
          <StatusDot tone={status.tone} label={status.label} />
        )}
        {actions}
      </div>
    </div>
  );
}
