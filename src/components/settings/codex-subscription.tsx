"use client";

import { SettingsSelect } from "@/components/settings/settings-page";

import * as React from "react";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Loader2,
  MoreHorizontal,
  Plug,
  Unplug,
} from "lucide-react";

import type { CodexSpecialistResult } from "@/components/connect/use-codex-connect";
import {
  ChatgptSubscriptionCard,
  CodexSpecialistNote,
} from "@/components/onboarding/owner-setup/chatgpt-subscription-card";
import { useActiveWorkspace } from "@/components/settings/use-active-workspace";
import { useRuntimeResource } from "@/components/settings/use-runtime-resource";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useWorkspaceApi, useWorkspacePath } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { API_KEY_MODEL_GROUPS } from "@/lib/models/model-catalog";
import { requiredKeyForModel } from "@/lib/models/provider-keys";
import { settingsKeys } from "@/lib/query/keys";
import { cn } from "@/lib/utils";

type CodexStatus = {
  status: "disconnected" | "pending" | "active" | "error";
  accountEmail: string | null;
  planType: string | null;
  error: string | null;
  // From the `?verify=1` live check: `checked` means the status was just
  // proven against OpenAI; `checkError` means OpenAI was unreachable and the
  // status shown is the last saved one.
  checked?: boolean;
  checkError?: string | null;
};

type MigrationResult = {
  migrated: number;
  total: number;
  failed: { slug: string; error: string }[];
};

type SpecialistResult = CodexSpecialistResult;

/**
 * The ChatGPT-subscription card of Settings → Providers (in Keychain before
 * that, and its own settings page before that). Connect a tenant's own
 * ChatGPT (Codex) subscription so agents can run on it (pick a `codex/*`
 * model). The whole flow stays in the browser: open the sign-in link,
 * approve, then paste back the URL the browser lands on (the manual
 * paste-code flow the Codex ecosystem uses — OpenAI's client only allows a
 * localhost redirect we can't catch here).
 *
 * Split hook/detail like the API keys: `useCodexSubscription` loads status
 * once in the page (the list row shows it), `CodexSubscriptionDetail`
 * renders the right pane. `reloadKey` is the page-level Refresh.
 *
 * The fetch runs with `?verify=1`: opening the keychain (or hitting Refresh)
 * live-checks that the stored grant can still mint an access token, so an
 * expired subscription flips to "Action needed" here instead of silently
 * failing the next agent run.
 */
export function useCodexSubscription({ reloadKey = 0 }: { reloadKey?: number }) {
  const apiFetch = useWorkspaceApi();
  // Members see the connection and fallback read-only — connect/disconnect
  // and saving the fallback are admin actions the API rejects anyway.
  const { activeRole } = useActiveWorkspace();
  const canEdit = activeRole === "owner" || activeRole === "admin";
  const { data, tenantId, error, refresh } = useRuntimeResource<CodexStatus>(
    settingsKeys.runtime("codex-oauth"),
    async (id, signal) => {
      const r = await apiFetch(`/api/admin/tenants/${id}/codex-oauth?verify=1`, { cache: "no-store", signal });
      if (!r.ok) {
        const body = (await r.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `HTTP ${r.status}`);
      }
      return (await r.json()) as CodexStatus;
    },
  );

  const lastReload = React.useRef(reloadKey);
  React.useEffect(() => {
    if (reloadKey === lastReload.current) return;
    lastReload.current = reloadKey;
    void refresh();
  }, [reloadKey, refresh]);

  return {
    data,
    tenantId,
    error,
    refresh,
    canEdit,
    connected: data?.status === "active",
    loading: data === null && !error,
  };
}

/** The list row's one-word status; StatusBadge is the colored twin. */
export function codexStatusLabel(
  status: CodexStatus["status"] | null,
  t: (key: string) => string,
): string {
  if (status === null) return t("Status unavailable");
  return {
    active: t("Connected"),
    pending: t("Finishing sign-in"),
    error: t("Action needed"),
    disconnected: t("Not connected"),
  }[status];
}

/**
 * The Providers page's ChatGPT-subscription card: the guided
 * connect card when disconnected (admins), the connected/manage view
 * otherwise, and the usage-limit fallback picker below.
 */
export function CodexSubscriptionDetail({
  sub,
}: {
  sub: ReturnType<typeof useCodexSubscription>;
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const workspacePath = useWorkspacePath();
  const { data, tenantId, error, refresh, canEdit, connected } = sub;

  const [busy, setBusy] = React.useState(false);
  const [opError, setOpError] = React.useState<string | null>(null);
  const [migrating, setMigrating] = React.useState(false);
  // Set when a connect (or retry) migrates the roster onto the subscription.
  // Null on a plain page load of an already-connected workspace — connecting is
  // what triggers the move, so there's no standing "switch agents" button.
  const [migration, setMigration] = React.useState<MigrationResult | null>(null);
  // Set by a connect alone: whether the Codex specialist was added with it.
  const [specialist, setSpecialist] = React.useState<SpecialistResult | null>(null);

  const onRetry = async () => {
    if (!tenantId || migrating) return;
    setMigrating(true);
    setOpError(null);
    try {
      const r = await apiFetch(`/api/admin/tenants/${tenantId}/agents/switch-to-codex`, {
        method: "POST",
      });
      if (!r.ok) {
        const body = (await r.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `HTTP ${r.status}`);
      }
      setMigration((await r.json()) as MigrationResult);
    } catch (err) {
      setOpError(err instanceof Error ? err.message : String(err));
    } finally {
      setMigrating(false);
    }
  };

  const onDisconnect = async () => {
    if (!tenantId) return;
    setBusy(true);
    setOpError(null);
    try {
      const r = await apiFetch(`/api/admin/tenants/${tenantId}/codex-oauth`, { method: "DELETE" });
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
    <div className="@container/subscription flex flex-col gap-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 basis-56 items-center gap-3">
          <div className="size-10 shrink-0 overflow-hidden rounded-lg bg-white p-1.5 ring-1 ring-border">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo/chatgpt.webp" alt="" className="size-full object-contain" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold tracking-tight">
              {t("ChatGPT subscription")}
            </h2>
            {connected ? (
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                <span className="break-all">{data?.accountEmail ?? t("ChatGPT account")}</span>
                {data?.planType ? (
                  <span className="rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-medium capitalize">
                    {data.planType}
                  </span>
                ) : null}
              </div>
            ) : (
              <p className="mt-1 text-xs text-muted-foreground">
                {t("Run agents with your ChatGPT plan.")}
              </p>
            )}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {data ? (
            connected && data.checked ? (
              <Tooltip>
                <TooltipTrigger render={<span tabIndex={0} className="inline-flex rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring" />}>
                  <StatusBadge status={data.status} />
                </TooltipTrigger>
                <TooltipContent>{t("Verified against ChatGPT just now.")}</TooltipContent>
              </Tooltip>
            ) : <StatusBadge status={data.status} />
          ) : null}
          {connected && canEdit ? (
            <DropdownMenu>
              <DropdownMenuTrigger render={
                <Button size="icon-sm" variant="ghost" disabled={busy} aria-label={t("Subscription options")} className="text-muted-foreground">
                  {busy ? <Loader2 className="size-4 animate-spin" /> : <MoreHorizontal className="size-4" />}
                </Button>
              } />
              <DropdownMenuContent align="end" className="w-40">
                <DropdownMenuItem variant="destructive" onClick={onDisconnect} disabled={busy}>
                  <Unplug className="size-4" />
                  {t("Disconnect")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </div>
      </div>

      {error ? (
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/5 p-3 text-sm">
          <span className="font-medium text-rose-700 dark:text-rose-300">{t("Failed to load:")}</span>{" "}
          <span className="text-muted-foreground">{error}</span>
        </div>
      ) : null}

      {opError ? (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-sm">
          <span className="font-medium text-amber-700 dark:text-amber-300">{opError}</span>
        </div>
      ) : null}

      {connected && data?.checkError ? (
        <div className="flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/5 p-3 text-xs text-amber-700 dark:text-amber-300">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
          <span>
            {t(
              "Couldn't reach ChatGPT to verify this connection just now — showing the last saved status.",
            )}
          </span>
        </div>
      ) : null}

      {data === null ? (
        error ? null : <Skeleton className="h-24 w-full" />
      ) : !connected && canEdit && tenantId ? (
        // Not connected yet: the same guided connect card the onboarding tour
        // uses (animated mock browser teaching the copy-URL step). On success
        // it hands back the roster-migration result and we swap to the
        // connected/manage view below.
        <div className="mx-auto w-full max-w-lg space-y-3">
          {data?.status === "error" && data.error ? (
            <div className="flex items-start gap-2 rounded-md border border-rose-500/30 bg-rose-500/5 p-3 text-xs text-rose-700 dark:text-rose-300">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
              <span>{data.error}</span>
            </div>
          ) : null}
          <ChatgptSubscriptionCard
            tenantId={tenantId}
            onConnected={(result, codexSpecialist) => {
              setMigration(result);
              setSpecialist(codexSpecialist);
              void refresh();
            }}
          />
        </div>
      ) : connected ? (
        <ConnectedView
          onRetry={onRetry}
          migrating={migrating}
          migration={migration}
          specialist={specialist}
        />
      ) : (
        <DisconnectedView
          status={data?.status ?? "disconnected"}
          error={data?.error ?? null}
        />
      )}

      {tenantId && data ? (
        <CodexFallbackSection tenantId={tenantId} connected={connected} canEdit={canEdit} />
      ) : null}
      {connected && canEdit ? (
        <a
          href={workspacePath("/audit/overview")}
          className="inline-flex w-fit items-center gap-1.5 rounded-sm text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
        >
          {t("View token usage")}
          <ArrowRight className="size-3.5" />
        </a>
      ) : null}
    </div>
  );
}

/**
 * Workspace-wide fallback model for `codex/*` agents. When the ChatGPT
 * subscription hits its usage limit, codex agents fail over to this API-key
 * model instead of stopping. Self-loads its own state and renders nothing when
 * the subscription is disconnected and no fallback is set (so it stays out of
 * the way until it's relevant).
 */
export function CodexFallbackSection({
  tenantId,
  connected,
  canEdit,
}: {
  tenantId: string;
  connected: boolean;
  canEdit: boolean;
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const [model, setModel] = React.useState<string>("");
  const [saved, setSaved] = React.useState<string>("");
  const [runtimeKeys, setRuntimeKeys] = React.useState<Set<string>>(new Set());
  const [loaded, setLoaded] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [fbRes, secretsRes] = await Promise.all([
          apiFetch(`/api/admin/tenants/${tenantId}/codex-fallback`, { cache: "no-store" }),
          apiFetch(`/api/admin/tenants/${tenantId}/runtime-secrets?namespace=llm`, {
            cache: "no-store",
          }),
        ]);
        const fb = fbRes.ok ? ((await fbRes.json()) as { model: string | null }) : { model: null };
        const keys = new Set<string>();
        if (secretsRes.ok) {
          const body = (await secretsRes.json()) as { secrets?: { key: string }[] };
          for (const s of body.secrets ?? []) keys.add(s.key);
        }
        if (!cancelled) {
          setModel(fb.model ?? "");
          setSaved(fb.model ?? "");
          setRuntimeKeys(keys);
          setLoaded(true);
        }
      } catch {
        if (!cancelled) setLoaded(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [apiFetch, tenantId]);

  const onSave = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await apiFetch(`/api/admin/tenants/${tenantId}/codex-fallback`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: model || null }),
      });
      if (!r.ok) {
        const body = (await r.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `HTTP ${r.status}`);
      }
      const body = (await r.json()) as { model: string | null };
      setModel(body.model ?? "");
      setSaved(body.model ?? "");
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  // Stay hidden until relevant: subscription connected, or a fallback is set.
  if (!loaded || (!connected && !saved)) return null;

  const requiredKey = requiredKeyForModel(model || null);
  const keyMissing = Boolean(model) && Boolean(requiredKey) && !runtimeKeys.has(requiredKey as string);
  const dirty = model !== saved;

  return (
    <div className="space-y-3 border-t pt-5">
      {!connected ? (
        <div className="flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/5 p-3 text-xs text-amber-700 dark:text-amber-300">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
          <span>
            {t(
              "The ChatGPT subscription is disconnected, so codex agents are running entirely on this fallback.",
            )}
          </span>
        </div>
      ) : null}
      <div className="flex flex-col gap-3 @lg/subscription:flex-row @lg/subscription:items-center @lg/subscription:justify-between">
        <label htmlFor="subscription-fallback" className="shrink-0 text-xs font-medium">
          {t("When the limit is reached")}
        </label>
        <div className="flex min-w-0 flex-1 items-center gap-2 @lg/subscription:max-w-80">
          <SettingsSelect id="subscription-fallback" label={t("When the limit is reached")}
            className="min-w-0 flex-1 @md/agent:min-w-0"
            value={model} onValueChange={setModel} disabled={busy || !canEdit}
            options={[
              { value: "", label: t("Stop runs") },
              ...API_KEY_MODEL_GROUPS.flatMap((group) => group.options.map((option) => ({
                value: option.id, label: option.label, group: group.provider,
              }))),
            ]}
          />
          {canEdit && dirty ? (
            <Button size="sm" onClick={onSave} disabled={busy} className="gap-1.5">
              {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}
              {t("Save")}
            </Button>
          ) : null}
        </div>
      </div>
      {model ? (
        <p className="text-xs text-muted-foreground">
          {t("Uses your API key and is billed separately.")}
        </p>
      ) : null}
      {keyMissing ? (
        <div className="flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/5 p-3 text-xs text-amber-700 dark:text-amber-300">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
          <span>
            {t("Add {key} under API keys below so the fallback can run.", {
              key: requiredKey as string,
            })}
          </span>
        </div>
      ) : null}
      {err ? (
        <div className="rounded-md border border-rose-500/30 bg-rose-500/5 p-3 text-xs text-rose-700 dark:text-rose-300">
          {err}
        </div>
      ) : null}
    </div>
  );
}

function StatusBadge({ status }: { status: CodexStatus["status"] }) {
  const t = useT();
  const map = {
    active: { label: t("Connected"), cls: "border-emerald-500/40 text-emerald-700 dark:text-emerald-300" },
    pending: { label: t("Finishing sign-in"), cls: "border-amber-500/40 text-amber-700 dark:text-amber-300" },
    error: { label: t("Action needed"), cls: "border-rose-500/40 text-rose-700 dark:text-rose-300" },
    disconnected: { label: t("Not connected"), cls: "border-muted-foreground/30 text-muted-foreground" },
  }[status];
  return (
    <span className={cn("rounded-full border px-2 py-0.5 text-[11px] font-medium", map.cls)}>
      {map.label}
    </span>
  );
}

/**
 * Members-only read view when nothing is connected (admins get the guided
 * connect card instead of this section).
 */
function DisconnectedView({
  status,
  error,
}: {
  status: CodexStatus["status"];
  error: string | null;
}) {
  const t = useT();
  return (
    <div className="space-y-3">
      {status === "error" && error ? (
        <div className="flex items-start gap-2 rounded-md border border-rose-500/30 bg-rose-500/5 p-3 text-xs text-rose-700 dark:text-rose-300">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
          <span>{error}</span>
        </div>
      ) : null}
      <p className="text-sm text-muted-foreground">
        {t("Sign in with ChatGPT to let this agent computer's agents run on your subscription. Your refresh token is stored encrypted; agents only ever receive short-lived access tokens. Requires a paid ChatGPT plan (Plus/Pro/Business).")}
      </p>
      <p className="text-xs text-muted-foreground">
        {t("Ask the agent computer owner or an admin to connect a subscription.")}
      </p>
    </div>
  );
}

function ConnectedView({
  onRetry,
  migrating,
  migration,
  specialist,
}: {
  onRetry: () => void;
  migrating: boolean;
  migration: MigrationResult | null;
  specialist: SpecialistResult | null;
}) {
  const t = useT();
  if (!migration) return null;
  return (
    <div className="space-y-3">
      {/* Connecting already moved the roster onto the subscription, and new
          agents seed onto it automatically. Only show a result box right after a
          connect/retry (migration != null); surface a retry when some failed. */}
      {migration ? (
        <div className="rounded-md border bg-muted/30 p-3">
          {migration.failed.length > 0 ? (
            <>
              <p className="text-xs text-amber-700 dark:text-amber-300">
                {migration.migrated > 0
                  ? `${t("Switched {count} agents to your subscription.", { count: migration.migrated })} `
                  : ""}
                {t("{count} agents couldn't switch.", { count: migration.failed.length })}
              </p>
              <Button size="sm" variant="outline" onClick={onRetry} disabled={migrating} className="mt-2 gap-1.5">
                {migrating ? <Loader2 className="size-3.5 animate-spin" /> : <Plug className="size-3.5" />}
                {t("Retry")}
              </Button>
            </>
          ) : (
            <p className="text-xs font-medium text-emerald-700 dark:text-emerald-300">
              {migration.migrated > 0
                ? t("Switched {count} agents to your subscription.", { count: migration.migrated })
                : t("Your agents are already on your subscription.")}
            </p>
          )}
          <CodexSpecialistNote specialist={specialist} />
        </div>
      ) : null}
    </div>
  );
}
