"use client";

import * as React from "react";
import { ChevronRight, KeyRound, Loader2, MessageCircle, Trash2 } from "lucide-react";

import { StatusDot, type StatusTone } from "@/components/integrations/integration-status";
import { buildModuleUrl, updateShellUrl } from "@/components/shell/navigation";
import { useRuntimeResource } from "@/components/settings/use-runtime-resource";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { settingsKeys } from "@/lib/query/keys";

/**
 * Per-agent Meta Ads connection card (Connections tab / agent hub / in-chat
 * card): the credential-paste lane for Facebook and Instagram ads. The person
 * pastes one access token from their own Meta app; connect tries it on Meta's
 * own ads server and saves it only when Meta takes it
 * (src/lib/connections/meta-ads-auth.ts).
 *
 * Adding the ads use case to a Meta app and making a system user is the
 * agent's job to explain, one step per message in chat (the runtime's
 * `meta-ads-setup` skill), so the card's own steps stay folded away. On the
 * agent's page the card offers to start that chat; in a chat it is the
 * walkthrough's last step, and in web chat a failed connect can be handed to
 * the agent, which can't see the card's error otherwise.
 */

export type MetaAdsAuthStatusPayload = {
  status: "active" | "error" | "disconnected";
  source: "agent" | null;
  keyHint: string | null;
  /** Reports only, or reports and changes; null when unknown. */
  access: "read" | "manage" | null;
  /** When the token stops working (ISO); null = it doesn't expire, or Meta didn't say. */
  expiresAt: string | null;
  neverExpires: boolean;
  toolCount: number | null;
  updatedAt: string | null;
  error: string | null;
  canManage?: boolean;
  shared?: boolean;
  ownerOnly?: boolean;
};

export function MetaAdsAuthConnectCard({
  agentSlug,
  variant = "card",
  surface = "page",
  onAskAgent,
}: {
  agentSlug: string;
  /** `row` = chrome-less body for a ConnectionsChecklist row (no header/status dot). */
  variant?: "card" | "row";
  /**
   * `chat` = under the agent's own reply, where the agent walks the person
   * through the setup; `page` = the agent's page, which offers that chat.
   */
  surface?: "page" | "chat";
  /** Sends a message into this chat (web chat only: a group card sends once). */
  onAskAgent?: ((message: string) => void) | null;
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const workspaceSlug = useWorkspaceSlug();

  // Query key matches the checklist row's `useConnectionLaneStatuses`, so the
  // row and this embedded card ride ONE fetch and one post-connect refresh.
  const { data, tenantId, error, loading, refresh, setData } =
    useRuntimeResource<MetaAdsAuthStatusPayload | null>(
      settingsKeys.runtime(`connections:meta-ads:${agentSlug}`),
      React.useCallback(
        async (id: string, signal: AbortSignal) => {
          const r = await apiFetch(
            `/api/admin/tenants/${id}/connections/meta-ads?agent=${encodeURIComponent(agentSlug)}`,
            { cache: "no-store", signal },
          );
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return (await r.json()) as MetaAdsAuthStatusPayload;
        },
        [apiFetch, agentSlug],
      ),
    );

  const [token, setToken] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [opError, setOpError] = React.useState<string | null>(null);

  const expired = data?.status === "error";
  // A saved token, working or expired: the card offers to replace or remove it.
  const saved = data?.status === "active" || expired;
  const canManage = data?.canManage !== false;
  const canSubmit = Boolean(token.trim());

  const onConnect = async () => {
    if (!tenantId || !canSubmit) return;
    setBusy(true);
    setOpError(null);
    try {
      const r = await apiFetch(`/api/admin/tenants/${tenantId}/connections/meta-ads`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ agentSlug, token: token.trim() }),
      });
      const body = (await r.json().catch(() => ({}))) as MetaAdsAuthStatusPayload & { error?: string };
      if (!r.ok) throw new Error(body.error ?? `HTTP ${r.status}`);
      setData(body);
      setToken("");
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
        `/api/admin/tenants/${tenantId}/connections/meta-ads?agent=${encodeURIComponent(agentSlug)}`,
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

  const status: { tone: StatusTone; label: string } = expired
    ? { tone: "warning", label: t("The Meta Ads token has expired — replace it") }
    : saved
      ? { tone: "success", label: t("Connected to Meta Ads") }
      : { tone: "warning", label: t("Not connected — this agent can't work on Meta ads yet") };

  // The agent's chat, with the ask typed in (the person presses send).
  const openGuidedSetup = () => {
    const params = new URLSearchParams({
      agent: agentSlug,
      q: t("Please walk me through connecting Meta Ads, one step at a time."),
    });
    updateShellUrl(`${buildModuleUrl(workspaceSlug, "chat", "Direct messages")}?${params}`);
  };
  const guidedSetup =
    surface === "page" && !saved && canManage ? (
      <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/20 p-2.5">
        <p className="min-w-0 flex-1 text-[11px] leading-4 text-muted-foreground">
          {t(
            "New to Meta apps? The agent walks you through the setup in chat, one step at a time, and this card is the last step.",
          )}
        </p>
        <Button size="sm" variant="outline" className="gap-1.5" onClick={openGuidedSetup}>
          <MessageCircle className="size-3.5" />
          {t("Set it up in chat")}
        </Button>
      </div>
    ) : null;
  const intro = (
    <div className="space-y-2.5">
      <p className="text-xs leading-5 text-muted-foreground">
        {t(
          "This agent works on your Facebook and Instagram ads through Meta's own ads tools, with a token from your own Meta app. It never drives Ads Manager in a browser.",
        )}
      </p>
      {guidedSetup}
      <details className="group text-[11px] leading-4 text-muted-foreground">
        <summary className="flex cursor-pointer list-none items-center gap-1 font-medium text-foreground/70 hover:text-foreground [&::-webkit-details-marker]:hidden">
          <ChevronRight className="size-3 shrink-0 transition-transform group-open:rotate-90" />
          {t("Setup steps")}
        </summary>
        <ol className="mt-1.5 list-decimal space-y-1 pl-4">
          <li>
            {t(
              "Sign in at developers.facebook.com as an admin of the business that owns the ad account. Create an app, or open one you have, and add the use case \"Create and manage ads with ads MCP server\".",
            )}
          </li>
          <li>
            {t(
              "On that use case, add the permissions ads_mcp_management and ads_read. Add ads_management too if the agent should make the changes you agree to.",
            )}
          </li>
          <li>
            {t(
              "In Meta Business Suite, open Settings → Users → System users and add one with the Employee role. Meta's ads tools refuse a system user with the Admin role. Assign it the ad accounts the agent should work on.",
            )}
          </li>
          <li>
            {t(
              "Select the system user and press Generate token: choose your app, an expiry of Never, and the same permissions. Paste the token below, never into a chat message.",
            )}
          </li>
        </ol>
      </details>
    </div>
  );
  const scopeNote = (
    <p className="text-[11px] leading-4 text-muted-foreground">
      {saved
        ? t(
            "The token is stored encrypted on this agent computer, for this agent alone. The agent reads reports freely and makes a change only after a member agrees to it in chat. Removing the connection here stops this agent; to end the token itself, press Revoke tokens on the system user in Meta Business Suite.",
          )
        : t(
            "Each agent connects its own token — agents never share one, and there is no agent computer-wide Meta Ads connection.",
          )}
    </p>
  );
  const expiryLine = data?.neverExpires
    ? t("This token doesn't expire.")
    : data?.expiresAt
      ? t("This token stops working on {date}. A system user's token with an expiry of Never doesn't.", {
          date: new Date(data.expiresAt).toLocaleDateString(),
        })
      : null;
  const connectedInfo = saved ? (
    <div className="space-y-1 rounded-lg border bg-muted/20 p-3 text-xs">
      {data?.access ? (
        <p className="text-muted-foreground">
          {data.access === "manage"
            ? t("Access: reports and changes — the agent asks in chat before it changes anything.")
            : t("Access: reports only — to turn changes on, generate a token with ads_management and replace this one.")}
        </p>
      ) : null}
      {expiryLine ? <p className="text-muted-foreground">{expiryLine}</p> : null}
      {typeof data?.toolCount === "number" ? (
        <p className="text-muted-foreground">
          {t("Meta offered {count} tools when this token was connected.", { count: data.toolCount })}
        </p>
      ) : null}
    </div>
  ) : null;
  const form = canManage ? (
    <Input
      value={token}
      onChange={(event) => setToken(event.target.value)}
      placeholder={saved ? t("New access token") : t("Access token")}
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
  // A connect Meta refused: the agent can't see the card, so in web chat one
  // press hands it the error (no secrets in it) to explain the fix.
  const askAboutError =
    opError && onAskAgent && surface === "chat" ? (
      <Button
        size="sm"
        variant="outline"
        className="h-7 gap-1.5 text-[11px]"
        onClick={() => onAskAgent(t("The Meta Ads card says: {error} What should I do?", { error: opError }))}
      >
        <MessageCircle className="size-3.5" />
        {t("Ask the agent about this")}
      </Button>
    ) : null;
  const shownError = error ?? opError ?? (expired ? data?.error : null);
  const errorText = shownError ? (
    <div className="space-y-1.5">
      <p className="line-clamp-5 text-[11px] text-rose-700 dark:text-rose-300">{t(shownError)}</p>
      {askAboutError}
    </div>
  ) : null;
  const connectAction = canManage ? (
    <Button size="sm" onClick={() => void onConnect()} disabled={busy || !tenantId || !canSubmit} className="gap-1.5">
      {busy ? <Loader2 className="size-3.5 animate-spin" /> : <KeyRound className="size-3.5" />}
      {busy ? t("Checking with Meta…") : saved ? t("Replace token") : t("Connect Meta Ads")}
    </Button>
  ) : null;
  const removeAction =
    saved && canManage ? (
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
          <img src="/logo/meta.svg" alt="" className="size-6" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h3 className="truncate text-sm font-semibold tracking-tight">Meta Ads</h3>
            <Badge
              variant="outline"
              className="shrink-0 text-[9px] font-medium uppercase tracking-wide text-muted-foreground"
            >
              {t("Integration")}
            </Badge>
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">{t("Your own Meta app")}</p>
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
