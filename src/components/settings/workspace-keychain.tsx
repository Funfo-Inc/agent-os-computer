"use client";

import { SettingsPage, SettingsRefreshButton, SettingsSelect } from "@/components/settings/settings-page";

import {
  ArrowRight,
  Check,
  Copy,
  ExternalLink,
  Globe,
  KeyRound,
  Loader2,
  Lock,
  MessageSquare,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import * as React from "react";

import { useRuntimeAgents } from "@/components/chat/hooks";
import { ModelIcon } from "@/components/icons/emblems";
import {
  DetailRow,
  KeyProviderIcon,
  KeySecretDetail,
  compactKeyMask,
  useKeychainApiKeys,
} from "@/components/settings/runtime-secrets";
import {
  KEYCHAIN_SELECT_EVENT,
  groupKeychainProviders,
  isListedProvider,
  isModelProvider,
  providerForKey,
  takeRequestedKeychainKey,
  type KeychainProvider,
} from "@/components/settings/keychain-providers";
import {
  AgentKeyDetail,
  AgentKeyForm,
  ChannelDetail,
  type KeychainAgentKey,
  type KeychainChannel,
} from "@/components/settings/keychain-private";
import {
  SharedKeyAccessPanel,
  askingLabel,
  useSharedKeyAccess,
  whoLabel,
} from "@/components/settings/keychain-shared-access";
import { buildAgentDetailUrl, buildModuleUrl, updateShellUrl } from "@/components/shell/navigation";
import { useActiveWorkspace } from "@/components/settings/use-active-workspace";
import { useRuntimeResource } from "@/components/settings/use-runtime-resource";
import {
  WorkspaceGoogleAppDetail,
  useWorkspaceGoogleApp,
} from "@/components/settings/workspace-google-app";
import {
  WorkspaceSlackDetail,
  useWorkspaceSlackConfig,
} from "@/components/settings/workspace-slack";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { channelPlatformLabel } from "@/lib/chat/channel-platform";
import { googleAppLabel } from "@/lib/connections/google-own-app";
import { signInSiteHost } from "@/lib/connections/browser-signin-sites";
import { sharedKeyIdForProvider, type ChatAudience, type OwnKeyLane } from "@/lib/connections/shared-key-catalog";
import { useT } from "@/lib/i18n";
import { isLocalEdition } from "@/lib/local-edition";
import { settingsKeys } from "@/lib/query/keys";
import { cn } from "@/lib/utils";

/**
 * Settings → Keychain: what agents hold to act for the workspace, in one
 * 1Password-style two-column view (item list left, detail right). Where the
 * agents' models come from (the ChatGPT plan and the model API keys,
 * `MODEL_PROVIDER_KEYS`) is on Settings → Providers instead; a row at the
 * foot of Shared points there. The list has two groups:
 *
 *   Shared  — set by owners and admins: the workspace-default Slack token,
 *             the agent computer's own Google app (workspace-google-app.tsx),
 *             and the tool / integration keys. Each key is on All agents or
 *             By approval (keychain-shared-access.tsx).
 *   Private — what belongs to one agent the caller owns: website sign-ins, the
 *             agent's own keys, and its channel connections (keychain-private.tsx).
 *
 * Same write-only rule everywhere: rows show masked hints, usernames and
 * metadata, never a password or key value — nothing in the control plane can
 * read one back. Sign-ins are additionally PRIVATE per member: the server
 * lists only sign-ins of agents the caller owns — agent computer owner/admin
 * sees no one else's (`canAccessAgentSignIns`) — and the keychain route
 * enforces the same rule on writes; key writes go through the runtime-secrets
 * route (admin-only).
 */

type KeychainItem = {
  label: string;
  agentSlug: string;
  agentName: string | null;
  slugSegment: string;
  hint: string;
  username: string | null;
  site: string | null;
  /** The sites the password may be typed on (browser-signin-sites.ts). */
  sites?: string[];
  updatedAt: string | null;
  canManage: boolean;
};

type KeychainPayload = {
  items: KeychainItem[];
  agentKeys?: KeychainAgentKey[];
  channels?: KeychainChannel[];
  audiences?: Record<string, ChatAudience>;
  error: string | null;
};

type PaneMode =
  | { kind: "view" }
  | { kind: "add" }
  | { kind: "edit"; item: KeychainItem }
  | { kind: "edit-key"; item: KeychainAgentKey };

type SelectableEntry =
  | { kind: "signin"; signIn: KeychainItem }
  | { kind: "agentKey"; agentKey: KeychainAgentKey }
  | { kind: "channel"; channel: KeychainChannel }
  | { kind: "key"; provider: KeychainProvider }
  | { kind: "slack" }
  | { kind: "googleApp" };

/** `?item=google-app` on the Keychain's address opens on the Google app (an agent's Google card links here). */
const GOOGLE_APP_ITEM_KEY = "item:googleApp";
const GOOGLE_APP_ITEM_PARAM = "google-app";

const itemKey = (item: KeychainItem) => `signin:${item.slugSegment}::${item.label}`;
const agentKeyId = (item: KeychainAgentKey) => `agentkey:${item.lane}::${item.agentSlug}`;
const channelId = (item: KeychainChannel) => `channel:${item.platform}::${item.agentSlug}`;
const entryKeyOf = (entry: SelectableEntry): string =>
  entry.kind === "signin"
    ? itemKey(entry.signIn)
    : entry.kind === "agentKey"
      ? agentKeyId(entry.agentKey)
      : entry.kind === "channel"
        ? channelId(entry.channel)
        : entry.kind === "key"
      ? entry.provider.id
      : `item:${entry.kind}`;

export function WorkspaceKeychainSettings() {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const { fleetAgents } = useRuntimeAgents();
  const { activeRole } = useActiveWorkspace();
  const isPrivileged = activeRole === "owner" || activeRole === "admin";
  // Mirror the server's canAccessAgentSignIns: the add/edit form offers only
  // the caller's own agents, whatever their role. Anything else would 403.
  const eligibleAgents = React.useMemo(
    () => fleetAgents.filter((agent) => agent.isOwner),
    [fleetAgents],
  );

  const { data, tenantId, error, loading, refresh, setData } = useRuntimeResource<KeychainPayload | null>(
    settingsKeys.runtime("keychain"),
    React.useCallback(
      async (id: string, signal: AbortSignal) => {
        const r = await apiFetch(`/api/admin/tenants/${id}/keychain`, {
          cache: "no-store",
          signal,
        });
        if (!r.ok) {
          const body = (await r.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error ?? `HTTP ${r.status}`);
        }
        return (await r.json()) as KeychainPayload;
      },
      [apiFetch],
    ),
  );

  const items = React.useMemo(() => data?.items ?? [], [data]);
  const agentKeys = React.useMemo(() => data?.agentKeys ?? [], [data]);
  const channels = React.useMemo(() => data?.channels ?? [], [data]);
  const [query, setQuery] = React.useState("");
  const [addingProvider, setAddingProvider] = React.useState(false);
  const providerPicked = React.useRef(false);
  const detailPaneRef = React.useRef<HTMLDivElement>(null);
  const [selectedKey, setSelectedKey] = React.useState<string | null>(null);
  const [mode, setMode] = React.useState<PaneMode>({ kind: "view" });
  const [addType, setAddType] = React.useState<"signin" | "key">("signin");
  const workspaceSlug = useWorkspaceSlug();
  const [busy, setBusy] = React.useState(false);
  const [opError, setOpError] = React.useState<string | null>(null);
  const [refreshing, setRefreshing] = React.useState(false);
  // Bumped by the page's Refresh so every self-loading item (API keys,
  // ChatGPT subscription, Slack) re-fetches alongside the sign-in list — one
  // button, everything.
  const [reloadKey, setReloadKey] = React.useState(0);

  // The non-sign-in keychain items, each loaded once here so the list row
  // and the detail pane agree on state.
  const apiKeys = useKeychainApiKeys({ reloadKey });
  const slackCfg = useWorkspaceSlackConfig({ reloadKey });
  const googleApp = useWorkspaceGoogleApp({ reloadKey });
  const sharedAccess = useSharedKeyAccess({ reloadKey });

  const refreshAll = async () => {
    setReloadKey((k) => k + 1);
    setRefreshing(true);
    try {
      await refresh();
    } finally {
      setRefreshing(false);
    }
  };

  const needle = query.trim().toLowerCase();
  const matchesNeedle = React.useCallback(
    (fields: Array<string | null | undefined>) =>
      fields
        .filter((field): field is string => Boolean(field))
        .some((field) => field.toLowerCase().includes(needle)),
    [needle],
  );

  const filtered = React.useMemo(() => {
    if (!needle) return items;
    return items.filter((item) =>
      matchesNeedle([item.label, item.username, item.site, item.agentName, item.agentSlug]),
    );
  }, [items, needle, matchesNeedle]);

  const filteredAgentKeys = React.useMemo(() => {
    if (!needle) return agentKeys;
    return agentKeys.filter((item) => matchesNeedle([item.provider, item.agentName, item.agentSlug]));
  }, [agentKeys, needle, matchesNeedle]);
  const filteredChannels = React.useMemo(() => {
    if (!needle) return channels;
    return channels.filter((item) =>
      matchesNeedle([channelPlatformLabel(item.platform), item.label, item.agentName, item.agentSlug]),
    );
  }, [channels, needle, matchesNeedle]);

  // Model keys are on Settings → Providers.
  const providers = React.useMemo(
    () => groupKeychainProviders(apiKeys.keyItems).filter((provider) => !isModelProvider(provider)),
    [apiKeys.keyItems],
  );
  const availableProviders = providers.filter((provider) => !provider.configured);
  const filteredProviders = React.useMemo(() => providers.filter((provider) => isListedProvider(provider) && (
    !needle || matchesNeedle([
      provider.label,
      ...provider.items.flatMap((item) => [
        item.key,
        ...(item.usage?.tools.flatMap((tool) => [tool.label, t(tool.label)]) ?? []),
      ]),
    ])
  )), [providers, needle, matchesNeedle, t]);

  // The singleton rows match on their (translated) names plus obvious
  // aliases, so both an English and a localized query find them.
  // A local Slack bot uses its own app-level and bot tokens on the channel card.
  const slackVisible =
    !isLocalEdition() &&
    (!needle ||
    matchesNeedle([
      "Shared Slack setup",
      t("Shared Slack setup"),
      "Agent computer Slack token",
      t("Agent computer Slack token"),
      "slack",
    ]));

  // The pointer to Providers answers a search for a model key too.
  const providersPointerVisible =
    !needle ||
    matchesNeedle([
      "OpenAI",
      "Anthropic",
      "OpenRouter",
      "ChatGPT",
      "Claude",
      "GPT",
      "Codex",
      "Providers",
      t("Providers"),
      t("Model API keys and plans"),
    ]);

  // What each saved Google Cloud project is called on its row.
  const googleAppNames = (googleApp.view?.apps ?? []).map((app) => googleAppLabel(app, googleApp.view?.apps ?? [], t));
  // Shown in the Mac app too: there it is the only way agents sign in to Google.
  const googleAppVisible =
    !needle ||
    matchesNeedle([
      "Google Cloud projects",
      t("Google Cloud projects"),
      // Earlier names, and the short one people type.
      "Google Cloud apps",
      "GCP",
      "Google app",
      t("Google app"),
      // A project is found by what its row says (its name, or its project
      // number while it has none) and by its Client ID.
      ...googleAppNames,
      ...(googleApp.view?.apps ?? []).map((app) => app.clientId),
      "Google Workspace",
      "gws",
      "oauth",
      googleApp.view?.clientId,
    ]);

  // Same order as the rendered list: singletons first, then the lists.
  const visibleEntries = React.useMemo<SelectableEntry[]>(
    () => [
      ...(slackVisible ? [{ kind: "slack" } as const] : []),
      ...(googleAppVisible ? [{ kind: "googleApp" } as const] : []),
      ...filteredProviders.map((provider): SelectableEntry => ({ kind: "key", provider })),
      ...filtered.map((signIn): SelectableEntry => ({ kind: "signin", signIn })),
      ...filteredAgentKeys.map((agentKey): SelectableEntry => ({ kind: "agentKey", agentKey })),
      ...filteredChannels.map((channel): SelectableEntry => ({ kind: "channel", channel })),
    ],
    [
      filtered,
      filteredAgentKeys,
      filteredChannels,
      filteredProviders,
      slackVisible,
      googleAppVisible,
    ],
  );

  const selectedEntry = React.useMemo<SelectableEntry | null>(() => {
    if (selectedKey) {
      const signIn = items.find((item) => itemKey(item) === selectedKey);
      if (signIn) return { kind: "signin", signIn };
      const agentKey = agentKeys.find((item) => agentKeyId(item) === selectedKey);
      if (agentKey) return { kind: "agentKey", agentKey };
      const channel = channels.find((item) => channelId(item) === selectedKey);
      if (channel) return { kind: "channel", channel };
      const provider = providers.find((item) => item.id === selectedKey);
      if (provider) return { kind: "key", provider };
      if (selectedKey === "item:slack") return { kind: "slack" };
      if (selectedKey === GOOGLE_APP_ITEM_KEY) return { kind: "googleApp" };
    }
    // Until someone picks a row, open on a key an agent is waiting for: that is
    // what the rail's "Add keys" sent them here to set.
    return (
      visibleEntries.find((entry) => entry.kind === "key" && entry.provider.blocked) ??
      visibleEntries[0] ??
      null
    );
  }, [selectedKey, items, agentKeys, channels, providers, visibleEntries]);

  // A link from an agent's Google card names the Google app in the address.
  // Read after mount, so the first render matches the server's.
  React.useEffect(() => {
    if (new URLSearchParams(window.location.search).get("item") === GOOGLE_APP_ITEM_PARAM) {
      setSelectedKey(GOOGLE_APP_ITEM_KEY);
    }
  }, []);

  // A key button names a key (`requestKeychainKey`). An open Keychain hears
  // it here; one opening now picks up what was asked just before it opened.
  const [wantedKey, setWantedKey] = React.useState<string | null>(null);
  React.useEffect(() => {
    const asked = takeRequestedKeychainKey();
    if (asked) setWantedKey(asked);
    const onSelect = (event: Event) => {
      // Shown now, so it is not shown again the next time the Keychain opens.
      takeRequestedKeychainKey();
      const key = (event as CustomEvent<{ key?: unknown }>).detail?.key;
      if (typeof key === "string") setWantedKey(key);
    };
    window.addEventListener(KEYCHAIN_SELECT_EVENT, onSelect);
    return () => window.removeEventListener(KEYCHAIN_SELECT_EVENT, onSelect);
  }, []);
  React.useEffect(() => {
    if (!wantedKey) return;
    setWantedKey(null);
    const provider = providerForKey(providers, wantedKey);
    if (!provider) return;
    setQuery("");
    setSelectedKey(provider.id);
    setOpError(null);
    setMode({ kind: "view" });
  }, [wantedKey, providers]);

  const selectEntry = (key: string) => {
    setSelectedKey(key);
    setOpError(null);
    setMode({ kind: "view" });
  };
  const isActive = (key: string) =>
    mode.kind !== "add" && selectedEntry !== null && entryKeyOf(selectedEntry) === key;

  const post = async (body: Record<string, string>) => {
    if (!tenantId) return false;
    setBusy(true);
    setOpError(null);
    try {
      const r = await apiFetch(`/api/admin/tenants/${tenantId}/keychain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify(body),
      });
      const payload = (await r.json().catch(() => ({}))) as KeychainPayload & { error?: string };
      if (!r.ok) {
        setOpError(payload.error ? t(payload.error) : `HTTP ${r.status}`);
        return false;
      }
      setData(payload);
      return true;
    } catch (err) {
      setOpError(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const remove = async (item: KeychainItem) => {
    const ok = await post({
      action: "remove",
      agentSlug: item.agentSlug,
      label: item.label,
    });
    if (ok && selectedKey === itemKey(item)) setSelectedKey(null);
  };

  /** Allow or remove one site of a sign-in (the owner-only `/keychain/sites` route). */
  const changeSite = async (item: KeychainItem, action: "allow" | "remove", site: string) => {
    if (!tenantId) return false;
    setBusy(true);
    setOpError(null);
    try {
      const r = await apiFetch(`/api/admin/tenants/${tenantId}/keychain/sites`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ agentSlug: item.agentSlug, label: item.label, action, site }),
      });
      const payload = (await r.json().catch(() => ({}))) as { sites?: string[]; error?: string };
      if (!r.ok) {
        setOpError(payload.error ? t(payload.error) : `HTTP ${r.status}`);
        return false;
      }
      const sites = Array.isArray(payload.sites) ? payload.sites : [];
      setData((prev) =>
        prev
          ? {
              ...prev,
              items: prev.items.map((entry) => (itemKey(entry) === itemKey(item) ? { ...entry, sites } : entry)),
            }
          : prev,
      );
      return true;
    } catch (err) {
      setOpError(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const saveAgentKey = async (lane: OwnKeyLane, agentSlug: string, fields: Record<string, string>) => {
    if (!tenantId) return;
    setBusy(true);
    setOpError(null);
    try {
      const r = await apiFetch(`/api/admin/tenants/${tenantId}/connections/${lane}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ agentSlug, ...fields }),
      });
      if (!r.ok) {
        const body = (await r.json().catch(() => ({}))) as { error?: string };
        setOpError(body.error ?? `HTTP ${r.status}`);
        return;
      }
      setMode({ kind: "view" });
      setSelectedKey(`agentkey:${lane}::${agentSlug}`);
      await refreshAll();
    } catch (err) {
      setOpError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const removeAgentKey = async (item: KeychainAgentKey) => {
    if (!tenantId) return;
    setBusy(true);
    setOpError(null);
    try {
      const r = await apiFetch(
        `/api/admin/tenants/${tenantId}/connections/${item.lane}?agent=${encodeURIComponent(item.agentSlug)}`,
        { method: "DELETE", cache: "no-store" },
      );
      if (!r.ok) {
        const body = (await r.json().catch(() => ({}))) as { error?: string };
        setOpError(body.error ?? `HTTP ${r.status}`);
        return;
      }
      setSelectedKey(null);
      await refreshAll();
    } catch (err) {
      setOpError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const sharedKeyPanel = (provider: KeychainProvider) => {
    const id = sharedKeyIdForProvider(provider.label);
    return provider.configured && id ? <SharedKeyAccessPanel id={id} access={sharedAccess} /> : null;
  };

  const [securityOpen, setSecurityOpen] = React.useState(false);

  const signInsLoading = loading && !data;
  const keysLoading = apiKeys.loading || apiKeys.refreshing;

  return (
    <SettingsPage
      title={t("Keychain")}
      description={<>
        {t("What your agents hold to act for you — website sign-ins, keys for their tools, and integration tokens, stored encrypted on your agent computer.")}{" "}
        <button type="button" onClick={() => setSecurityOpen(true)}
          className="inline-flex items-center gap-1 underline decoration-muted-foreground/40 underline-offset-4 transition-colors hover:text-foreground">
          <ShieldCheck className="size-3.5" />{t("About security")}
        </button>
      </>}
      width="wide"
      fill
      actions={<>
        <SettingsRefreshButton onClick={() => void refreshAll()} loading={loading || refreshing} />
      </>}
    >
      {data?.error === "runtime-asleep" ? (
        <p className="text-xs text-muted-foreground">
          {t("The agent computer is asleep — saved sign-ins will appear once it wakes (any agent activity wakes it).")}
        </p>
      ) : error ? (
        <p className="text-xs text-rose-700 dark:text-rose-300">{error}</p>
      ) : null}

      {/* Desktop: the grid fills the rest of the viewport and each column
          scrolls itself; mobile stacks with a capped list and page scroll. */}
      <div className="grid gap-4 md:min-h-0 md:flex-1 md:grid-cols-[minmax(240px,280px)_minmax(0,1fr)]">
        {/* Left column: the item list, Shared then Private. */}
        <div className="flex min-h-0 flex-col gap-2 max-md:max-h-96">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("Search the keychain…")}
              aria-label={t("Search the keychain…")}
              className="h-10 rounded-lg pl-9 text-sm"
            />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto rounded-xl border [scrollbar-width:thin]">
            <GroupHeader
              // "Shared" and "Private" are about other people; a local edition names what each group holds.
              title={t(isLocalEdition() ? "Keys and tokens" : "Shared")}
              caption={isLocalEdition() ? t("For every agent, or only the ones you approve.") : t("Set by owners and admins.")}
              action={
                apiKeys.canEdit && availableProviders.length > 0 ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 gap-1 px-1.5 text-[11px]"
                    aria-label={t("Add provider")}
                    disabled={keysLoading || Boolean(apiKeys.error || apiKeys.runtimeError)}
                    onClick={() => {
                      providerPicked.current = false;
                      setAddingProvider(true);
                    }}
                  >
                    <Plus className="size-3.5" />{t("Add")}
                  </Button>
                ) : null
              }
            />
            {apiKeys.runtimeError ? (
              <p className="border-b bg-amber-500/5 px-3 py-2 text-[11px] text-amber-700 dark:text-amber-300">
                {t("Dynamic agent computer secrets are unavailable ({error}). Update the tenant agent computer and try again.", {
                  error: apiKeys.runtimeError,
                })}
              </p>
            ) : null}
            <ul className="divide-y">
              {slackVisible ? (
                <li>
                  <button
                    type="button"
                    onClick={() => selectEntry("item:slack")}
                    className={cn(
                      "flex w-full items-center gap-2.5 px-3 py-3 text-left transition-colors hover:bg-muted/50",
                      isActive("item:slack") && "bg-muted/70",
                    )}
                  >
                    <div className="size-8 shrink-0 overflow-hidden rounded-md bg-white p-1 ring-1 ring-border">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src="/logo/slack.jpg" alt="" className="size-full object-contain" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-medium">
                        {t("Shared Slack setup")}
                      </span>
                      <p className="truncate text-[11px] text-muted-foreground">
                        {slackCfg.loading
                          ? "…"
                          : slackCfg.config?.configured
                            ? t("Set")
                            : slackCfg.config
                              ? t("Not set")
                              : "—"}
                      </p>
                    </div>
                    <Badge
                      variant="outline"
                      className="shrink-0 max-w-44 truncate px-1.5 text-[10px] font-medium text-muted-foreground"
                    >
                      {t("Optional")}
                    </Badge>
                  </button>
                </li>
              ) : null}
              {googleAppVisible ? (
                <li>
                  <button
                    type="button"
                    onClick={() => selectEntry(GOOGLE_APP_ITEM_KEY)}
                    className={cn(
                      "flex w-full items-center gap-2.5 px-3 py-3 text-left transition-colors hover:bg-muted/50",
                      isActive(GOOGLE_APP_ITEM_KEY) && "bg-muted/70",
                    )}
                  >
                    <div className="size-8 shrink-0 overflow-hidden rounded-md bg-white p-1 ring-1 ring-border">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src="/logo/googlecloud.png" alt="" className="size-full object-contain" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-medium">{t("Google Cloud projects")}</span>
                      <p className="truncate text-[11px] text-muted-foreground">
                        {googleApp.loading
                          ? "…"
                          : googleApp.view?.clientId
                            ? googleAppNames.join(", ") || googleApp.view.clientId
                            : googleApp.view
                              ? t("Not set")
                              : "—"}
                      </p>
                    </div>
                    {googleApp.view?.optional ? (
                      <Badge
                        variant="outline"
                        className="shrink-0 max-w-44 truncate px-1.5 text-[10px] font-medium text-muted-foreground"
                      >
                        {t("Optional")}
                      </Badge>
                    ) : null}
                  </button>
                </li>
              ) : null}
              {apiKeys.error ? (
                <li>
                  <p className="px-3 py-3 text-[11px] text-rose-700 dark:text-rose-300">
                    {t("Failed to load secrets:")} {apiKeys.error}
                  </p>
                </li>
              ) : keysLoading ? (
                <li className="space-y-2 p-3">
                  <Skeleton className="h-10 w-full" />
                  <Skeleton className="h-10 w-full" />
                </li>
              ) : (
                filteredProviders.map((provider) => {
                  const key = provider.id;
                  // Listed without a key only because an agent needs it.
                  const missing = !provider.configured;
                  const sharedId = sharedKeyIdForProvider(provider.label);
                  const view = sharedId && !missing ? (sharedAccess.views?.[sharedId] ?? null) : null;
                  const waiting = view ? askingLabel(view, sharedAccess.canManage, t) : null;
                  return (
                    <li key={key}>
                      <button
                        type="button"
                        onClick={() => selectEntry(key)}
                        className={cn(
                          "flex w-full items-center gap-2.5 px-3 py-3 text-left transition-colors hover:bg-muted/50",
                          isActive(key) && "bg-muted/70",
                        )}
                      >
                        <KeyProviderIcon secretKey={provider.items[0].key} className="size-8 rounded-md p-1" />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-xs font-medium">
                              {provider.label}
                            </span>
                            {provider.blocked || provider.incomplete || waiting ? (
                              <span
                                className="size-1.5 shrink-0 rounded-full bg-amber-500"
                                title={waiting ?? (provider.incomplete ? t("Setup incomplete") : t("Needed by"))}
                              />
                            ) : null}
                          </div>
                          <p className={cn("truncate text-[11px]", waiting || missing ? "text-amber-700 dark:text-amber-300" : "text-muted-foreground")}>
                            {waiting ?? (missing ? t("Not set") : provider.incomplete ? t("Setup incomplete") : provider.preview
                              ? compactKeyMask(provider.preview.masked)
                              : t("Set"))}
                          </p>
                        </div>
                        {view ? (
                          <Badge
                            variant="outline"
                            className="shrink-0 max-w-44 truncate px-1.5 text-[10px] font-medium text-muted-foreground"
                          >
                            {whoLabel(view.who, t)}
                          </Badge>
                        ) : null}
                      </button>
                    </li>
                  );
                })
              )}
              {providersPointerVisible ? (
                <li>
                  <ProvidersPointerRow />
                </li>
              ) : null}
            </ul>

            <GroupHeader
              className="border-t"
              title={t(isLocalEdition() ? "Website sign-ins" : "Private")}
              caption={
                isLocalEdition()
                  ? t("Each one belongs to a single agent.")
                  : t("For the agents you own. Other people's aren't listed here, even for owners and admins.")
              }
              action={
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 gap-1 px-1.5 text-[11px]"
                  aria-label={t("Add something private")}
                  onClick={() => {
                    setOpError(null);
                    setAddType("signin");
                    setMode({ kind: "add" });
                    // On phones the form opens below the list, out of sight.
                    requestAnimationFrame(() => detailPaneRef.current?.scrollIntoView({ block: "nearest" }));
                  }}
                >
                  <Plus className="size-3.5" />{t("Add")}
                </Button>
              }
            />
            {signInsLoading ? (
              <div className="space-y-2 p-3">
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
              </div>
            ) : error && !data ? (
              <p className="px-3 py-3 text-[11px] text-muted-foreground">
                {t("Status unavailable")}
              </p>
            ) : filtered.length + filteredAgentKeys.length + filteredChannels.length === 0 ? (
              <p className="flex items-center gap-2 px-3 py-3 text-[11px] text-muted-foreground">
                <Lock className="size-3.5 shrink-0 text-muted-foreground/60" />
                {items.length + agentKeys.length + channels.length === 0
                  ? t("No sign-ins saved yet. Agents ask for one in chat when they hit a login wall, or add one here.")
                  : t("Nothing matches your search.")}
              </p>
            ) : (
              <ul className="divide-y">
                {filtered.map((item) => {
                  const key = itemKey(item);
                  return (
                    <li key={key}>
                      <PrivateRow
                        active={isActive(key)}
                        onClick={() => selectEntry(key)}
                        icon={<Globe className="size-4 text-muted-foreground" />}
                        title={<span className="font-mono">{item.label}</span>}
                        subtitle={item.username ?? item.hint}
                        agent={item.agentName ?? item.agentSlug}
                      />
                    </li>
                  );
                })}
                {filteredAgentKeys.map((item) => {
                  const key = agentKeyId(item);
                  return (
                    <li key={key}>
                      <PrivateRow
                        active={isActive(key)}
                        onClick={() => selectEntry(key)}
                        icon={<KeyRound className="size-4 text-muted-foreground" />}
                        title={item.provider}
                        subtitle={compactKeyMask(item.hint)}
                        agent={item.agentName ?? item.agentSlug}
                      />
                    </li>
                  );
                })}
                {filteredChannels.map((channel) => {
                  const key = channelId(channel);
                  return (
                    <li key={key}>
                      <PrivateRow
                        active={isActive(key)}
                        onClick={() => selectEntry(key)}
                        icon={<MessageSquare className="size-4 text-muted-foreground" />}
                        title={channelPlatformLabel(channel.platform)}
                        subtitle={channel.label ?? ""}
                        agent={channel.agentName ?? channel.agentSlug}
                      />
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>

        {/* Right column: detail / add / edit. */}
        <div ref={detailPaneRef} tabIndex={-1} className={cn(
          "min-h-0 min-w-0 overflow-y-auto rounded-xl border bg-card p-5 outline-none [scrollbar-width:thin] max-md:min-h-40",
          mode.kind === "view" && (selectedEntry?.kind === "slack" || selectedEntry?.kind === "googleApp" || selectedEntry?.kind === "key") && "md:max-h-full md:self-start",
        )}>
          {mode.kind === "edit-key" || (mode.kind === "add" && addType === "key") ? (
            <AgentKeyForm
              key={mode.kind === "edit-key" ? agentKeyId(mode.item) : "add-key"}
              agents={eligibleAgents
                .filter((agent) => agent.kind !== "serverless")
                .map((agent) => ({ slug: agent.id, name: agent.name }))}
              editing={mode.kind === "edit-key" ? mode.item : null}
              leading={mode.kind === "add" ? <AddTypeChooser value={addType} onChange={setAddType} /> : null}
              busy={busy}
              error={opError}
              onCancel={() => {
                setOpError(null);
                setMode({ kind: "view" });
              }}
              onSave={saveAgentKey}
            />
          ) : mode.kind === "add" || mode.kind === "edit" ? (
            <KeychainForm
              leading={mode.kind === "add" ? <AddTypeChooser value={addType} onChange={setAddType} /> : null}
              key={mode.kind === "edit" ? itemKey(mode.item) : "add"}
              mode={mode}
              agents={eligibleAgents.map((agent) => ({
                slug: agent.id,
                name: agent.name,
                browser: (agent.toolNames ?? []).includes("browser_fill_secret"),
              }))}
              busy={busy}
              error={opError}
              onCancel={() => {
                setOpError(null);
                setMode({ kind: "view" });
              }}
              onSave={async (body) => {
                const ok = await post({ action: "save", ...body });
                if (ok) {
                  setSelectedKey(null);
                  setMode({ kind: "view" });
                }
              }}
            />
          ) : selectedEntry?.kind === "signin" ? (
            <KeychainDetail
              item={selectedEntry.signIn}
              busy={busy}
              error={opError}
              onEdit={() => {
                setOpError(null);
                setMode({ kind: "edit", item: selectedEntry.signIn });
              }}
              onRemove={() => void remove(selectedEntry.signIn)}
              onChangeSite={(action, site) => changeSite(selectedEntry.signIn, action, site)}
            />
          ) : selectedEntry?.kind === "agentKey" ? (
            <AgentKeyDetail
              item={selectedEntry.agentKey}
              audience={data?.audiences?.[selectedEntry.agentKey.agentSlug] ?? null}
              busy={busy}
              error={opError}
              onEdit={() => {
                setOpError(null);
                setMode({ kind: "edit-key", item: selectedEntry.agentKey });
              }}
              onRemove={() => void removeAgentKey(selectedEntry.agentKey)}
            />
          ) : selectedEntry?.kind === "channel" ? (
            <ChannelDetail
              channel={selectedEntry.channel}
              audience={data?.audiences?.[selectedEntry.channel.agentSlug] ?? null}
              channelsHref={`${buildAgentDetailUrl(workspaceSlug, selectedEntry.channel.agentSlug)}?tab=channels`}
            />
          ) : selectedEntry?.kind === "key" ? (
            <div key={selectedEntry.provider.id} className="space-y-5">
              {selectedEntry.provider.items.length > 1 ? (
                <div className="space-y-3">
                  <div className="flex items-center gap-3">
                    <KeyProviderIcon secretKey={selectedEntry.provider.items[0].key} />
                    <h2 className="text-sm font-semibold">{selectedEntry.provider.label}</h2>
                  </div>
                  <p className="text-xs leading-5 text-muted-foreground">
                    {t("Shared AWS credentials for agents without their own connection. Set both access key fields; the default region is optional.")}
                  </p>
                  {selectedEntry.provider.incomplete ? (
                    <p className="text-xs text-amber-700 dark:text-amber-300">
                      {t("Add both the access key ID and secret access key to finish setup.")}
                    </p>
                  ) : null}
                  <p className="text-[11px] text-muted-foreground">
                    {apiKeys.canEdit ? t("Saved keys can't be displayed.") : t("Only the agent computer owner or admins can change these keys.")}
                  </p>
                  {selectedEntry.provider.items[0].usage?.consoleUrl ? (
                    <a
                      href={selectedEntry.provider.items[0].usage.consoleUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                    >
                      {t("How to get it")}<ExternalLink className="size-3" />
                    </a>
                  ) : null}
                </div>
              ) : null}
              {/* A key with several fields runs past the fold, so who can use it
                  goes first: a list row may have sent you here to answer a request. */}
              {selectedEntry.provider.items.length > 1 ? sharedKeyPanel(selectedEntry.provider) : null}
              {selectedEntry.provider.items.map((item) => (
                <div key={item.key} className={selectedEntry.provider.items.length > 1 ? "border-t pt-4" : undefined}>
                  <KeySecretDetail
                    item={item}
                    grouped={selectedEntry.provider.items.length > 1}
                    canEdit={apiKeys.canEdit}
                    disabled={Boolean(apiKeys.error || apiKeys.runtimeError || apiKeys.loading || apiKeys.busyKey)}
                    busy={apiKeys.busyKey === item.key}
                    error={null}
                    onSave={(value) => apiKeys.saveKey(item.key, value)}
                    onDelete={() => apiKeys.deleteKey(item.key)}
                  />
                </div>
              ))}
              {apiKeys.opError ? <p role="alert" className="text-xs text-rose-700 dark:text-rose-300">{apiKeys.opError}</p> : null}
              {selectedEntry.provider.items.length > 1 ? null : sharedKeyPanel(selectedEntry.provider)}
            </div>
          ) : selectedEntry?.kind === "slack" ? (
            <WorkspaceSlackDetail slack={slackCfg} canEdit={isPrivileged} />
          ) : selectedEntry?.kind === "googleApp" ? (
            <WorkspaceGoogleAppDetail app={googleApp} canEdit={isPrivileged} />
          ) : (
            <div className="flex h-full min-h-40 flex-col items-center justify-center gap-2 text-center">
              <KeyRound className="size-6 text-muted-foreground/50" />
              <p className="max-w-sm text-sm leading-relaxed text-muted-foreground">
                {t(
                  "Select an item to see its details. When a browser agent hits a login wall it can also ask for the sign-in right in the chat — what you enter there lands here.",
                )}
              </p>
            </div>
          )}
        </div>
      </div>

      <Dialog open={addingProvider} onOpenChange={setAddingProvider}>
        <DialogContent
          className="max-w-md"
          finalFocus={() => {
            if (!providerPicked.current) return true;
            // On phones the detail pane sits below the list. Bring the chosen
            // provider into view and move keyboard focus with it.
            detailPaneRef.current?.scrollIntoView({ block: "nearest" });
            return detailPaneRef.current;
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("Add provider")}</DialogTitle>
            <DialogDescription>{t("Choose a provider to add its API credentials.")}</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-1 gap-2 px-5 pb-5 pt-2 sm:grid-cols-2">
            {availableProviders.map((provider) => (
              <button
                key={provider.id}
                type="button"
                className="flex items-center gap-3 rounded-lg border p-3 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => {
                  providerPicked.current = true;
                  setQuery("");
                  selectEntry(provider.id);
                  setAddingProvider(false);
                }}
              >
                <KeyProviderIcon secretKey={provider.items[0].key} className="size-8 rounded-md p-1" />
                <span className="text-xs font-medium">{provider.label}</span>
              </button>
            ))}
          </div>
        </DialogContent>
      </Dialog>

      {/* The write-only / privacy rules matter, but not enough to hold page
          space — they live behind the header's "About security" link. */}
      <Dialog open={securityOpen} onOpenChange={setSecurityOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ShieldCheck className="size-4 text-muted-foreground" />
              {t("About security")}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3 px-5 pb-5 text-xs leading-5 text-muted-foreground">
            <p>
              {t(
                "Passwords are write-only: agents type them into pages without ever seeing them, and nothing here can display one back. Each sign-in belongs to one agent — its browser, its cookies, its sign-in.",
              )}
            </p>
            <p>
              {t(
                isLocalEdition()
                  ? "A sign-in is never handed on: deleting an agent deletes its sign-ins."
                  : "Sign-ins are private: you see only those of agents you own, and agent computer owners/admins can't see anyone else's. They are never handed on — deleting an agent or giving it to someone else deletes its sign-ins.",
              )}
            </p>
            <p>
              {t(
                isLocalEdition()
                  ? "A key on By approval only reaches the agents you approve. AWS, Salesforce, Supabase, Vercel and Cloudflare keys start that way, because an agent's commands can read them. Deleting an agent ends its approvals."
                  : "Shared keys are set by owners and admins. A key on By approval only reaches the agents they approve. AWS, Salesforce, Supabase, Vercel and Cloudflare keys start that way, because an agent's commands can read them. Deleting an agent or giving it to someone else ends its approvals.",
              )}
            </p>
          </div>
        </DialogContent>
      </Dialog>
    </SettingsPage>
  );
}

/**
 * The foot of Shared: the model keys (and the ChatGPT plan) are on Settings →
 * Providers. Someone who learned to add an OpenAI key here finds the way.
 */
function ProvidersPointerRow() {
  const t = useT();
  const workspaceSlug = useWorkspaceSlug();
  return (
    <button
      type="button"
      onClick={() => updateShellUrl(buildModuleUrl(workspaceSlug, "settings", "Providers"))}
      className="flex w-full items-center gap-2.5 px-3 py-3 text-left text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground"
    >
      <div className="flex size-8 shrink-0 items-center justify-center rounded-md border border-dashed bg-background">
        <ModelIcon className="size-4" />
      </div>
      <div className="min-w-0 flex-1">
        <span className="block truncate text-xs font-medium">{t("Model API keys and plans")}</span>
        <p className="truncate text-[11px]">{t("In Settings → Providers")}</p>
      </div>
      <ArrowRight className="size-3.5 shrink-0" />
    </button>
  );
}

/** The sticky divider between the keychain list's two groups. */
function GroupHeader({
  className,
  title,
  caption,
  action,
}: {
  className?: string;
  title: string;
  caption: string;
  action?: React.ReactNode;
}) {
  return (
    <div className={cn("sticky top-0 z-10 border-b bg-background px-3 py-2", className)}>
      <div className="flex min-h-7 items-center justify-between gap-2">
        <span className="text-xs font-semibold">{title}</span>
        {action}
      </div>
      <p className="text-[11px] leading-4 text-muted-foreground">{caption}</p>
    </div>
  );
}

/** One item of the Private group: what it is, and which agent it belongs to. */
function PrivateRow({
  active,
  onClick,
  icon,
  title,
  subtitle,
  agent,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  title: React.ReactNode;
  subtitle: string;
  agent: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex w-full items-center gap-2.5 px-3 py-3 text-left transition-colors hover:bg-muted/50",
        active && "bg-muted/70",
      )}
    >
      <div className="flex size-8 shrink-0 items-center justify-center rounded-md border bg-background">{icon}</div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-xs font-medium">{title}</div>
        <p className="truncate text-[11px] text-muted-foreground">{subtitle}</p>
      </div>
      <Badge
        variant="outline"
        title={agent}
        className="shrink-0 max-w-44 truncate px-1.5 text-[10px] font-medium text-muted-foreground"
      >
        {agent}
      </Badge>
    </button>
  );
}

/** The add form's first choice: a sign-in, or a key of the agent's own. */
function AddTypeChooser({
  value,
  onChange,
}: {
  value: "signin" | "key";
  onChange: (next: "signin" | "key") => void;
}) {
  const t = useT();
  return (
    <label className="block space-y-2">
      <span className="block text-sm font-medium">{t("Type")}</span>
      <SettingsSelect
        id="keychain-add-type"
        label={t("Type")}
        value={value}
        className="@md/agent:w-full"
        onValueChange={(next) => onChange(next === "key" ? "key" : "signin")}
        options={[
          { value: "signin", label: t("Website sign-in") },
          { value: "key", label: t("API key") },
        ]}
      />
    </label>
  );
}

function KeychainDetail({
  item,
  busy,
  error,
  onEdit,
  onRemove,
  onChangeSite,
}: {
  item: KeychainItem;
  busy: boolean;
  error: string | null;
  onEdit: () => void;
  onRemove: () => void;
  onChangeSite: (action: "allow" | "remove", site: string) => Promise<boolean>;
}) {
  const t = useT();
  const [copied, setCopied] = React.useState(false);

  const copyUsername = async () => {
    if (!item.username) return;
    try {
      await navigator.clipboard.writeText(item.username);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard unavailable (permissions); nothing to recover.
    }
  };

  return (
    <div className="flex h-full flex-col gap-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-lg border bg-background">
            <Globe className="size-5 text-muted-foreground" />
          </div>
          <div className="min-w-0">
            <h2 className="truncate font-mono text-sm font-semibold tracking-tight">{item.label}</h2>
            <p className="text-[11px] text-muted-foreground">
              {t("Used by {name}", { name: item.agentName ?? item.agentSlug })}
            </p>
          </div>
        </div>
        {item.canManage ? (
          <div className="flex shrink-0 items-center gap-1.5">
            <Button size="sm" variant="outline" className="h-7 gap-1 text-xs" onClick={onEdit} disabled={busy}>
              <Pencil className="size-3" />
              {t("Update")}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="h-7 gap-1 text-xs text-muted-foreground hover:text-rose-600 dark:hover:text-rose-400"
              onClick={onRemove}
              disabled={busy}
            >
              {busy ? <Loader2 className="size-3 animate-spin" /> : <Trash2 className="size-3" />}
              {t("Remove")}
            </Button>
          </div>
        ) : null}
      </div>

      <dl className="space-y-3 rounded-lg border bg-muted/20 p-3">
        <DetailRow label={t("Username")}>
          {item.username ? (
            <span className="flex items-center gap-1.5">
              <span className="truncate font-mono text-xs">{item.username}</span>
              <button
                type="button"
                aria-label={t("Copy username")}
                className="text-muted-foreground hover:text-foreground"
                onClick={() => void copyUsername()}
              >
                {copied ? <Check className="size-3 text-emerald-600" /> : <Copy className="size-3" />}
              </button>
            </span>
          ) : (
            <span className="text-xs text-muted-foreground">—</span>
          )}
        </DetailRow>
        <DetailRow label={t("Password")}>
          <span className="font-mono text-xs text-muted-foreground">{item.hint || "••••••••"}</span>
        </DetailRow>
        <DetailRow label={t("Site")}>
          {item.site ? (
            <a
              href={item.site}
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-1 truncate text-xs text-sky-700 underline-offset-2 hover:underline dark:text-sky-300"
            >
              <span className="truncate">{item.site}</span>
              <ExternalLink className="size-3 shrink-0" />
            </a>
          ) : (
            <span className="text-xs text-muted-foreground">—</span>
          )}
        </DetailRow>
        <DetailRow label={t("Updated")}>
          <span className="text-xs text-muted-foreground">
            {item.updatedAt ? new Date(item.updatedAt).toLocaleString() : "—"}
          </span>
        </DetailRow>
      </dl>

      <AllowedSitesSection
        key={itemKey(item)}
        sites={item.sites ?? []}
        canManage={item.canManage}
        busy={busy}
        onChangeSite={onChangeSite}
      />

      <p className="text-[11px] leading-4 text-muted-foreground">
        {t(
          "The password can be overwritten or removed, but never displayed — the agent types it into the page without seeing it.",
        )}
      </p>
      {error ? <p className="text-[11px] text-rose-700 dark:text-rose-300">{error}</p> : null}
    </div>
  );
}

/**
 * The sites a sign-in's password may be typed on (browser-signin-sites.ts).
 * The agent computer refuses every other page and asks the owner in the chat;
 * here the owner sees the list, removes a site, or adds one ahead of time.
 */
function AllowedSitesSection({
  sites,
  canManage,
  busy,
  onChangeSite,
}: {
  sites: string[];
  canManage: boolean;
  busy: boolean;
  onChangeSite: (action: "allow" | "remove", site: string) => Promise<boolean>;
}) {
  const t = useT();
  const [draft, setDraft] = React.useState("");
  const draftHost = signInSiteHost(draft);

  const add = async () => {
    if (!draftHost) return;
    if (await onChangeSite("allow", draftHost)) setDraft("");
  };

  return (
    <section className="space-y-2 rounded-lg border bg-muted/20 p-3" aria-label={t("Allowed sites")}>
      <div className="flex items-center gap-1.5">
        <ShieldCheck className="size-3.5 shrink-0 text-muted-foreground" />
        <h3 className="text-xs font-medium">{t("Allowed sites")}</h3>
      </div>
      <p className="text-[11px] leading-4 text-muted-foreground">
        {t("The agent types this password only on these sites. On any other site it asks you in the chat first.")}
      </p>
      {sites.length > 0 ? (
        <ul className="divide-y rounded-md border bg-background">
          {sites.map((host) => (
            <li key={host} className="flex items-center gap-2 px-2.5 py-1.5">
              <Globe className="size-3 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate font-mono text-xs">{host}</span>
              {canManage ? (
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-6 gap-1 px-1.5 text-[11px] text-muted-foreground hover:text-rose-600 dark:hover:text-rose-400"
                  aria-label={t("Remove {host}", { host })}
                  disabled={busy}
                  onClick={() => void onChangeSite("remove", host)}
                >
                  <Trash2 className="size-3" />
                  {t("Remove")}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[11px] text-muted-foreground">
          {t("No sites yet: the agent asks before typing this password anywhere.")}
        </p>
      )}
      {canManage ? (
        <form
          className="flex items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void add();
          }}
        >
          <Input
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder={t("Add a site, e.g. accounts.google.com")}
            aria-label={t("Add a site")}
            autoComplete="off"
            className="h-8 text-xs"
          />
          <Button
            type="submit"
            size="sm"
            variant="outline"
            className="h-8 shrink-0 gap-1 text-xs"
            disabled={busy || !draftHost || sites.includes(draftHost)}
          >
            <Plus className="size-3" />
            {t("Add")}
          </Button>
        </form>
      ) : null}
      {draft.trim() && !draftHost ? (
        <p className="text-[11px] text-rose-700 dark:text-rose-300">{t("That isn't a website address.")}</p>
      ) : null}
    </section>
  );
}

function KeychainForm({
  leading,
  mode,
  agents,
  busy,
  error,
  onCancel,
  onSave,
}: {
  /** Rendered under the heading: the add form's type chooser. */
  leading?: React.ReactNode;
  mode: { kind: "add" } | { kind: "edit"; item: KeychainItem };
  agents: { slug: string; name: string; browser: boolean }[];
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onSave: (body: Record<string, string>) => Promise<void>;
}) {
  const t = useT();
  const editing = mode.kind === "edit" ? mode.item : null;
  // Browser-capable agents first: a sign-in only does anything for an agent
  // that can type it (`browser_fill_secret`).
  const sortedAgents = React.useMemo(
    () =>
      [...agents].sort(
        (a, b) => Number(b.browser) - Number(a.browser) || a.name.localeCompare(b.name),
      ),
    [agents],
  );
  const [agentSlug, setAgentSlug] = React.useState(
    editing?.agentSlug ?? sortedAgents.find((agent) => agent.browser)?.slug ?? "",
  );
  const [label, setLabel] = React.useState(editing?.label ?? "");
  const [username, setUsername] = React.useState(editing?.username ?? "");
  const [site, setSite] = React.useState(editing?.site ?? "");
  const [password, setPassword] = React.useState("");

  const submit = async () => {
    if (!agentSlug || !label.trim() || !password) return;
    await onSave({
      agentSlug,
      label: label.trim(),
      value: password,
      ...(username.trim() ? { username: username.trim() } : {}),
      ...(site.trim() ? { site: site.trim() } : {}),
    });
    // Regardless of outcome, no live secret stays in the DOM.
    setPassword("");
  };

  return (
    <div className="flex max-w-3xl flex-col gap-5">
      <h2 className="text-sm font-semibold tracking-tight">
        {editing ? t("Update sign-in") : t("Add something private")}
      </h2>
      <div className="grid gap-5 xl:grid-cols-2">
        {leading}
        <label className="block space-y-2">
          <span className="block text-sm font-medium">{t("Agent")}</span>
          <SettingsSelect id="keychain-agent" label={t("Agent")} value={agentSlug}
            className="@md/agent:w-full"
            onValueChange={setAgentSlug} disabled={Boolean(editing)}
            options={[
              { value: "", label: editing?.slugSegment ?? t("Choose an agent") },
              ...sortedAgents.map((agent) => ({
                value: agent.slug,
                label: agent.browser ? agent.name : `${agent.name} — ${t("no browser")}`,
              })),
            ]}
          />
        </label>
        <label className="block space-y-2">
          <span className="text-sm font-medium">
            {t("Name, e.g. the site")}
          </span>
          <Input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            disabled={Boolean(editing)}
            autoComplete="off"
            className="h-9"
          />
        </label>
        <label className="block space-y-2">
          <span className="text-sm font-medium">
            {t("Email or username")}
          </span>
          <Input
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete="off"
            className="h-9"
          />
        </label>
        <label className="block space-y-2">
          <span className="text-sm font-medium">{t("Sign-in page URL")}</span>
          <Input
            value={site}
            onChange={(e) => setSite(e.target.value)}
            placeholder="https://"
            autoComplete="off"
            className="h-9"
          />
        </label>
        <label className="block space-y-2">
          <span className="text-sm font-medium">{t("Password")}</span>
          <Input
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            type="password"
            autoComplete="new-password"
            className="h-9 font-mono text-sm"
          />
          {editing ? (
            <p className="text-[11px] leading-4 text-muted-foreground">
              {t("Saved passwords can't be shown — enter it again to update this sign-in.")}
            </p>
          ) : null}
        </label>
      </div>
      {error ? <p className="text-[11px] text-rose-700 dark:text-rose-300">{error}</p> : null}
      <div className="flex items-center gap-2">
        <Button
          size="sm"
          className="gap-1.5"
          disabled={busy || !agentSlug || !label.trim() || !password}
          onClick={() => void submit()}
        >
          {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}
          {busy ? t("Saving…") : t("Save sign-in")}
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel} disabled={busy}>
          {t("Cancel")}
        </Button>
      </div>
    </div>
  );
}
