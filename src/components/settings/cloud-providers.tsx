"use client";

import * as React from "react";

import { CodexSubscriptionDetail, useCodexSubscription } from "@/components/settings/codex-subscription";
import { KeychainPointer, ProviderApiKeys } from "@/components/settings/provider-api-keys";
import { SettingsPage, SettingsRefreshButton } from "@/components/settings/settings-page";
import { useT } from "@/lib/i18n";

/**
 * Settings → Providers in the cloud: where the agents' models come from. The
 * ChatGPT plan (connect, fallback model, token usage), then the model API keys
 * (`ProviderApiKeys`). Every other key, and the sign-ins, are in Keychain.
 *
 * The Mac app's page is `LocalProvidersSettings`: Codex and Claude Code as
 * they are set up on the Mac, then the same API keys.
 *
 * Members see it read-only, as they see Keychain: the routes refuse their
 * writes, and each card hides what they can't do.
 */
export function CloudProvidersSettings() {
  const t = useT();
  const [reloadKey, setReloadKey] = React.useState(0);
  // Refreshed by the button below, not by `reloadKey`, so its own request is
  // the one the spinner waits for.
  const codexSub = useCodexSubscription({});
  const [refreshing, setRefreshing] = React.useState(false);

  const refresh = async () => {
    setReloadKey((key) => key + 1);
    setRefreshing(true);
    try {
      await codexSub.refresh();
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <SettingsPage
      title={t("Providers")}
      description={t("Where your agents' models come from: your ChatGPT plan, or API keys billed by each provider.")}
      actions={<SettingsRefreshButton onClick={() => void refresh()} loading={refreshing} />}
    >
      <section className="rounded-xl border bg-card p-5">
        <CodexSubscriptionDetail sub={codexSub} />
      </section>
      <ProviderApiKeys reloadKey={reloadKey} />
      <KeychainPointer />
    </SettingsPage>
  );
}
