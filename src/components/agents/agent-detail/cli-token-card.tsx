"use client";

import * as React from "react";
import { ExternalLink, KeyRound, Loader2, Trash2 } from "lucide-react";

import { useRuntimeResource } from "@/components/settings/use-runtime-resource";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { CLI_TOKEN_LANES, type CliTokenLaneId } from "@/lib/connections/cli-token-auth-parse";
import { useT } from "@/lib/i18n";
import { settingsKeys } from "@/lib/query/keys";

/**
 * Per-agent token card for the CLIs that sign in with one personal access
 * token — Supabase, Vercel and Cloudflare (lanes `supabase` / `vercel` /
 * `cloudflare`). The single-field
 * sibling of the AWS card: the token is an IDENTITY (which organizations,
 * teams and projects the agent reaches), so each agent connects its own, and
 * the agent computer-wide Keychain token is the fallback — "not connected"
 * here is a working state when that fallback is set.
 *
 * Rendered only as a ConnectionsChecklist row body (the row and the in-chat
 * connect card carry the header and status), like the other paste lanes.
 */

export type CliTokenStatusPayload = {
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

/** How each lane's token is made: the steps differ, everything else is shared copy. */
const TOKEN_STEPS: Record<CliTokenLaneId, { intro: string; steps: string[]; placeholder: string }> = {
  supabase: {
    intro:
      "The token decides which Supabase organizations and projects this agent works in, with your access in them.",
    steps: [
      "In the Supabase dashboard, open Account → Access Tokens and generate a token named after this agent.",
      "Copy it right away — Supabase shows it only once — and paste it below, never into a chat message.",
    ],
    placeholder: "Paste the sbp_… token",
  },
  vercel: {
    intro:
      "The token decides which Vercel account and teams this agent works in, with your access in them.",
    steps: [
      "On vercel.com, open Account Settings → Tokens and create a token named after this agent, with an expiry. For Scope, pick the team and All Projects — a token for a single project can only read, not deploy.",
      "Copy it right away — Vercel shows it only once — and paste it below, never into a chat message.",
    ],
    placeholder: "Paste the Vercel token",
  },
  cloudflare: {
    intro:
      "The token decides which Cloudflare account and Workers this agent works with, with the permissions you give it.",
    steps: [
      "In the Cloudflare dashboard, open My Profile → API Tokens and create a token from the Edit Cloudflare Workers template, named after this agent. Under Account Resources, pick the one account your site is in, and give the token an expiry.",
      "Copy it right away — Cloudflare shows it only once — and paste it below, never into a chat message.",
    ],
    placeholder: "Paste the Cloudflare API token",
  },
};

export function CliTokenConnectCard({
  lane,
  agentSlug,
}: {
  lane: CliTokenLaneId;
  agentSlug: string;
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const spec = CLI_TOKEN_LANES[lane];
  const copy = TOKEN_STEPS[lane];

  // Query key matches the checklist row's `useConnectionLaneStatuses`, so the
  // row and this card ride ONE fetch and one post-connect refresh.
  const { data, tenantId, error, refresh, setData } =
    useRuntimeResource<CliTokenStatusPayload | null>(
      settingsKeys.runtime(`connections:${lane}:${agentSlug}`),
      React.useCallback(
        async (id: string, signal: AbortSignal) => {
          const r = await apiFetch(
            `/api/admin/tenants/${id}/connections/${lane}?agent=${encodeURIComponent(agentSlug)}`,
            { cache: "no-store", signal },
          );
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return (await r.json()) as CliTokenStatusPayload;
        },
        [apiFetch, agentSlug, lane],
      ),
    );

  const [token, setToken] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [opError, setOpError] = React.useState<string | null>(null);

  const hasOwnToken = data?.source === "agent";
  const usingWorkspaceToken = data?.source === "workspace";
  const canManage = data?.canManage !== false;
  const vars = { brand: spec.brand, key: spec.secretKey };

  const onConnect = async () => {
    if (!tenantId || !token.trim()) return;
    setBusy(true);
    setOpError(null);
    try {
      const r = await apiFetch(`/api/admin/tenants/${tenantId}/connections/${lane}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ agentSlug, token: token.trim() }),
      });
      const body = (await r.json().catch(() => ({}))) as
        | (CliTokenStatusPayload & { error?: string })
        | { error?: string };
      if (!r.ok) throw new Error((body as { error?: string }).error ?? `HTTP ${r.status}`);
      setData(body as CliTokenStatusPayload);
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
        `/api/admin/tenants/${tenantId}/connections/${lane}?agent=${encodeURIComponent(agentSlug)}`,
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

  return (
    <div className="max-w-prose space-y-3">
      <div className="space-y-2">
        <p className="text-xs leading-5 text-muted-foreground">{t(copy.intro)}</p>
        <ol className="list-decimal space-y-1 pl-4 text-[11px] leading-4 text-muted-foreground">
          {copy.steps.map((step) => (
            <li key={step}>{t(step)}</li>
          ))}
        </ol>
        <a
          href={spec.tokenUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 text-[11px] font-medium text-foreground/80 underline-offset-2 hover:underline"
        >
          {t("Open {brand} tokens", vars)}
          <ExternalLink className="size-3" />
        </a>
      </div>
      <p className="text-[11px] leading-4 text-muted-foreground">
        {hasOwnToken
          ? t(
              "The token is stored encrypted on this agent computer, scoped to this agent alone. Removing it here stops this agent using it; to revoke the token itself, delete it in your {brand} account.",
              vars,
            )
          : usingWorkspaceToken
            ? t(
                "This agent currently uses the agent computer-wide {brand} token (Settings → Keychain, {key}), shared with every other agent that uses it.",
                vars,
              )
            : t(
                "No {brand} token is set for this agent or for the agent computer, so its {brand} commands will fail. Paste a token here, or set the agent computer-wide {key} under Settings → Keychain.",
                vars,
              )}
      </p>
      {hasOwnToken && data?.keyHint ? (
        <div className="rounded-lg border bg-muted/20 p-3 text-xs">
          <p className="text-muted-foreground">
            {t("Token")}: <span className="font-mono text-foreground/80">{data.keyHint}</span>
          </p>
        </div>
      ) : null}
      {canManage ? (
        <Input
          value={token}
          onChange={(e) => setToken(e.target.value)}
          placeholder={hasOwnToken ? t("Paste a new token to replace it") : t(copy.placeholder)}
          type="password"
          autoComplete="off"
          className="h-8 font-mono text-xs"
        />
      ) : (
        <p className="text-[11px] text-muted-foreground">
          {data?.ownerOnly
            ? t("Only the agent's owner can connect this agent.")
            : t("Only an agent computer owner/admin (or the agent's owner) can connect this agent.")}
        </p>
      )}
      {error || opError ? (
        <p className="line-clamp-3 text-[11px] text-rose-700 dark:text-rose-300">
          {error ?? opError}
        </p>
      ) : null}
      {canManage ? (
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            onClick={() => void onConnect()}
            disabled={busy || !tenantId || !token.trim()}
            className="gap-1.5"
          >
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : <KeyRound className="size-3.5" />}
            {busy ? t("Saving…") : hasOwnToken ? t("Replace token") : t("Connect this token")}
          </Button>
          {hasOwnToken ? (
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
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
