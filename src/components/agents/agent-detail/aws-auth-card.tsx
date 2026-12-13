"use client";

import * as React from "react";
import { Cloud, Loader2, Trash2 } from "lucide-react";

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
 * Per-agent AWS connection card (Connections tab / agent hub / in-chat card) —
 * the credential-paste sibling of the Salesforce card. The access key decides
 * which AWS account this agent reaches and with which permissions, so each
 * agent connects its own; without one it falls back to the workspace-wide
 * `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY`, and the card reports which key
 * is in play rather than treating the absence of an agent key as a fault.
 */

export type AwsAuthStatusPayload = {
  status: "active" | "disconnected";
  source: "agent" | "workspace" | null;
  keyHint: string | null;
  workspaceKeySet: boolean;
  regionSet: boolean;
  updatedAt: string | null;
  error: string | null;
  canManage?: boolean;
  shared?: boolean;
  ownerOnly?: boolean;
};

export function AwsAuthConnectCard({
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
    useRuntimeResource<AwsAuthStatusPayload | null>(
      settingsKeys.runtime(`connections:aws:${agentSlug}`),
      React.useCallback(
        async (id: string, signal: AbortSignal) => {
          const r = await apiFetch(
            `/api/admin/tenants/${id}/connections/aws?agent=${encodeURIComponent(agentSlug)}`,
            { cache: "no-store", signal },
          );
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return (await r.json()) as AwsAuthStatusPayload;
        },
        [apiFetch, agentSlug],
      ),
    );

  const [accessKeyId, setAccessKeyId] = React.useState("");
  const [secretAccessKey, setSecretAccessKey] = React.useState("");
  const [region, setRegion] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [opError, setOpError] = React.useState<string | null>(null);

  const hasOwnKey = data?.source === "agent";
  const usingWorkspaceKey = data?.source === "workspace";
  const canManage = data?.canManage !== false;
  const canSubmit = Boolean(accessKeyId.trim() && secretAccessKey.trim());

  const onConnect = async () => {
    if (!tenantId || !canSubmit) return;
    setBusy(true);
    setOpError(null);
    try {
      const r = await apiFetch(`/api/admin/tenants/${tenantId}/connections/aws`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          agentSlug,
          accessKeyId: accessKeyId.trim(),
          secretAccessKey: secretAccessKey.trim(),
          region: region.trim(),
        }),
      });
      const body = (await r.json().catch(() => ({}))) as
        | (AwsAuthStatusPayload & { error?: string })
        | { error?: string };
      if (!r.ok) throw new Error((body as { error?: string }).error ?? `HTTP ${r.status}`);
      setData(body as AwsAuthStatusPayload);
      setAccessKeyId("");
      setSecretAccessKey("");
      setRegion("");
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
        `/api/admin/tenants/${tenantId}/connections/aws?agent=${encodeURIComponent(agentSlug)}`,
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
          ? t("Using this agent's own access key") + ` · ${data.keyHint}`
          : t("Using this agent's own access key"),
      }
    : usingWorkspaceKey
      ? { tone: "success", label: t("Using the agent computer access key") }
      : { tone: "warning", label: t("No AWS access key — AWS commands won't run") };

  const intro = (
    <div className="space-y-2.5">
      <p className="text-xs leading-5 text-muted-foreground">
        {t(
          "The access key decides which AWS account this agent works in and what it is allowed to do there. Give it a key for a dedicated IAM user with only the permissions it needs — read-only unless you want it to change things.",
        )}
      </p>
      <ol className="list-decimal space-y-1 pl-4 text-[11px] leading-4 text-muted-foreground">
        <li>{t("In the AWS console, open IAM → Users and create a user for this agent.")}</li>
        <li>
          {t(
            "Attach only the policies it needs — for example ReadOnlyAccess, or ViewOnlyAccess for the narrowest view.",
          )}
        </li>
        <li>
          {t(
            "Under Security credentials, create an access key and paste both halves below — never into a chat message.",
          )}
        </li>
      </ol>
    </div>
  );
  const scopeNote = (
    <p className="text-[11px] leading-4 text-muted-foreground">
      {hasOwnKey
        ? t(
            "The key is stored encrypted on this agent computer, scoped to this agent alone. Removing it here stops this agent using it; to revoke the key itself, deactivate it in the IAM console.",
          )
        : usingWorkspaceKey
          ? t(
              "This agent currently uses the agent computer-wide AWS access key (Settings → Keychain), shared with every other agent that uses it.",
            )
          : t(
              "No AWS access key is set for this agent or for the agent computer, so its AWS commands will fail. Paste a key here, or set the agent computer-wide AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY under Settings → Keychain.",
            )}
    </p>
  );
  const connectedInfo =
    hasOwnKey && data?.keyHint ? (
      <div className="rounded-lg border bg-muted/20 p-3 text-xs">
        <p className="text-muted-foreground">
          {t("Access key ID")}:{" "}
          <span className="font-mono text-foreground/80">{data.keyHint}</span>
        </p>
      </div>
    ) : null;
  const form = canManage ? (
    <div className="space-y-2">
      <Input
        value={accessKeyId}
        onChange={(e) => setAccessKeyId(e.target.value)}
        placeholder={hasOwnKey ? t("New access key ID (AKIA…)") : t("Access key ID (AKIA…)")}
        autoComplete="off"
        spellCheck={false}
        className="h-8 font-mono text-xs"
      />
      <Input
        value={secretAccessKey}
        onChange={(e) => setSecretAccessKey(e.target.value)}
        placeholder={t("Secret access key")}
        type="password"
        autoComplete="off"
        className="h-8 font-mono text-xs"
      />
      <Input
        value={region}
        onChange={(e) => setRegion(e.target.value)}
        placeholder={t("Default region (optional, e.g. us-east-1)")}
        autoComplete="off"
        spellCheck={false}
        className="h-8 font-mono text-xs"
      />
    </div>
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
  const connectAction = canManage ? (
    <Button
      size="sm"
      onClick={() => void onConnect()}
      disabled={busy || !tenantId || !canSubmit}
      className="gap-1.5"
    >
      {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Cloud className="size-3.5" />}
      {busy ? t("Saving…") : hasOwnKey ? t("Replace access key") : t("Connect this key")}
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
            <h3 className="truncate text-sm font-semibold tracking-tight">AWS</h3>
            <Badge
              variant="outline"
              className="shrink-0 text-[9px] font-medium uppercase tracking-wide text-muted-foreground"
            >
              {t("Integration")}
            </Badge>
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">{t("Access key")}</p>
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
