"use client";

import * as React from "react";
import { Check, Copy, ExternalLink, Loader2, LogIn, Trash2 } from "lucide-react";

import { StatusDot, type StatusTone } from "@/components/integrations/integration-status";
import { useRuntimeResource } from "@/components/settings/use-runtime-resource";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { onOAuthPopupResult } from "@/lib/oauth/popup-result";
import { settingsKeys } from "@/lib/query/keys";

/**
 * Per-agent Money Forward クラウド経費 card (Connections tab / agent hub /
 * in-chat card). Two steps in one card, because Cloud Expense registers API
 * apps inside the customer's own account: paste that app's Client ID + Secret,
 * then sign in with Money Forward in a popup
 * (src/lib/serverless/mf-expense-oauth.ts). Once the keys are saved, "Sign in
 * again" reuses them.
 */

export type MfExpenseStatusPayload = {
  status: "disconnected" | "pending" | "active" | "error";
  accountEmail: string | null;
  error: string | null;
  hasClient: boolean;
  clientIdHint: string | null;
  redirectUri: string;
  scopes: string[];
  canManage?: boolean;
  shared?: boolean;
  ownerOnly?: boolean;
};

const POPUP_MESSAGE_TYPE = "agent-os:mf-expense-oauth";
const CLOUD_EXPENSE_URL = "https://expense.moneyforward.com/";

function CopyValue({ value, label }: { value: string; label: string }) {
  const t = useT();
  const [copied, setCopied] = React.useState(false);
  const onCopy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard blocked: the value is selectable as text.
    }
  };
  return (
    <div className="flex items-center gap-1.5 rounded-md border bg-muted/30 px-2 py-1">
      <code className="min-w-0 flex-1 select-all break-all font-mono text-[11px] text-foreground/80">{value}</code>
      <button
        type="button"
        onClick={() => void onCopy()}
        aria-label={label}
        title={label}
        className="shrink-0 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
      >
        {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
        <span className="sr-only">{copied ? t("Copied") : label}</span>
      </button>
    </div>
  );
}

export function MfExpenseConnectCard({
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
  const { data, tenantId, error, loading, refresh } = useRuntimeResource<MfExpenseStatusPayload | null>(
    settingsKeys.runtime(`connections:mf-expense:${agentSlug}`),
    React.useCallback(
      async (id: string, signal: AbortSignal) => {
        const r = await apiFetch(
          `/api/admin/tenants/${id}/connections/mf-expense?agent=${encodeURIComponent(agentSlug)}`,
          { cache: "no-store", signal },
        );
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return (await r.json()) as MfExpenseStatusPayload;
      },
      [apiFetch, agentSlug],
    ),
  );

  const [clientId, setClientId] = React.useState("");
  const [clientSecret, setClientSecret] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [opError, setOpError] = React.useState<string | null>(null);

  // The sign-in window reports back when it finishes (`popup-result.ts`); also
  // refetch on focus for a sign-in finished in a tab this page didn't open.
  React.useEffect(() => {
    const stop = onOAuthPopupResult(POPUP_MESSAGE_TYPE, () => void refresh());
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    return () => {
      stop();
      window.removeEventListener("focus", onFocus);
    };
  }, [refresh]);

  const connected = data?.status === "active";
  const canManage = data?.canManage !== false;
  const hasClient = data?.hasClient === true;
  const pasted = Boolean(clientId.trim() || clientSecret.trim());
  const pastedBoth = Boolean(clientId.trim() && clientSecret.trim());
  const canSignIn = pasted ? pastedBoth : hasClient;

  const onSignIn = async () => {
    if (!tenantId || !canSignIn) return;
    // Open synchronously so popup blockers keep the window; navigate it once
    // the server hands back the consent URL. No `noopener`: the callback page
    // reports back through `window.opener.postMessage`.
    const popup = window.open("about:blank", "_blank");
    setBusy(true);
    setOpError(null);
    try {
      const r = await apiFetch(`/api/admin/tenants/${tenantId}/connections/mf-expense`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          agentSlug,
          ...(pasted ? { clientId: clientId.trim(), clientSecret: clientSecret.trim() } : {}),
        }),
      });
      const body = (await r.json().catch(() => ({}))) as { authUrl?: string; error?: string };
      if (!r.ok || !body.authUrl) throw new Error(body.error ?? `HTTP ${r.status}`);
      if (popup) popup.location.href = body.authUrl;
      else window.open(body.authUrl, "_blank");
      setClientId("");
      setClientSecret("");
      await refresh();
    } catch (err) {
      popup?.close();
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
        `/api/admin/tenants/${tenantId}/connections/mf-expense?agent=${encodeURIComponent(agentSlug)}`,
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
        label: data?.accountEmail
          ? t("Signed in as {name}", { name: data.accountEmail })
          : t("Connected to Cloud Expense"),
      }
    : data?.status === "error"
      ? { tone: "warning", label: t("Needs signing in again") }
      : { tone: "warning", label: t("Not connected — this agent can't work with Cloud Expense yet") };

  const setup = !connected ? (
    <div className="space-y-2.5">
      <p className="text-xs leading-5 text-muted-foreground">
        {t(
          "This agent works with Money Forward クラウド経費 through its official API, as the person who signs in: their expense lines and receipts, reports, and the approvals waiting for them. Cloud Expense keeps API apps inside your own account, so you register one first — it takes two minutes.",
        )}
      </p>
      <ol className="list-decimal space-y-1.5 pl-4 text-[11px] leading-4 text-muted-foreground">
        <li>
          {t("Sign in to Cloud Expense and open 個人設定 → 基本設定 → API連携（開発者向け）→ API連携はこちら.")}{" "}
          <a
            href={CLOUD_EXPENSE_URL}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-0.5 text-foreground/80 underline underline-offset-2"
          >
            {t("Open Cloud Expense")}
            <ExternalLink className="size-3" />
          </a>
        </li>
        <li className="space-y-1.5">
          <span>
            {t(
              "Create a new application named \"Agent OS\". Paste this as its Redirect URI, and tick these permissions:",
            )}
          </span>
          {data?.redirectUri ? <CopyValue value={data.redirectUri} label={t("Copy the Redirect URI")} /> : null}
          {data?.scopes?.length ? (
            <div className="flex flex-wrap gap-1">
              {data.scopes.map((scope) => (
                <code key={scope} className="rounded border bg-muted/30 px-1.5 py-0.5 font-mono text-[10.5px]">
                  {scope}
                </code>
              ))}
            </div>
          ) : null}
        </li>
        <li>
          {t(
            "Copy the app's Client ID and Client Secret below, then sign in with the Money Forward account whose expenses this agent should handle.",
          )}
        </li>
      </ol>
    </div>
  ) : null;

  const scopeNote = (
    <p className="text-[11px] leading-4 text-muted-foreground">
      {connected
        ? t(
            "The agent acts as the signed-in person, with their role in Cloud Expense: lists of the whole office and masters need an administrator. The agent follows your instructions and asks in chat when it needs confirmation. Removing the connection here signs the agent out and deletes the app's keys from Agent OS.",
          )
        : t(
            "Each agent connects on its own. The keys and the sign-in are stored encrypted for this agent alone, and the agent follows your instructions for changes in Cloud Expense.",
          )}
    </p>
  );

  const savedApp =
    hasClient && data?.clientIdHint ? (
      <p className="text-[11px] text-muted-foreground">
        {t("Saved app")}: <span className="font-mono text-foreground/80">{data.clientIdHint}</span>
      </p>
    ) : null;

  const inputClass = "h-8 font-mono text-xs";
  const form = canManage ? (
    <div className="grid gap-2 sm:grid-cols-2">
      <Input
        value={clientId}
        onChange={(event) => setClientId(event.target.value)}
        // "Client ID" / "Client Secret" stay in English in every locale: they
        // are the labels on the app's page in Cloud Expense.
        placeholder={hasClient ? t("New Client ID (optional)") : t("Paste the Client ID")}
        autoComplete="off"
        spellCheck={false}
        className={inputClass}
      />
      <Input
        value={clientSecret}
        onChange={(event) => setClientSecret(event.target.value)}
        placeholder={hasClient ? t("New Client Secret (optional)") : t("Paste the Client Secret")}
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
  const shownError = error ?? opError ?? (data?.status === "error" ? data.error : null);
  const errorText = shownError ? (
    <p className="line-clamp-4 text-[11px] text-rose-700 dark:text-rose-300">{shownError}</p>
  ) : null;

  const signInAction = canManage ? (
    <Button size="sm" onClick={() => void onSignIn()} disabled={busy || !tenantId || !canSignIn} className="gap-1.5">
      {busy ? <Loader2 className="size-3.5 animate-spin" /> : <LogIn className="size-3.5" />}
      {connected || data?.status === "error" ? t("Sign in again") : t("Sign in with Money Forward")}
    </Button>
  ) : null;
  const removeAction =
    (connected || hasClient) && canManage ? (
      <Button size="sm" variant="destructive" onClick={() => void onDisconnect()} disabled={busy} className="gap-1.5">
        {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
        {t("Remove connection")}
      </Button>
    ) : null;
  const actions =
    signInAction || removeAction ? (
      <div className="flex flex-wrap items-center gap-2">
        {signInAction}
        {removeAction}
      </div>
    ) : null;

  if (variant === "row") {
    return (
      <div className="max-w-prose space-y-3">
        {setup}
        {scopeNote}
        {savedApp}
        {connected ? null : form}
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
          <img src="/logo/moneyforward.png" alt="" className="size-6 object-contain" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h3 className="truncate text-sm font-semibold tracking-tight">{t("Money Forward クラウド経費")}</h3>
            <Badge
              variant="outline"
              className="shrink-0 text-[9px] font-medium uppercase tracking-wide text-muted-foreground"
            >
              {t("Integration")}
            </Badge>
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">{t("Your own API app + sign-in")}</p>
        </div>
      </div>

      {setup ? <div className="mt-3">{setup}</div> : null}
      <div className="mt-1.5">{scopeNote}</div>
      {savedApp ? <div className="mt-2">{savedApp}</div> : null}
      {form && !connected ? <div className="mt-3">{form}</div> : null}
      {permissionNote ? <div className="mt-2">{permissionNote}</div> : null}
      {errorText ? <div className="mt-2">{errorText}</div> : null}

      <div className="mt-4 flex items-center justify-between gap-3">
        {loading && !data ? <Skeleton className="h-4 w-24" /> : <StatusDot tone={status.tone} label={status.label} />}
        {actions}
      </div>
    </div>
  );
}
