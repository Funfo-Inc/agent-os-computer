import type { KeychainKeyItem, RuntimeSecret } from "./runtime-secrets";

export type KeychainProvider = {
  id: string;
  label: string;
  items: KeychainKeyItem[];
  configured: boolean;
  incomplete: boolean;
  blocked: boolean;
  preview: RuntimeSecret | null;
};

export function isKeyConfigured(item: KeychainKeyItem): boolean {
  return Boolean(item.secret && item.secret.length > 0);
}

/** Keep every field in the detail pane, but only saved providers in the list. */
export function groupKeychainProviders(items: KeychainKeyItem[]): KeychainProvider[] {
  const groups = new Map<string, KeychainKeyItem[]>();
  for (const item of items) {
    const provider = item.usage?.provider ?? item.key;
    const group = groups.get(provider) ?? [];
    group.push(item);
    groups.set(provider, group);
  }

  return Array.from(groups, ([label, fields]) => {
    const configured = fields.some(isKeyConfigured);
    const incomplete = label === "AWS" && configured &&
      !["AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY"].every((key) =>
        fields.some((item) => item.key === key && isKeyConfigured(item)),
      );
    return {
      id: `provider:${label}`,
      label,
      items: fields,
      configured,
      incomplete,
      blocked: fields.some((item) => item.blocked),
      // Never use the AWS secret half or region as the connection's preview.
      preview: fields.find((item) =>
        isKeyConfigured(item) && (label !== "AWS" || item.key === "AWS_ACCESS_KEY_ID"),
      )?.secret ?? null,
    };
  });
}

/**
 * The list shows saved providers, plus any provider an agent can't run without
 * until its key is set. The rest wait in the Add provider picker; a missing key
 * that blocks an agent is the one thing the list must not hide, or the rail's
 * "Add keys" lands on a page that never names the key it asked for.
 */
export function isListedProvider(provider: KeychainProvider): boolean {
  return provider.configured || provider.blocked;
}

/**
 * The model API keys. They live on Settings → Providers, beside the ChatGPT
 * plan (and, in a local edition, Codex and Claude Code), not in Keychain:
 * Providers is where an agent's model comes from, Keychain is what its tools
 * and sign-ins use. Gemini is not here: no model in the picker bills to it,
 * so it is a tool key (Gemini URL context) and stays in Keychain.
 */
export const MODEL_PROVIDER_KEYS: readonly string[] = ["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "OPENROUTER_API_KEY"];

export function isModelProviderKey(key: string): boolean {
  return MODEL_PROVIDER_KEYS.includes(key);
}

/** A provider whose key is a model key (`MODEL_PROVIDER_KEYS`). */
export function isModelProvider(provider: KeychainProvider): boolean {
  return provider.items.some((item) => isModelProviderKey(item.key));
}

/** The settings page that holds `key`: Providers for a model key, Keychain for the rest. */
export type KeySettingsItem = "Providers" | "Keychain";

export function settingsItemForKey(key: string): KeySettingsItem {
  return isModelProviderKey(key) ? "Providers" : "Keychain";
}

/** The provider that holds `key`, so a link to one key opens its provider. */
export function providerForKey(
  providers: readonly KeychainProvider[],
  key: string,
): KeychainProvider | null {
  return providers.find((provider) => provider.items.some((item) => item.key === key)) ?? null;
}

/**
 * Asks an open Keychain or Providers page to show one key (`detail.key`, e.g.
 * `ELEVENLABS_API_KEY`). Send it with `requestKeychainKey`, which also reaches
 * a page that isn't open yet. Each page shows only its own keys
 * (`settingsItemForKey`).
 */
export const KEYCHAIN_SELECT_EVENT = "agent-os:keychain-select";

let requestedKey: string | null = null;

/**
 * Opens Keychain or Providers on one key: now when it is open, and when it
 * opens otherwise. A key button calls this (through `openKeySettings`) and
 * then goes to the page that holds the key. Without it a Keychain that opens
 * shows the first key any agent is missing, which is not always the one the
 * button was about (an agent missing its ElevenLabs key, on a computer also
 * missing a model's key).
 */
export function requestKeychainKey(key: string): void {
  requestedKey = key;
  window.dispatchEvent(new CustomEvent(KEYCHAIN_SELECT_EVENT, { detail: { key } }));
}

/**
 * The key last asked for and not shown yet, when it belongs on `item`. Reading
 * it forgets it; a key for the other page stays for that page.
 */
export function takeRequestedKeychainKey(item: KeySettingsItem = "Keychain"): string | null {
  const key = requestedKey;
  if (key === null || settingsItemForKey(key) !== item) return null;
  requestedKey = null;
  return key;
}
