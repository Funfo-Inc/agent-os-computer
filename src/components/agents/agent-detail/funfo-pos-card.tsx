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
 * Per-agent funfo POS connect card (Connections tab / agent hub) — the
 * credential-PASTE sibling of the OAuth cards: the org's POS clientId/secret
 * are entered here, verified synchronously by the control plane (token
 * exchange + a probe call that captures the orgId and store roster), and
 * stored encrypted per agent. ONE connection authorizes every funfo POS API
 * the agent's tools use (the payment matrix today, more endpoints on the
 * same token later). The runtime never sees the credential — POS calls go
 * through the control-plane proxy, which scopes members to the store
 * registered under their sign-in email.
 */

export type FunfoPosStatusPayload = {
  status: "disconnected" | "active" | "error";
  orgId: string | null;
  storeCount: number | null;
  matchedStore: { storeEmail: string; storeName: string } | null;
  error: string | null;
  connectedAt: string | null;
  canManage?: boolean;
  shared?: boolean;
  ownerOnly?: boolean;
};

export function FunfoPosConnectCard({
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
    useRuntimeResource<FunfoPosStatusPayload | null>(
      settingsKeys.runtime(`connections:funfo-pos:${agentSlug}`),
      React.useCallback(
        async (id: string, signal: AbortSignal) => {
          const r = await apiFetch(
            `/api/admin/tenants/${id}/connections/funfo-pos?agent=${encodeURIComponent(agentSlug)}`,
            { cache: "no-store", signal },
          );
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return (await r.json()) as FunfoPosStatusPayload;
        },
        [apiFetch, agentSlug],
      ),
    );

  const [clientId, setClientId] = React.useState("");
  const [clientSecret, setClientSecret] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [opError, setOpError] = React.useState<string | null>(null);

  const connected = data?.status === "active";
  const canManage = data?.canManage !== false;

  const onConnect = async () => {
    if (!tenantId || !clientId.trim() || !clientSecret.trim()) return;
    setBusy(true);
    setOpError(null);
    try {
      const r = await apiFetch(`/api/admin/tenants/${tenantId}/connections/funfo-pos`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          agentSlug,
          clientId: clientId.trim(),
          clientSecret: clientSecret.trim(),
        }),
      });
      const body = (await r.json().catch(() => ({}))) as
        | (FunfoPosStatusPayload & { error?: string })
        | { error?: string };
      if (!r.ok) throw new Error((body as { error?: string }).error ?? `HTTP ${r.status}`);
      setData(body as FunfoPosStatusPayload);
      setClientId("");
      setClientSecret("");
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
        `/api/admin/tenants/${tenantId}/connections/funfo-pos?agent=${encodeURIComponent(agentSlug)}`,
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

  const status: { tone: StatusTone; label: string } = connected
    ? {
        tone: "success",
        label:
          data?.storeCount != null
            ? t("Connected") + ` · ${t("{n} stores", { n: data.storeCount })}`
            : t("Connected"),
      }
    : data?.status === "error"
      ? {
          tone: "warning",
          label: data.error ? t("Needs reconnect") + ` · ${data.error}` : t("Needs reconnect"),
        }
      : { tone: "muted", label: t("Not connected") };

  const showForm = canManage && !connected;

  // Shared blocks — composed by the standalone card AND the checklist-row
  // variant (which drops the header/status-dot chrome; the row carries them).
  const intro = (
    <p className="text-xs leading-5 text-muted-foreground">
      {t(
        "Connects this agent to your funfo POS organization — one connection covers every POS feature this agent uses. Enter the organization's POS credentials (from your POS organization manager) here — never in chat.",
      )}
    </p>
  );
  const scopeNote = (
    <p className="text-[11px] leading-4 text-muted-foreground">
      {t(
        "Members see only their own store's data (the store registered under their sign-in email); agent computer admins see the whole organization.",
      )}
    </p>
  );
  const connectedInfo = connected ? (
    <div className="rounded-lg border bg-muted/20 p-3 text-xs">
      {data?.orgId ? (
        <p className="text-muted-foreground">
          {t("Organization")}: <span className="font-mono text-foreground/80">{data.orgId}</span>
        </p>
      ) : null}
      {data?.matchedStore ? (
        <p className="mt-1 text-muted-foreground">
          {t("Your store: {store}", {
            store: `${data.matchedStore.storeName} (${data.matchedStore.storeEmail})`,
          })}
        </p>
      ) : (
        <p className="mt-1 text-amber-700 dark:text-amber-300">
          {t(
            "No store in this organization matches your sign-in email — you'll be asked for POS totals manually until it does.",
          )}
        </p>
      )}
    </div>
  ) : null;
  const form = showForm ? (
    <div className="space-y-2">
      <Input
        value={clientId}
        onChange={(e) => setClientId(e.target.value)}
        placeholder={t("Client ID")}
        autoComplete="off"
        className="h-8 font-mono text-xs"
      />
      <Input
        value={clientSecret}
        onChange={(e) => setClientSecret(e.target.value)}
        placeholder={t("Client Secret")}
        type="password"
        autoComplete="off"
        className="h-8 font-mono text-xs"
      />
    </div>
  ) : null;
  const permissionNote =
    !canManage && !connected ? (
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
  const action =
    connected && canManage ? (
      <Button
        size="sm"
        variant="destructive"
        onClick={() => void onDisconnect()}
        disabled={busy}
        className="gap-1.5"
      >
        {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
        {t("Disconnect")}
      </Button>
    ) : showForm ? (
      <Button
        size="sm"
        onClick={() => void onConnect()}
        disabled={busy || !tenantId || !clientId.trim() || !clientSecret.trim()}
        className="gap-1.5"
      >
        {busy ? <Loader2 className="size-3.5 animate-spin" /> : <KeyRound className="size-3.5" />}
        {busy ? t("Verifying…") : t("Connect and verify")}
      </Button>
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
        {action ? <div className="flex items-center">{action}</div> : null}
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col rounded-xl border bg-card p-4">
      <div className="flex items-start gap-3">
        <div className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-lg border bg-background">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo/funfo.png" alt="funfo POS" className="size-6 object-contain" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h3 className="truncate text-sm font-semibold tracking-tight">funfo POS</h3>
            <Badge
              variant="outline"
              className="shrink-0 text-[9px] font-medium uppercase tracking-wide text-muted-foreground"
            >
              {t("Integration")}
            </Badge>
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">{t("POS data")}</p>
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
        {action}
      </div>
    </div>
  );
}
