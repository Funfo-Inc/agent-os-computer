"use client";

import * as React from "react";
import { ExternalLink, Loader2, Receipt, Trash2 } from "lucide-react";

import { useRuntimeResource } from "@/components/settings/use-runtime-resource";
import { StatusDot, type StatusTone } from "@/components/integrations/integration-status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { onOAuthPopupResult } from "@/lib/oauth/popup-result";
import { settingsKeys } from "@/lib/query/keys";

type FreeeStatus = {
  status: "disconnected" | "pending" | "active" | "error";
  accountEmail: string | null;
  displayName: string | null;
  error: string | null;
};

/**
 * Catalog card for the freee (receipts) connection. Connects the workspace's
 * freee REST account so agents can upload receipts (領収書) via
 * `freee_receipt_upload` — the one thing the freee MCP can't do, and separate
 * from the freee MCP connection. freee redirects to /api/freee/oauth/callback,
 * so we open consent in a popup and refresh when it posts back.
 *
 * This used to live as its own Settings page; it now sits alongside the
 * installable CLI tools in the Agents → Integrations catalog so every
 * connectable service is in one place.
 */
export function FreeeIntegrationCard() {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const { data, tenantId, error, loading, refresh } = useRuntimeResource<FreeeStatus>(
    settingsKeys.runtime("freee-oauth"),
    async (id, signal) => {
      const r = await apiFetch(`/api/admin/tenants/${id}/freee-oauth`, { cache: "no-store", signal });
      if (!r.ok) {
        const body = (await r.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `HTTP ${r.status}`);
      }
      return (await r.json()) as FreeeStatus;
    },
  );

  const connected = data?.status === "active";
  const [busy, setBusy] = React.useState(false);
  const [opError, setOpError] = React.useState<string | null>(null);

  // The sign-in window reports back when consent finishes (`popup-result.ts`).
  React.useEffect(() => onOAuthPopupResult("funfo:freee-oauth", () => void refresh()), [refresh]);

  const onConnect = async () => {
    if (!tenantId) return;
    setBusy(true);
    setOpError(null);
    try {
      const r = await apiFetch(`/api/admin/tenants/${tenantId}/freee-oauth`, { method: "POST" });
      if (!r.ok) {
        const body = (await r.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `HTTP ${r.status}`);
      }
      const { authUrl } = (await r.json()) as { authUrl: string };
      // NO `noopener`/`noreferrer`: the callback page notifies us via
      // `window.opener.postMessage` (listener above), which those flags would
      // sever — the card would then stay "disconnected" until a manual reload.
      window.open(authUrl, "_blank");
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
      const r = await apiFetch(`/api/admin/tenants/${tenantId}/freee-oauth`, { method: "DELETE" });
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
    ? { tone: "success", label: data?.accountEmail ? t("Connected") + ` · ${data.accountEmail}` : t("Connected") }
    : data?.status === "error"
      ? { tone: "warning", label: data.error ? t("Needs reconnect") + ` · ${data.error}` : t("Needs reconnect") }
      : data?.status === "pending"
        ? { tone: "info", label: t("Connecting…") }
        : { tone: "muted", label: t("Not connected") };

  return (
    <div className="group relative flex h-full flex-col rounded-xl border bg-card p-4 transition-colors hover:border-foreground/20 hover:shadow-sm">
      <div className="flex items-start gap-3">
        <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-sky-500/10 text-sky-600 dark:text-sky-400">
          <Receipt className="size-5" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h3 className="truncate text-sm font-semibold tracking-tight">
              {t("freee (receipts)")}
            </h3>
            <Badge
              variant="outline"
              className="shrink-0 text-[9px] font-medium uppercase tracking-wide text-muted-foreground"
            >
              {t("Integration")}
            </Badge>
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">{t("Accounting")}</p>
        </div>
      </div>

      <p className="mt-3 line-clamp-2 flex-1 text-xs leading-5 text-muted-foreground">
        {t("Connect freee so agents can upload receipts (領収書). This is separate from the freee MCP, which handles data.")}
      </p>

      {error || opError ? (
        <p className="mt-2 line-clamp-2 text-[11px] text-rose-700 dark:text-rose-300">
          {error ?? opError}
        </p>
      ) : null}

      <div className="mt-4 flex items-center justify-between gap-3">
        {loading && !data ? (
          <Skeleton className="h-4 w-24" />
        ) : (
          <StatusDot tone={status.tone} label={status.label} />
        )}
        {connected ? (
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
        ) : (
          <Button
            size="sm"
            onClick={() => void onConnect()}
            disabled={busy || !tenantId}
            className="gap-1.5"
          >
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : <ExternalLink className="size-3.5" />}
            {data?.status === "error" ? t("Reconnect") : t("Connect")}
          </Button>
        )}
      </div>
    </div>
  );
}
