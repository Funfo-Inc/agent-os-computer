"use client";

import { useQueryClient } from "@tanstack/react-query";
import * as React from "react";
import {
  Check,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  MoreHorizontal,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { useRuntimeAgents } from "@/components/chat/hooks";
import { useActiveWorkspace } from "@/components/settings/use-active-workspace";
import { useRuntimeResource } from "@/components/settings/use-runtime-resource";
import {
  RUNTIME_INTEGRATION_SECRET_KEYS,
  RUNTIME_LLM_SECRET_KEYS,
  runtimeSecretNamespaceForKey,
} from "@/lib/api/runtime-secret-keys";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { useLocale, useT } from "@/lib/i18n";
import { formatModelDisplayName } from "@/lib/models/display-name";
import { providerKeyValueError } from "@/lib/models/provider-key-format";
import {
  RUNTIME_KEY_USAGE_BY_KEY,
  collectKeyRequirements,
  unmetKeyRequirements,
  type KeyDependent,
  type RuntimeKeyUsage,
} from "@/lib/models/provider-keys";
import { settingsKeys } from "@/lib/query/keys";
import { cn } from "@/lib/utils";
import { isKeyConfigured } from "@/components/settings/keychain-providers";

export type RuntimeSecret = {
  namespace: "llm" | "catalog";
  key: string;
  masked: string;
  length: number;
  updatedAt: string;
  source?: string;
};

type RuntimeSecretsResource = {
  secrets?: RuntimeSecret[];
  namespaces?: Partial<Record<RuntimeSecret["namespace"], { secrets: RuntimeSecret[] }>>;
};

type SecretsResource = {
  runtime: RuntimeSecretsResource | null;
  runtimeError: string | null;
};

// LLM provider keys plus the non-LLM integration keys — one flat list so
// every key the platform's tools read appears in the keychain.
const KNOWN_KEYS = [
  ...RUNTIME_LLM_SECRET_KEYS,
  ...RUNTIME_INTEGRATION_SECRET_KEYS,
];

/** One API-key row of the keychain list: the key, its (masked) state, and why it matters. */
export type KeychainKeyItem = {
  key: string;
  /** The stored secret, or null when the key isn't set. */
  secret: RuntimeSecret | null;
  /** What the key powers (provider models, catalog tools, where to get one). */
  usage: RuntimeKeyUsage | null;
  /**
   * Agents that hang off this key: when it's set, every dependent; when it's
   * missing, only the agents actually blocked (dependents covered by their own
   * per-agent key drop out). Empty when nothing depends on it.
   */
  dependents: KeyDependent[];
  /** True when agents need the key and neither the workspace nor they hold one. */
  blocked: boolean;
};

/**
 * Data half of the Keychain page's API-key rows (formerly the standalone
 * runtime-secrets card): loads the workspace runtime's encrypted key store,
 * maps each known key to what depends on it, and exposes the admin-only
 * save/delete mutations. The page's Refresh bumps `reloadKey` so this
 * re-fetches together with the sign-in list and the other cards.
 */
export function useKeychainApiKeys({ reloadKey = 0 }: { reloadKey?: number }) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const queryClient = useQueryClient();
  // Members see key status read-only (the API serves them masked state but
  // rejects writes) — no add/rotate/delete affordances that would just 403.
  const { activeRole } = useActiveWorkspace();
  const canEdit = activeRole === "owner" || activeRole === "admin";
  const { data, tenantId, error, refresh } = useRuntimeResource<SecretsResource>(
    settingsKeys.runtime("secrets"),
    async (id, signal) => {
      let runtime: RuntimeSecretsResource | null = null;
      let runtimeError: string | null = null;
      try {
        const r = await apiFetch(`/api/admin/tenants/${id}/runtime-secrets`, {
          cache: "no-store",
          signal,
        });
        if (!r.ok) {
          const body = (await r.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error ?? `HTTP ${r.status}`);
        }
        runtime = (await r.json()) as RuntimeSecretsResource;
      } catch (err) {
        if ((err as { name?: string }).name === "AbortError") throw err;
        runtimeError = err instanceof Error ? err.message : String(err);
      }

      return { runtime, runtimeError };
    },
  );

  const [opError, setOpError] = React.useState<string | null>(null);
  const [busyKey, setBusyKey] = React.useState<string | null>(null);
  // True only for user-triggered reloads (after save/delete, Refresh click) —
  // the rows swap to skeletons so the stale list isn't mistaken for the
  // result. Background refetches (window focus) don't flash.
  const [refreshing, setRefreshing] = React.useState(false);

  const refreshVisibly = React.useCallback(async () => {
    setRefreshing(true);
    try {
      await refresh();
    } finally {
      setRefreshing(false);
    }
  }, [refresh]);

  // The Keychain page's Refresh bumps `reloadKey`; skip the mount value so
  // the initial query isn't fetched twice.
  const lastReloadKey = React.useRef(reloadKey);
  React.useEffect(() => {
    if (reloadKey === lastReloadKey.current) return;
    lastReloadKey.current = reloadKey;
    void refreshVisibly();
  }, [reloadKey, refreshVisibly]);

  const mutate = React.useCallback(
    async (key: string, value: string | null) => {
      if (!tenantId) return false;
      setBusyKey(key);
      setOpError(null);
      try {
        const namespace = runtimeSecretNamespaceForKey(key);
        const r = await apiFetch(`/api/admin/tenants/${tenantId}/runtime-secrets`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ namespace, patch: { [key]: value }, source: "settings" }),
        });
        if (!r.ok) {
          const body = (await r.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error ?? `HTTP ${r.status}`);
        }
        await refreshVisibly();
        // The missing-keys banner/dialog cache their own view of which keys
        // are set; expire it so adding a key unblocks chat immediately.
        void queryClient.invalidateQueries({
          queryKey: settingsKeys.runtime("secrets-status"),
        });
        if (key === "OPENAI_API_KEY") {
          void queryClient.invalidateQueries({ queryKey: ["audio-input"] });
        }
        return true;
      } catch (err) {
        setOpError(err instanceof Error ? err.message : String(err));
        return false;
      } finally {
        setBusyKey(null);
      }
    },
    [apiFetch, queryClient, refreshVisibly, tenantId],
  );

  const saveKey = React.useCallback(
    (key: string, value: string) => {
      if (value.length === 0) {
        setOpError(t("Value can't be empty. Use Delete to remove a secret."));
        return Promise.resolve(false);
      }
      const valueError = providerKeyValueError(key, value);
      if (valueError) {
        setOpError(t(valueError));
        return Promise.resolve(false);
      }
      return mutate(key, value);
    },
    [mutate, t],
  );
  const deleteKey = React.useCallback((key: string) => mutate(key, null), [mutate]);

  // Which agents/tools depend on each key, so every row can say what it's
  // for. API agents run off-runtime and don't read these keys.
  const runtimeAgents = useRuntimeAgents();
  const keyRequirements = React.useMemo(
    () =>
      collectKeyRequirements(
        runtimeAgents.fleetAgents
          .filter((agent) => agent.kind !== "serverless")
          .map((agent) => ({
            // Slug included so an agent holding its own key for a per-agent
            // capable secret (Exa) isn't listed as needing the workspace one.
            id: agent.id,
            name: agent.name,
            model: agent.llmProvider,
            toolNames: agent.toolNames,
          })),
      ),
    [runtimeAgents.fleetAgents],
  );

  const keyItems = React.useMemo<KeychainKeyItem[]>(() => {
    const fromNamespaces = Object.values(data?.runtime?.namespaces ?? {}).flatMap(
      (group) => group?.secrets ?? [],
    );
    const all =
      fromNamespaces.length > 0 ? fromNamespaces : (data?.runtime?.secrets ?? []);
    // EVERY secret key name the runtime reports, not just the known workspace
    // ones — the per-agent forms (`EXA_API_KEY__<SLUG>`) are what tell a
    // "Needed by" line that an agent is already covered by a key of its own.
    const setKeyNames = new Set(all.map((secret) => secret.key));

    return KNOWN_KEYS.map((key) => {
      const preferred = all.find(
        (secret) =>
          secret.key === key && secret.namespace === runtimeSecretNamespaceForKey(key),
      );
      const secret = preferred ?? all.find((secret) => secret.key === key) ?? null;
      const usage = RUNTIME_KEY_USAGE_BY_KEY.get(key) ?? null;
      const requirement = keyRequirements.find((req) => req.usage.key === key) ?? null;
      // Who is ACTUALLY blocked: agents already covered by their own per-agent
      // key drop out, and when every dependent is covered there is nothing to
      // warn about even though this workspace key is unset.
      const unmet = requirement
        ? (unmetKeyRequirements([requirement], setKeyNames)[0] ?? null)
        : null;
      const blocked = Boolean(unmet) && !secret;
      const dependents = blocked
        ? (unmet?.agents ?? [])
        : secret
          ? (requirement?.agents ?? [])
          : [];
      return { key, secret, usage, dependents, blocked };
    });
  }, [data?.runtime, keyRequirements]);

  return {
    keyItems,
    loading: data === null && !error,
    refreshing,
    error,
    runtimeError: data?.runtimeError ?? null,
    canEdit,
    busyKey,
    opError,
    saveKey,
    deleteKey,
  };
}

/** One labeled row of a keychain detail pane. */
export function DetailRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[88px_1fr] items-center gap-2">
      <dt className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
        {label}
      </dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  );
}

/** Shorten only the mask supplied by the server; never request a stored value. */
export function compactKeyMask(masked: string): string {
  return masked.replace(/[*•]+/g, "••••••••") || "••••••••";
}

const KEY_PROVIDER_LOGOS: Record<string, string> = {
  OPENAI_API_KEY: "/logo/chatgpt.webp",
  ANTHROPIC_API_KEY: "/logo/claude.svg",
  GEMINI_API_KEY: "/logo/google.jpg",
  BRAVE_SEARCH_API_KEY: "/logo/brave.svg",
  EXA_API_KEY: "/logo/exa.svg",
  OPENROUTER_API_KEY: "/logo/openrouter.svg",
  // BytePlus's own site icon (sf-bpcms.bytepluscdn.com/…/portal/assets/android-chrome-192x192.png).
  BYTEPLUS_API_KEY: "/logo/byteplus.png",
  ELEVENLABS_API_KEY: "/logo/elevenlabs.svg",
  SFDX_AUTH_URL: "/logo/salesforce.png",
  AWS_ACCESS_KEY_ID: "/logo/aws.svg",
  AWS_SECRET_ACCESS_KEY: "/logo/aws.svg",
  AWS_DEFAULT_REGION: "/logo/aws.svg",
  SUPABASE_ACCESS_TOKEN: "/logo/supabase.svg",
  VERCEL_TOKEN: "/logo/vercel.svg",
  CLOUDFLARE_API_TOKEN: "/logo/cloudflare.svg",
};

const KEY_FIELD_LABELS: Record<string, string> = {
  AWS_ACCESS_KEY_ID: "Access key ID",
  AWS_SECRET_ACCESS_KEY: "Secret access key",
  AWS_DEFAULT_REGION: "Default region",
};

export function KeyProviderIcon({ secretKey, className }: { secretKey: string; className?: string }) {
  const logo = KEY_PROVIDER_LOGOS[secretKey];
  return (
    <div className={cn(
      "flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-lg border",
      logo ? "bg-white p-1.5" : "bg-background",
      className,
    )}>
      {logo ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={logo} alt="" className="size-full object-contain" />
      ) : (
        <KeyRound className="size-4 text-muted-foreground" />
      )}
    </div>
  );
}

/**
 * Detail pane for an API-key row of the keychain — the key-shaped sibling of
 * the sign-in detail. Shows masked state, what the key powers and who needs
 * it, and (for owners/admins) the add / rotate / delete affordances. Mount
 * with `key={item.key}` so switching rows drops any draft value.
 */
export function KeySecretDetail({
  item,
  grouped = false,
  startEditing = false,
  canEdit,
  disabled,
  busy,
  error,
  onSave,
  onDelete,
}: {
  item: KeychainKeyItem;
  /** A field within a provider's detail pane, with the provider header above it. */
  grouped?: boolean;
  /** Open on the value box (someone pressed Add, or a key button sent them here). */
  startEditing?: boolean;
  canEdit: boolean;
  /** The runtime can't take writes right now (stale runtime, load failure). */
  disabled: boolean;
  busy: boolean;
  error: string | null;
  onSave: (value: string) => Promise<boolean>;
  onDelete: () => Promise<boolean>;
}) {
  const t = useT();
  const { locale } = useLocale();
  const [editing, setEditing] = React.useState(startEditing && canEdit);
  const [draftValue, setDraftValue] = React.useState("");
  const [showValue, setShowValue] = React.useState(false);
  const [confirmingDelete, setConfirmingDelete] = React.useState(false);

  const secret = isKeyConfigured(item) ? item.secret : null;
  const usage = item.usage;

  const submit = async () => {
    if (!draftValue) return;
    const ok = await onSave(draftValue);
    // Regardless of outcome, no live secret stays in the DOM.
    setDraftValue("");
    setShowValue(false);
    if (ok) setEditing(false);
  };

  const confirmDelete = async () => {
    const ok = await onDelete();
    if (ok) setConfirmingDelete(false);
  };

  const usedForParts: string[] = [];
  if (usage && usage.modelPrefixes.length > 0) {
    usedForParts.push(t("{provider} models", { provider: usage.provider }));
  }
  usedForParts.push(...(usage?.tools.map((tool) => t(tool.label)) ?? []));

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          {!grouped ? <KeyProviderIcon secretKey={item.key} /> : null}
          <div className="min-w-0">
            {grouped ? (
              <h3 className="break-words text-xs font-medium">{t(KEY_FIELD_LABELS[item.key] ?? item.key)}</h3>
            ) : <h2 className="break-words text-sm font-semibold">{usage?.provider ?? item.key}</h2>}
            {usage && !grouped ? (
              <p className="break-all font-mono text-[11px] text-muted-foreground">
                {item.key}
              </p>
            ) : null}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <span className={cn(
            "rounded-full border px-2 py-0.5 text-[11px] font-medium",
            secret
              ? "border-emerald-500/30 text-emerald-700 dark:text-emerald-400"
              : "border-border text-muted-foreground",
          )}>
            {secret ? t("Set") : t("Not set")}
          </span>
          {grouped && canEdit && !secret && !editing ? (
            <Button
              size="sm"
              variant="outline"
              disabled={busy || disabled}
              onClick={() => setEditing(true)}
              aria-label={`${t(KEY_FIELD_LABELS[item.key] ?? item.key)}: ${t("Add")}`}
            >
              <Plus className="size-3.5" />{t("Add")}
            </Button>
          ) : null}
          {canEdit && secret && !editing ? (
            <DropdownMenu>
              <DropdownMenuTrigger render={
                <Button size="icon-sm" variant="ghost" disabled={busy || disabled} aria-label={grouped ? `${t(KEY_FIELD_LABELS[item.key] ?? item.key)}: ${t("Key options")}` : t("Key options")} className="text-muted-foreground">
                  {busy ? <Loader2 className="size-4 animate-spin" /> : <MoreHorizontal className="size-4" />}
                </Button>
              } />
              <DropdownMenuContent align="end" className="w-44">
                <DropdownMenuItem onClick={() => setEditing(true)}>
                  <Pencil className="size-4" />
                  {t("Replace key")}
                </DropdownMenuItem>
                <DropdownMenuItem variant="destructive" onClick={() => setConfirmingDelete(true)}>
                  <Trash2 className="size-4" />
                  {t("Delete")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </div>
      </div>

      {grouped && item.key === "AWS_DEFAULT_REGION" && usage?.note ? (
        <p className="text-[11px] leading-5 text-muted-foreground">{t(usage.note)}</p>
      ) : null}

      {editing ? (
        <div className="flex max-w-md flex-col gap-2">
          <label className="space-y-1">
            <span className="text-[11px] font-medium text-muted-foreground">{t("Value")}</span>
            <div className="relative">
              <Input
                value={draftValue}
                onChange={(e) => setDraftValue(e.target.value)}
                type={showValue ? "text" : "password"}
                placeholder={t("Paste the value")}
                aria-label={grouped ? t(KEY_FIELD_LABELS[item.key] ?? item.key) : t("Value")}
                autoComplete="new-password"
                autoFocus
                disabled={busy || disabled}
                spellCheck={false}
                className="h-8 pr-9 font-mono text-xs"
              />
              <button
                type="button"
                onClick={() => setShowValue((v) => !v)}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                aria-label={showValue ? t("Hide") : t("Show")}
              >
                {showValue ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
              </button>
            </div>
            {secret ? (
              <p className="text-[11px] leading-4 text-muted-foreground">
                {t("Enter the new value — the current one can't be shown.")}
              </p>
            ) : null}
          </label>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              className="gap-1.5"
              disabled={busy || disabled || !draftValue.trim()}
              onClick={() => void submit()}
            >
              {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}
              {busy ? t("Saving…") : t("Save")}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setEditing(false);
                setDraftValue("");
                setShowValue(false);
              }}
              disabled={busy}
            >
              {t("Cancel")}
            </Button>
          </div>
        </div>
      ) : null}

      {!grouped || secret ? <dl className={cn("space-y-4", !grouped && "border-t pt-4")}>
        {secret && !editing ? (
          <DetailRow label={t("Value")}>
            <code className="break-all text-xs">{compactKeyMask(secret.masked)}</code>
          </DetailRow>
        ) : null}
        {secret?.updatedAt ? (
          <DetailRow label={t("Updated")}>
            <time dateTime={secret.updatedAt} title={new Date(secret.updatedAt).toLocaleString(locale)} className="text-xs text-muted-foreground">
              {new Date(secret.updatedAt).toLocaleDateString(locale, { year: "numeric", month: "short", day: "numeric" })}
            </time>
          </DetailRow>
        ) : null}
        {usedForParts.length > 0 && !grouped ? (
          <DetailRow label={t("Used for")}>
            <ul className="flex flex-wrap gap-1.5">
              {usedForParts.map((label) => (
                <li key={label} className="rounded-md bg-muted/60 px-2 py-1 text-xs text-muted-foreground">
                  {label}
                </li>
              ))}
            </ul>
          </DetailRow>
        ) : null}
        {/* The only setup guidance this surface has, for a credential no
            console issues — the per-agent card owns the full walkthrough. */}
        {usage?.note && !grouped ? (
          <DetailRow label={t("How to get it")}>
            <span className="text-xs leading-5 text-muted-foreground">{t(usage.note)}</span>
          </DetailRow>
        ) : null}
      </dl> : null}

      {item.dependents.length > 0 ? (
        <p
          className={cn(
            "text-[11px] leading-4 text-muted-foreground",
            item.blocked && "font-medium text-amber-700 dark:text-amber-300",
          )}
        >
          {item.blocked ? t("Needed by") : t("Used by")}:{" "}
          {item.dependents
            .map(
              (agent) =>
                `${agent.name} (${agent.via.map((via) => t(formatModelDisplayName(via))).join(", ")})`,
            )
            .join(", ")}
        </p>
      ) : null}

      {!grouped && (usage || (canEdit && !secret && !editing)) ? (
        <div className="flex flex-wrap items-center gap-3">
          {canEdit && !secret && !editing ? (
            <Button
              size="sm"
              className="gap-1.5"
              onClick={() => setEditing(true)}
              disabled={busy || disabled}
            >
              <Plus className="size-3.5" />
              {t("Add key")}
            </Button>
          ) : null}
          {usage ? (
            <a
              href={usage.consoleUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
            >
              {usage.note ? t("How to get it") : t("Get a key")}
              <ExternalLink className="size-3 shrink-0" />
            </a>
          ) : null}
        </div>
      ) : null}

      {!grouped && (canEdit ? (
        <p className="text-[11px] leading-4 text-muted-foreground">
          {t("Saved keys can't be displayed.")}
        </p>
      ) : (
        <p className="text-[11px] leading-4 text-muted-foreground">
          {t("Only the agent computer owner or admins can change these keys.")}
        </p>
      ))}
      {error ? <p role="alert" className="text-xs text-rose-700 dark:text-rose-300">{error}</p> : null}

      <Dialog
        open={confirmingDelete}
        onOpenChange={(open) => {
          if (!open && !busy) setConfirmingDelete(false);
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{t("Delete agent computer secret?")}</DialogTitle>
            <DialogDescription>
              {t("Delete")}{" "}
              <span className="font-mono text-foreground">{item.key}</span>?{" "}
              {t("New agent computer requests will stop seeing this key.")}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              disabled={busy}
              onClick={() => setConfirmingDelete(false)}
            >
              {t("Cancel")}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={busy}
              onClick={() => void confirmDelete()}
            >
              {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
              {t("Delete secret")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
