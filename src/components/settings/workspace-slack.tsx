"use client";

import { ExternalLink, Loader2, MoreHorizontal, Pencil, ShieldAlert, Trash2 } from "lucide-react";
import * as React from "react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";

/**
 * Workspace-default Slack App-Configuration token — the Integrations item of
 * Settings → Keychain (formerly its own card).
 *
 * The supported shape is one token per agent, set on that agent's Channels tab.
 * This item is the deliberate exception: Slack issues App Configuration tokens
 * per Slack workspace, so generating a separate one per agent can be
 * impractical, and an owner/admin may prefer a single default that every agent
 * without its own token falls back to.
 *
 * The pane is blunt about what that costs, because the cost is real: the token
 * can rewrite and delete any app in the Slack workspace, so a shared one means
 * any agent's connect flow reaches every other agent's Slack app. It does NOT
 * risk the single-use rotation chain — the runtime serializes on the chain, not
 * the caller — so this is a blast-radius decision, not a correctness one.
 *
 * Split hook/detail like the API keys: `useWorkspaceSlackConfig` loads status
 * once in the page (the list row shows Set / Not set),
 * `WorkspaceSlackDetail` renders the right pane.
 */

const SLACK_APPS_URL = "https://api.slack.com/apps";

type WorkspaceSlackConfig = {
  configured: boolean;
  updatedAt: string | null;
};

export function useWorkspaceSlackConfig({ reloadKey = 0 }: { reloadKey?: number }) {
  const apiFetch = useWorkspaceApi();

  // `null` = unknown (agent computer asleep / too old to answer). Distinct from
  // "loaded, not configured" so the row never claims a configured workspace
  // has nothing set.
  const [config, setConfig] = React.useState<WorkspaceSlackConfig | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const load = React.useCallback(
    async (signal?: AbortSignal) => {
      try {
        const res = await apiFetch("/api/channels/slack-config", {
          cache: "no-store",
          signal,
        });
        if (!res.ok) return;
        const body = (await res.json()) as { config?: WorkspaceSlackConfig | null };
        setConfig(body.config ?? null);
      } catch {
        // asleep / offline — leave it unknown
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [apiFetch],
  );

  // `reloadKey` is the Keychain page's one Refresh button — a bump re-fetches
  // this item along with everything else.
  React.useEffect(() => {
    const ac = new AbortController();
    void load(ac.signal);
    return () => ac.abort();
  }, [load, reloadKey]);

  const save = React.useCallback(
    async (refreshToken: string) => {
      const token = refreshToken.trim();
      if (!token) return false;
      setBusy(true);
      setError(null);
      try {
        const res = await apiFetch("/api/channels/slack-config", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ refreshToken: token }),
        });
        const body = (await res.json().catch(() => null)) as
          | { config?: WorkspaceSlackConfig; error?: string }
          | null;
        if (!res.ok) throw new Error(body?.error ?? `Slack setup failed ${res.status}`);
        setConfig(body?.config ?? { configured: true, updatedAt: null });
        return true;
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [apiFetch],
  );

  const remove = React.useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch("/api/channels/slack-config", { method: "DELETE" });
      const body = (await res.json().catch(() => null)) as
        | { config?: WorkspaceSlackConfig; error?: string }
        | null;
      if (!res.ok) throw new Error(body?.error ?? `Slack setup removal failed ${res.status}`);
      setConfig(body?.config ?? { configured: false, updatedAt: null });
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      setBusy(false);
    }
  }, [apiFetch]);

  return { config, loading, busy, error, save, remove };
}

/** Detail pane for the keychain's workspace Slack token item. */
export function WorkspaceSlackDetail({
  slack,
  canEdit,
}: {
  slack: ReturnType<typeof useWorkspaceSlackConfig>;
  canEdit: boolean;
}) {
  const t = useT();
  const { config, loading, busy, error, save, remove } = slack;
  const [refreshToken, setRefreshToken] = React.useState("");
  const [editing, setEditing] = React.useState(false);

  const onSave = async () => {
    const ok = await save(refreshToken);
    // Single-use token: never leave it sitting in the DOM after a submit.
    setRefreshToken("");
    if (ok) setEditing(false);
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 basis-56 items-center gap-3">
          <div className="size-10 shrink-0 overflow-hidden rounded-lg bg-white p-1.5 ring-1 ring-border">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo/slack.jpg" alt="" className="size-full object-contain" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold tracking-tight">
              {t("Shared Slack setup")}
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">
              {t("Set up once so agents on this agent computer can create their own Slack apps.")}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {loading ? null : config?.configured ? (
            <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
              {t("Set")}
            </span>
          ) : config ? (
            <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
              {t("Not set")}
            </span>
          ) : null}
          {config?.configured && canEdit ? (
            <DropdownMenu>
              <DropdownMenuTrigger render={
                <Button size="icon-sm" variant="ghost" disabled={busy} aria-label={t("Slack setup options")} className="text-muted-foreground">
                  {busy ? <Loader2 className="size-4 animate-spin" /> : <MoreHorizontal className="size-4" />}
                </Button>
              } />
              <DropdownMenuContent align="end" className="w-44">
                <DropdownMenuItem onClick={() => setEditing(true)}>
                  <Pencil className="size-4" />
                  {t("Replace token")}
                </DropdownMenuItem>
                <DropdownMenuItem variant="destructive" onClick={() => void remove()} disabled={busy}>
                  <Trash2 className="size-4" />
                  {t("Remove")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </div>
      </div>

      <p className="text-xs leading-relaxed text-muted-foreground">
        {t("Connect each agent from its Channels tab. An agent's own token takes priority over this shared token.")}
      </p>

      <div className="flex items-start gap-2 rounded-lg bg-amber-500/5 p-3">
        <ShieldAlert className="mt-0.5 size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
        <p className="text-xs leading-relaxed text-muted-foreground">
          {t("This shared token can edit and delete all apps in the Slack workspace.")}
        </p>
      </div>

      {loading ? (
        <Skeleton className="h-9 w-full max-w-md" />
      ) : canEdit && (!config?.configured || editing) ? (
        <div className="space-y-3">
          <div className="space-y-2">
            <h3 className="text-xs font-medium">
              {t("How to get a token")}
            </h3>
            <ol className="list-decimal space-y-2 pl-5 text-xs leading-relaxed text-muted-foreground">
              <li>
                <a
                  href={SLACK_APPS_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 underline underline-offset-2 hover:text-foreground"
                >
                  {t("Open Slack app settings")}
                  <ExternalLink className="size-3" />
                </a>
              </li>
              <li>
                {t('Under "Your App Configuration Tokens", select your Slack workspace and click Generate.')}
              </li>
              <li>
                {t("Copy the Refresh Token (xoxe-1-…). Use a newly generated token each time.")}
              </li>
            </ol>
          </div>
          <div className="space-y-2">
            <label htmlFor="shared-slack-token" className="text-xs font-medium">
              {t("Refresh token")}
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                id="shared-slack-token"
                type="password"
                autoComplete="off"
                spellCheck={false}
                placeholder="xoxe-1-…"
                value={refreshToken}
                disabled={busy}
                onChange={(event) => setRefreshToken(event.target.value)}
                className="min-w-0 flex-1 basis-56"
              />
              <Button size="sm" disabled={busy || !refreshToken.trim()} onClick={() => void onSave()}>
                {busy ? <Loader2 className="mr-1 size-3.5 animate-spin" /> : null}
                {config?.configured ? t("Replace token") : t("Save token")}
              </Button>
              {config?.configured ? (
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => {
                  setRefreshToken("");
                  setEditing(false);
                }}>
                  {t("Cancel")}
                </Button>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
    </div>
  );
}
