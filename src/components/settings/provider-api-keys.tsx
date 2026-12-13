"use client";

import { Plus } from "lucide-react";
import * as React from "react";

import {
  KEYCHAIN_SELECT_EVENT,
  groupKeychainProviders,
  isListedProvider,
  isModelProvider,
  providerForKey,
  settingsItemForKey,
  takeRequestedKeychainKey,
  type KeychainProvider,
} from "@/components/settings/keychain-providers";
import { SharedKeyAccessPanel, useSharedKeyAccess } from "@/components/settings/keychain-shared-access";
import { KeyProviderIcon, KeySecretDetail, useKeychainApiKeys } from "@/components/settings/runtime-secrets";
import { buildModuleUrl, updateShellUrl } from "@/components/shell/navigation";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { sharedKeyIdForProvider } from "@/lib/connections/shared-key-catalog";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/**
 * Settings → Providers → API keys, in both editions: the model API keys
 * (`MODEL_PROVIDER_KEYS`: OpenAI, Anthropic, OpenRouter), each with the same
 * detail and "Who can use it" the Keychain gives its keys. A saved key, and a
 * key an agent is waiting for, is a card; the others wait behind an Add button
 * each. A key button elsewhere (`openKeySettings`) opens the page on its key:
 * the card shows, scrolls into view and, while the key is unset, opens on the
 * value box.
 *
 * `reloadKey` is the page's Refresh.
 */
export function ProviderApiKeys({ reloadKey }: { reloadKey: number }) {
  const t = useT();
  const apiKeys = useKeychainApiKeys({ reloadKey });
  const sharedAccess = useSharedKeyAccess({ reloadKey });

  const providers = React.useMemo(
    () => groupKeychainProviders(apiKeys.keyItems).filter(isModelProvider),
    [apiKeys.keyItems],
  );
  // Providers someone asked for on this visit (Add, or a key button), each
  // with how many times: the count remounts the card on its value box.
  const [asked, setAsked] = React.useState<Readonly<Record<string, number>>>({});
  const [scrollTo, setScrollTo] = React.useState<string | null>(null);
  const cards = React.useRef(new Map<string, HTMLElement>());

  const ask = React.useCallback((id: string) => {
    setAsked((prev) => ({ ...prev, [id]: (prev[id] ?? 0) + 1 }));
    setScrollTo(id);
  }, []);

  const loading = apiKeys.loading || apiKeys.refreshing;
  const listed = providers.filter((provider) => isListedProvider(provider) || asked[provider.id]);
  const addable = apiKeys.canEdit && !loading ? providers.filter((provider) => !listed.includes(provider)) : [];

  // A key button names a key (`requestKeychainKey`). This page hears it while
  // open, and picks up one asked for just before it opened. A key that belongs
  // in Keychain is left for Keychain.
  const [wantedKey, setWantedKey] = React.useState<string | null>(null);
  React.useEffect(() => {
    const requested = takeRequestedKeychainKey("Providers");
    if (requested) setWantedKey(requested);
    const onSelect = (event: Event) => {
      const key = (event as CustomEvent<{ key?: unknown }>).detail?.key;
      if (typeof key !== "string" || settingsItemForKey(key) !== "Providers") return;
      // Shown now, so it is not shown again the next time the page opens.
      takeRequestedKeychainKey("Providers");
      setWantedKey(key);
    };
    window.addEventListener(KEYCHAIN_SELECT_EVENT, onSelect);
    return () => window.removeEventListener(KEYCHAIN_SELECT_EVENT, onSelect);
  }, []);
  React.useEffect(() => {
    // Until the keys load, every key reads as unset.
    if (!wantedKey || apiKeys.loading) return;
    setWantedKey(null);
    const provider = providerForKey(providers, wantedKey);
    if (provider) ask(provider.id);
  }, [wantedKey, apiKeys.loading, providers, ask]);

  React.useEffect(() => {
    if (!scrollTo) return;
    const card = cards.current.get(scrollTo);
    if (!card) return;
    setScrollTo(null);
    card.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [scrollTo, listed]);

  return (
    <section className="flex flex-col gap-3" aria-labelledby="provider-api-keys-title">
      <div>
        <h2 id="provider-api-keys-title" className="text-sm font-semibold tracking-tight">
          {t("API keys")}
        </h2>
        <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
          {t("Billed per use by each provider. For every agent, or only the ones you approve.")}
        </p>
      </div>

      {apiKeys.error ? (
        <p className="text-xs text-rose-700 dark:text-rose-300">
          {t("Failed to load secrets:")} {apiKeys.error}
        </p>
      ) : apiKeys.runtimeError ? (
        <p className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
          {t("Dynamic agent computer secrets are unavailable ({error}). Update the tenant agent computer and try again.", {
            error: apiKeys.runtimeError,
          })}
        </p>
      ) : null}

      {loading ? (
        <Skeleton className="h-28 w-full rounded-xl" />
      ) : listed.length === 0 && addable.length === 0 && !apiKeys.error ? (
        <p className="rounded-xl border px-4 py-3 text-xs text-muted-foreground">{t("No API keys yet.")}</p>
      ) : (
        listed.map((provider) => (
          <ProviderKeyCard
            key={`${provider.id}:${asked[provider.id] ?? 0}`}
            provider={provider}
            ref={(node) => {
              if (node) cards.current.set(provider.id, node);
              else cards.current.delete(provider.id);
            }}
            startEditing={Boolean(asked[provider.id]) && !provider.configured}
            apiKeys={apiKeys}
            sharedAccess={sharedAccess}
          />
        ))
      )}
      {apiKeys.opError ? (
        <p role="alert" className="text-xs text-rose-700 dark:text-rose-300">
          {apiKeys.opError}
        </p>
      ) : null}

      {addable.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {addable.map((provider) => (
            <Button
              key={provider.id}
              size="sm"
              variant="outline"
              className="gap-1.5"
              aria-label={`${t("Add provider")}: ${provider.label}`}
              disabled={Boolean(apiKeys.error || apiKeys.runtimeError)}
              onClick={() => ask(provider.id)}
            >
              <Plus className="size-3.5" />
              <KeyProviderIcon secretKey={provider.items[0].key} className="size-4 rounded-sm border-0 p-0" />
              {provider.label}
            </Button>
          ))}
        </div>
      ) : null}
    </section>
  );
}

function ProviderKeyCard({
  provider,
  ref,
  startEditing,
  apiKeys,
  sharedAccess,
}: {
  provider: KeychainProvider;
  ref: React.Ref<HTMLDivElement>;
  startEditing: boolean;
  apiKeys: ReturnType<typeof useKeychainApiKeys>;
  sharedAccess: ReturnType<typeof useSharedKeyAccess>;
}) {
  const sharedId = sharedKeyIdForProvider(provider.label);
  return (
    <div
      ref={ref}
      className={cn(
        "flex scroll-m-4 flex-col gap-4 rounded-xl border bg-card p-5",
        provider.blocked && "border-amber-500/40",
      )}
    >
      {provider.items.map((item) => (
        <KeySecretDetail
          key={item.key}
          item={item}
          startEditing={startEditing}
          canEdit={apiKeys.canEdit}
          disabled={Boolean(apiKeys.error || apiKeys.runtimeError || apiKeys.loading || apiKeys.busyKey)}
          busy={apiKeys.busyKey === item.key}
          error={null}
          onSave={(value) => apiKeys.saveKey(item.key, value)}
          onDelete={() => apiKeys.deleteKey(item.key)}
        />
      ))}
      {provider.configured && sharedId ? (
        <SharedKeyAccessPanel key={sharedId} id={sharedId} access={sharedAccess} />
      ) : null}
    </div>
  );
}

/** The foot of a Providers page: every other key, and the sign-ins, are in Keychain. */
export function KeychainPointer() {
  const t = useT();
  const workspaceSlug = useWorkspaceSlug();
  return (
    <p className="text-xs text-muted-foreground">
      {t("Keys for tools, such as ElevenLabs, and website sign-ins are in Keychain.")}{" "}
      <button
        type="button"
        onClick={() => updateShellUrl(buildModuleUrl(workspaceSlug, "settings", "Keychain"))}
        className="rounded-sm font-medium text-foreground underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
      >
        {t("Open Keychain")}
      </button>
    </p>
  );
}
