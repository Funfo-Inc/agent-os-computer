"use client";

import * as React from "react";
import { KeyRound, Loader2, Trash2 } from "lucide-react";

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
 * Per-agent Exa key card (Connections tab / agent hub) — the credential-PASTE
 * sibling of the Claude Code card, for the one credential that is about COST
 * rather than access: Exa bills per search, so a research agent can run on its
 * own key and quota instead of the workspace's shared one.
 *
 * The distinguishing state this card has and the others don't: "not connected"
 * is a working state. Without an agent key the agent uses the workspace-wide
 * `EXA_API_KEY`, so the card reports which key is in play rather than treating
 * the absence of an agent key as a fault.
 */

export type ExaKeyStatusPayload = {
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

export function ExaKeyConnectCard({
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
    useRuntimeResource<ExaKeyStatusPayload | null>(
      settingsKeys.runtime(`connections:exa:${agentSlug}`),
      React.useCallback(
        async (id: string, signal: AbortSignal) => {
          const r = await apiFetch(
            `/api/admin/tenants/${id}/connections/exa?agent=${encodeURIComponent(agentSlug)}`,
            { cache: "no-store", signal },
          );
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return (await r.json()) as ExaKeyStatusPayload;
        },
        [apiFetch, agentSlug],
      ),
    );

  const [apiKey, setApiKey] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [opError, setOpError] = React.useState<string | null>(null);

  const hasOwnKey = data?.source === "agent";
  const usingWorkspaceKey = data?.source === "workspace";
  const canManage = data?.canManage !== false;

  const onConnect = async () => {
    if (!tenantId || !apiKey.trim()) return;
    setBusy(true);
    setOpError(null);
    try {
      const r = await apiFetch(`/api/admin/tenants/${tenantId}/connections/exa`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ agentSlug, apiKey: apiKey.trim() }),
      });
      const body = (await r.json().catch(() => ({}))) as
        | (ExaKeyStatusPayload & { error?: string })
        | { error?: string };
      if (!r.ok) throw new Error((body as { error?: string }).error ?? `HTTP ${r.status}`);
      setData(body as ExaKeyStatusPayload);
      setApiKey("");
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
        `/api/admin/tenants/${tenantId}/connections/exa?agent=${encodeURIComponent(agentSlug)}`,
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

  const status: { tone: StatusTone; label: string } = hasOwnKey
    ? {
        tone: "success",
        label: data?.keyHint
          ? t("Using this agent's own key") + ` · ${data.keyHint}`
          : t("Using this agent's own key"),
      }
    : usingWorkspaceKey
      ? { tone: "success", label: t("Using the agent computer key") }
      : { tone: "warning", label: t("No Exa key — web research won't run") };

  const showForm = canManage;

  // Shared blocks — composed by the standalone card AND the checklist-row
  // variant (which drops the header/status-dot chrome; the row carries them).
  const intro = (
    <p className="text-xs leading-5 text-muted-foreground">
      {t(
        "Web research is billed per search by Exa. Give this agent its own key and its searches are metered against that key alone — its own quota, its own bill. Create one at dashboard.exa.ai → API keys and paste it here, never in chat.",
      )}
    </p>
  );
  const scopeNote = (
    <p className="text-[11px] leading-4 text-muted-foreground">
      {hasOwnKey
        ? t(
            "The key is stored encrypted on this agent computer, scoped to this agent alone. Remove it and the agent falls back to the agent computer-wide key.",
          )
        : usingWorkspaceKey
          ? t(
              "This agent currently searches on the agent computer-wide Exa key (Settings → Keychain), shared with every other agent that searches.",
            )
          : t(
              "No Exa key is set for this agent or for the agent computer, so its web-research tools will fail. Paste a key here, or set the agent computer-wide one under Settings → Keychain.",
            )}
    </p>
  );
  const connectedInfo =
    hasOwnKey && data?.keyHint ? (
      <div className="rounded-lg border bg-muted/20 p-3 text-xs">
        <p className="text-muted-foreground">
          {t("Key")}: <span className="font-mono text-foreground/80">{data.keyHint}</span>
        </p>
      </div>
    ) : null;
  const form = showForm ? (
    <Input
      value={apiKey}
      onChange={(e) => setApiKey(e.target.value)}
      placeholder={
        hasOwnKey ? t("Paste a new Exa API key to replace it") : t("Paste your Exa API key")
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
      disabled={busy || !tenantId || !apiKey.trim()}
      className="gap-1.5"
    >
      {busy ? <Loader2 className="size-3.5 animate-spin" /> : <KeyRound className="size-3.5" />}
      {busy ? t("Saving…") : hasOwnKey ? t("Replace key") : t("Use this key")}
    </Button>
  ) : null;
  const removeAction =
    hasOwnKey && canManage ? (
      <Button
        size="sm"
        variant="destructive"
        onClick={() => void onDisconnect()}
        disabled={busy}
        className="gap-1.5"
      >
        {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
        {t("Remove key")}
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
          <KeyRound className="size-5 text-muted-foreground" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h3 className="truncate text-sm font-semibold tracking-tight">Exa</h3>
            <Badge
              variant="outline"
              className="shrink-0 text-[9px] font-medium uppercase tracking-wide text-muted-foreground"
            >
              {t("Integration")}
            </Badge>
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">{t("Web research key")}</p>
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
