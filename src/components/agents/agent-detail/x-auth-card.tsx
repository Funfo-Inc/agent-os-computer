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
 * Per-agent X connection card (Connections tab / agent hub / in-chat card) —
 * the credential-paste lane for the agent's own X developer app. The four keys
 * ARE the account the agent posts as, so there is no agent computer-wide
 * fallback: without them the agent's X tools don't run, and the card says so.
 * Connect checks the keys with X before saving (src/lib/connections/x-auth.ts).
 */

export type XAuthStatusPayload = {
  status: "active" | "disconnected";
  source: "agent" | null;
  keyHint: string | null;
  accountHandle: string | null;
  /** Whether the keys may read and send DMs; null when X didn't say. */
  dmAccess: boolean | null;
  updatedAt: string | null;
  error: string | null;
  canManage?: boolean;
  shared?: boolean;
  ownerOnly?: boolean;
};

type Field = "apiKey" | "apiSecret" | "accessToken" | "accessTokenSecret";
const EMPTY: Record<Field, string> = { apiKey: "", apiSecret: "", accessToken: "", accessTokenSecret: "" };

export function XAuthConnectCard({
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
    useRuntimeResource<XAuthStatusPayload | null>(
      settingsKeys.runtime(`connections:x:${agentSlug}`),
      React.useCallback(
        async (id: string, signal: AbortSignal) => {
          const r = await apiFetch(
            `/api/admin/tenants/${id}/connections/x?agent=${encodeURIComponent(agentSlug)}`,
            { cache: "no-store", signal },
          );
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return (await r.json()) as XAuthStatusPayload;
        },
        [apiFetch, agentSlug],
      ),
    );

  const [keys, setKeys] = React.useState<Record<Field, string>>(EMPTY);
  const [busy, setBusy] = React.useState(false);
  const [opError, setOpError] = React.useState<string | null>(null);

  const connected = data?.status === "active";
  const canManage = data?.canManage !== false;
  const canSubmit = (Object.keys(keys) as Field[]).every((field) => keys[field].trim());
  const setField = (field: Field) => (event: React.ChangeEvent<HTMLInputElement>) =>
    setKeys((current) => ({ ...current, [field]: event.target.value }));

  const onConnect = async () => {
    if (!tenantId || !canSubmit) return;
    setBusy(true);
    setOpError(null);
    try {
      const r = await apiFetch(`/api/admin/tenants/${tenantId}/connections/x`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          agentSlug,
          apiKey: keys.apiKey.trim(),
          apiSecret: keys.apiSecret.trim(),
          accessToken: keys.accessToken.trim(),
          accessTokenSecret: keys.accessTokenSecret.trim(),
        }),
      });
      const body = (await r.json().catch(() => ({}))) as XAuthStatusPayload & { error?: string };
      if (!r.ok) throw new Error(body.error ?? `HTTP ${r.status}`);
      setData(body);
      setKeys(EMPTY);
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
        `/api/admin/tenants/${tenantId}/connections/x?agent=${encodeURIComponent(agentSlug)}`,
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
        label: data?.accountHandle
          ? t("Posting as {handle}", { handle: data.accountHandle })
          : t("Connected to X"),
      }
    : { tone: "warning", label: t("Not connected — this agent can't post on X yet") };

  const intro = (
    <div className="space-y-2.5">
      <p className="text-xs leading-5 text-muted-foreground">
        {t(
          "This agent posts through your own X developer app, never by driving x.com in a browser — X suspends accounts it catches doing that. X bills the developer account per request: about $0.015 a post, $0.010 for a reply to a mention, and $0.20 for a post with a link.",
        )}
      </p>
      <ol className="list-decimal space-y-1 pl-4 text-[11px] leading-4 text-muted-foreground">
        <li>
          {t(
            "Sign in at console.x.com as the account this agent will post as, and accept the Developer Agreement.",
          )}
        </li>
        <li>
          {t(
            "Verify a phone number and buy credits. Set a spending limit, so the agent stops at the cap.",
          )}
        </li>
        <li>
          {t(
            "Create a new app and open its user authentication settings. Set the permissions to \"Read and write\" — or \"Read, write and Direct Messages\" if this agent should also read and answer DMs. The callback and website URLs aren't used here; your website's address is fine for both.",
          )}
        </li>
        <li>
          {t(
            "Under Keys and tokens → OAuth 1.0 keys, copy the Consumer Key and Secret, then generate the Access Token and Secret — after the permission change, or they stay read-only. Not the OAuth 2.0 Client ID or tokens. Paste all four below, never into a chat message.",
          )}
        </li>
      </ol>
    </div>
  );
  const scopeNote = (
    <p className="text-[11px] leading-4 text-muted-foreground">
      {connected
        ? t(
            "The keys are stored encrypted on this agent computer, for this agent alone. The agent follows your instructions for posts, DMs and deletions, and anyone who can chat with this agent can ask it about the account's DMs. Removing the keys here stops this agent; to revoke them, regenerate them at console.x.com.",
          )
        : t(
            "Each agent connects its own X account — agents never share keys, and there is no agent computer-wide key for X.",
          )}
    </p>
  );
  const connectedInfo =
    connected && data?.keyHint ? (
      <div className="space-y-1 rounded-lg border bg-muted/20 p-3 text-xs">
        <p className="text-muted-foreground">
          {t("Account")}:{" "}
          <span className="font-mono text-foreground/80">{data.keyHint}</span>
        </p>
        {data.dmAccess !== null ? (
          <p className="text-muted-foreground">
            {data.dmAccess
              ? t("Direct messages: on — this agent can read the account's DMs and answer them, with approval.")
              : t("Direct messages: off — to turn them on, switch the app to \"Read, write and Direct Messages\", generate a new Access Token and Secret, and replace the keys.")}
          </p>
        ) : null}
      </div>
    ) : null;
  const inputClass = "h-8 font-mono text-xs";
  const form = canManage ? (
    <div className="grid gap-2 sm:grid-cols-2">
      <Input
        value={keys.apiKey}
        onChange={setField("apiKey")}
        placeholder={connected ? t("New Consumer Key") : t("Consumer Key (API Key)")}
        autoComplete="off"
        spellCheck={false}
        className={inputClass}
      />
      <Input
        value={keys.apiSecret}
        onChange={setField("apiSecret")}
        placeholder={t("Consumer Secret (API Key Secret)")}
        type="password"
        autoComplete="off"
        className={inputClass}
      />
      <Input
        value={keys.accessToken}
        onChange={setField("accessToken")}
        placeholder={t("Access Token (1234…-…)")}
        autoComplete="off"
        spellCheck={false}
        className={inputClass}
      />
      <Input
        value={keys.accessTokenSecret}
        onChange={setField("accessTokenSecret")}
        placeholder={t("Access Token Secret")}
        type="password"
        autoComplete="off"
        className={inputClass}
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
      <p className="line-clamp-4 text-[11px] text-rose-700 dark:text-rose-300">{error ?? opError}</p>
    ) : null;
  const connectAction = canManage ? (
    <Button
      size="sm"
      onClick={() => void onConnect()}
      disabled={busy || !tenantId || !canSubmit}
      className="gap-1.5"
    >
      {busy ? <Loader2 className="size-3.5 animate-spin" /> : <KeyRound className="size-3.5" />}
      {busy ? t("Checking with X…") : connected ? t("Replace keys") : t("Connect X")}
    </Button>
  ) : null;
  const removeAction =
    connected && canManage ? (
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
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo/x.svg" alt="" className="size-6" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h3 className="truncate text-sm font-semibold tracking-tight">X</h3>
            <Badge
              variant="outline"
              className="shrink-0 text-[9px] font-medium uppercase tracking-wide text-muted-foreground"
            >
              {t("Integration")}
            </Badge>
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">{t("Developer app keys")}</p>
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
