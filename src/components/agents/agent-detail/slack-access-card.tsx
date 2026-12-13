"use client";

import * as React from "react";
import { ExternalLink, Loader2, Plug, Unplug } from "lucide-react";

import { SlackSetupForm } from "@/components/agents/agent-detail/slack-channel";
import type { SlackTokenScope } from "@/components/agents/agent-detail/use-agent-channels";
import { StatusDot, type StatusTone } from "@/components/integrations/integration-status";
import { useActiveWorkspace } from "@/components/settings/use-active-workspace";
import { useRuntimeResource } from "@/components/settings/use-runtime-resource";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { settingsKeys } from "@/lib/query/keys";

/**
 * The `slack` lane's connect card (Connections tab rows, the in-chat
 * `request_connection` card): signs THIS agent in to a person's own Slack, so
 * its slack_* tools search, read and post there as that person.
 *
 * Not the Slack channel card. That one puts the agent in Slack as a bot people
 * message; this one is an account the agent uses. Both mint an app in the
 * person's Slack with the same App Configuration token, so the first step —
 * pasting that token — is skipped whenever the agent (or the agent computer)
 * already has one, and the paste form here is the channel card's own.
 *
 * Flow: Connect → (token form, if Slack isn't set up for this agent yet) →
 * Slack opens in a new tab → the person approves → the runtime keeps the token
 * → the polled status flips to active, which the in-chat card turns into the
 * agent's `[Connected: Slack …]` turn.
 */

export type SlackAccessStatusPayload = {
  status: "disconnected" | "pending" | "active" | "error";
  configured?: boolean;
  configSource?: "agent" | "workspace" | null;
  workspaceConfigured?: boolean;
  registered?: boolean;
  appId?: string | null;
  userId?: string | null;
  userName?: string | null;
  teamName?: string | null;
  teamUrl?: string | null;
  missingScopes?: string[];
  /** The agent computer predates Slack access (runtime < 0.181.0). */
  unsupported?: boolean;
  error?: string | null;
  canManage?: boolean;
  shared?: boolean;
  ownerOnly?: boolean;
};

const POLL_INTERVAL_MS = 3_000;
/** ~3 min: long enough to sign in to Slack mid-flow. */
const POLL_MAX_TICKS = 60;

export function SlackAccessConnectCard({
  agentSlug,
  variant = "card",
}: {
  agentSlug: string;
  /** `row` = chrome-less body for a ConnectionsChecklist row or the in-chat card. */
  variant?: "card" | "row";
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const { activeRole } = useActiveWorkspace();

  // Same key as the checklist rows and the in-chat card, so all of them ride
  // one fetch and this card's polling flips every surface at once.
  const { data, tenantId, error, loading, refresh } =
    useRuntimeResource<SlackAccessStatusPayload | null>(
      settingsKeys.runtime(`connections:slack:${agentSlug}`),
      React.useCallback(
        async (id: string, signal: AbortSignal) => {
          const r = await apiFetch(
            `/api/admin/tenants/${id}/connections/slack?agent=${encodeURIComponent(agentSlug)}`,
            { cache: "no-store", signal },
          );
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return (await r.json()) as SlackAccessStatusPayload;
        },
        [apiFetch, agentSlug],
      ),
    );

  const [busy, setBusy] = React.useState(false);
  const [opError, setOpError] = React.useState<string | null>(null);
  const [showSetup, setShowSetup] = React.useState(false);
  const [authorizationUrl, setAuthorizationUrl] = React.useState<string | null>(null);
  const [polling, setPolling] = React.useState(false);
  const [timedOut, setTimedOut] = React.useState(false);

  const status = data?.status ?? null;
  const connected = status === "active";
  const canManage = data?.canManage !== false;
  const canSaveWorkspaceToken = activeRole === "owner" || activeRole === "admin";

  // Poll while the person is in Slack approving the install.
  React.useEffect(() => {
    if (!polling) return;
    let ticks = 0;
    const timer = window.setInterval(() => {
      ticks += 1;
      if (ticks > POLL_MAX_TICKS) {
        window.clearInterval(timer);
        setPolling(false);
        setTimedOut(true);
        return;
      }
      void refresh();
    }, POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [polling, refresh]);

  React.useEffect(() => {
    if (connected && polling) {
      setPolling(false);
      setAuthorizationUrl(null);
    }
  }, [connected, polling]);

  const startConnect = React.useCallback(async () => {
    if (!tenantId) return;
    setBusy(true);
    setOpError(null);
    setTimedOut(false);
    try {
      const r = await apiFetch(`/api/admin/tenants/${tenantId}/connections/slack`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ agentSlug, returnUrl: window.location.href }),
      });
      const body = (await r.json().catch(() => ({}))) as {
        authorizationUrl?: string;
        needsSetup?: boolean;
        error?: string;
      };
      if (!r.ok) throw new Error(body.error ?? `HTTP ${r.status}`);
      if (body.needsSetup) {
        // No App Configuration token for this agent yet — a setup step, not a
        // failure: the form below takes it and comes straight back here.
        setShowSetup(true);
        return;
      }
      if (!body.authorizationUrl) throw new Error(t("Slack didn't return an install link. Try again."));
      setAuthorizationUrl(body.authorizationUrl);
      window.open(body.authorizationUrl, "_blank", "noopener,noreferrer");
      setPolling(true);
    } catch (err) {
      setOpError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }, [apiFetch, agentSlug, t, tenantId]);

  const saveToken = React.useCallback(
    async (refreshToken: string, scope: SlackTokenScope) => {
      setBusy(true);
      setOpError(null);
      try {
        // The channel card's own routes: per agent, or the agent computer
        // default (owners/admins, Settings → Keychain).
        const r = await apiFetch(
          scope === "workspace"
            ? "/api/channels/slack-config"
            : `/api/agents/${encodeURIComponent(agentSlug)}/channels/slack-config`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ refreshToken }),
          },
        );
        const body = (await r.json().catch(() => ({}))) as { error?: string };
        if (!r.ok) throw new Error(body.error ?? `HTTP ${r.status}`);
        setShowSetup(false);
      } catch (err) {
        setOpError(err instanceof Error ? err.message : String(err));
        setBusy(false);
        return;
      }
      setBusy(false);
      await startConnect();
    },
    [apiFetch, agentSlug, startConnect],
  );

  const disconnect = React.useCallback(async () => {
    if (!tenantId) return;
    setBusy(true);
    setOpError(null);
    try {
      const r = await apiFetch(
        `/api/admin/tenants/${tenantId}/connections/slack?agent=${encodeURIComponent(agentSlug)}`,
        { method: "DELETE" },
      );
      const body = (await r.json().catch(() => ({}))) as { error?: string; revoked?: boolean };
      if (!r.ok) throw new Error(body.error ?? `HTTP ${r.status}`);
      if (body.revoked === false) {
        setOpError(
          t(
            "Disconnected. Slack couldn't be reached to sign the agent out there too — remove the app under your Slack account's connected apps if you want it gone.",
          ),
        );
      }
      await refresh();
    } catch (err) {
      setOpError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }, [apiFetch, agentSlug, refresh, t, tenantId]);

  const who = data?.userName?.trim() || null;
  const team = data?.teamName?.trim() || null;

  const statusLine: { tone: StatusTone; label: string } = connected
    ? {
        tone: "success",
        label: who && team ? t("Works in {team} as {name}", { team, name: who }) : t("Slack connected"),
      }
    : status === "error"
      ? { tone: "warning", label: t("Needs reconnect") }
      : { tone: "muted", label: t("Not connected") };

  const scopeNote = (
    <p className="text-[11px] leading-4 text-muted-foreground">
      {t(
        "Only the person who connects it can use it through this agent — in their own chats and tasks — because it can read their private messages.",
      )}
    </p>
  );

  const intro = (
    <p className="text-xs leading-5 text-muted-foreground">
      {connected
        ? t(
            "This agent searches and reads the channels, private channels and DMs the connected person can see, and posts as them — always after checking with you first.",
          )
        : t(
            "Connect the Slack account this agent should work as. It will be able to search and read what that person can see, and post as them after checking with you first. This is separate from adding the agent to Slack as a bot people can message.",
          )}
    </p>
  );

  const identity =
    connected && (who || team) ? (
      <div className="flex items-center justify-between gap-2 rounded-lg border bg-muted/20 px-3 py-2 text-xs">
        <span className="min-w-0 truncate">
          {who ? <span className="font-medium text-foreground/90">{who}</span> : null}
          {who && team ? <span className="text-muted-foreground"> · </span> : null}
          {team ? <span className="text-muted-foreground">{team}</span> : null}
        </span>
        {data?.teamUrl ? (
          <a
            href={data.teamUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
          >
            {t("Open Slack")}
            <ExternalLink className="size-3" />
          </a>
        ) : null}
      </div>
    ) : null;

  const errorText = data?.unsupported ? (
    <p className="text-[11px] leading-4 text-amber-700 dark:text-amber-400">{data.error}</p>
  ) : status === "error" && data?.error ? (
    <p className="text-[11px] leading-4 text-amber-700 dark:text-amber-400">{data.error}</p>
  ) : error || opError ? (
    <p className="line-clamp-3 text-[11px] text-rose-700 dark:text-rose-300">{opError ?? error}</p>
  ) : null;

  const permissionNote = !canManage ? (
    <p className="text-[11px] text-muted-foreground">
      {data?.ownerOnly
        ? t("Only the agent's owner can connect this agent.")
        : t("Only an agent computer owner/admin (or the agent's owner) can connect this agent.")}
    </p>
  ) : null;

  let body: React.ReactNode = null;
  if (canManage && !data?.unsupported) {
    if (showSetup) {
      body = (
        <SlackSetupForm
          busy={busy}
          allowWorkspaceSave={canSaveWorkspaceToken}
          onSubmit={(token, scope) => void saveToken(token, scope)}
          onCancel={() => setShowSetup(false)}
        />
      );
    } else if (polling || (timedOut && authorizationUrl)) {
      body = (
        <div className="space-y-2">
          {timedOut ? (
            <p className="text-xs leading-5 text-amber-600 dark:text-amber-500">
              {t("Still waiting — the install may not have been approved. Start over to try again.")}
            </p>
          ) : (
            <>
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Loader2 className="size-3.5 animate-spin" />
                {t("Waiting for you to approve the install in Slack…")}
              </p>
              <p className="text-[11px] leading-4 text-muted-foreground">
                {t("No Slack tab? Your browser may have blocked it — open it here.")}
              </p>
            </>
          )}
          <div className="flex flex-wrap gap-2">
            {authorizationUrl && !timedOut ? (
              <Button
                size="sm"
                variant="outline"
                nativeButton={false}
                render={<a href={authorizationUrl} target="_blank" rel="noopener noreferrer" />}
              >
                <ExternalLink className="size-3.5" />
                {t("Open Slack")}
              </Button>
            ) : (
              <Button size="sm" disabled={busy} onClick={() => void startConnect()}>
                {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Plug className="size-3.5" />}
                {t("Start over")}
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => {
                setPolling(false);
                setTimedOut(false);
                setAuthorizationUrl(null);
              }}
            >
              {t("Cancel")}
            </Button>
          </div>
        </div>
      );
    } else if (connected) {
      body = (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void startConnect()}>
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Plug className="size-3.5" />}
            {t("Reconnect")}
          </Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void disconnect()}>
            <Unplug className="size-3.5" />
            {t("Disconnect")}
          </Button>
        </div>
      );
    } else {
      body = (
        <div className="space-y-2">
          <ol className="list-decimal space-y-1 pl-4 text-[11px] leading-4 text-muted-foreground">
            {data?.configured === false ? (
              <li>{t("Give Agent OS a Slack App Configuration token (the card shows you how).")}</li>
            ) : null}
            <li>{t("Click Connect — Slack opens in a new tab.")}</li>
            <li>{t("Approve the access for your Slack account, then come back here.")}</li>
          </ol>
          {data?.configured && data.configSource === "workspace" ? (
            <p className="text-[11px] leading-4 text-muted-foreground">
              {t("Uses this agent computer's Slack token from Settings → Keychain.")}
            </p>
          ) : null}
          <Button size="sm" disabled={busy || !tenantId} onClick={() => void startConnect()} className="gap-1.5">
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Plug className="size-3.5" />}
            {status === "error" ? t("Reconnect Slack") : t("Connect Slack")}
          </Button>
        </div>
      );
    }
  }

  if (variant === "row") {
    return (
      <div className="max-w-prose space-y-3">
        {intro}
        {scopeNote}
        {identity}
        {errorText}
        {permissionNote}
        {body}
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col rounded-xl border bg-card p-4">
      <div className="flex items-start gap-3">
        <div className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-lg border bg-background">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo/slack.jpg" alt="" className="size-[18px] rounded-[3px] object-contain" />
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-sm font-semibold tracking-tight">Slack</h3>
          <p className="mt-1 text-[11px] text-muted-foreground">{t("Allow Slack access")}</p>
        </div>
      </div>
      <div className="mt-3 space-y-3">
        {intro}
        {scopeNote}
        {identity}
        {errorText}
        {permissionNote}
        {body}
      </div>
      <div className="mt-4">
        {loading && !data ? <Skeleton className="h-4 w-24" /> : <StatusDot tone={statusLine.tone} label={statusLine.label} />}
      </div>
    </div>
  );
}
