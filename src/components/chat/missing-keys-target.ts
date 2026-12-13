import { ANTHROPIC_API_KEY, OPENAI_API_KEY } from "@/components/onboarding/local/provider-step";
import { settingsItemForKey, type KeySettingsItem } from "@/components/settings/keychain-providers";

/**
 * Where a key button ("API key needed" above a chat, the key in the icon
 * rail) takes the person.
 *
 * The settings page that holds the first missing key, opened on it: Providers
 * for a model key (OpenAI, Anthropic, OpenRouter), Keychain for the rest
 * (`settingsItemForKey`). One exception, in a local edition only: when all
 * that is missing is a model's key that the welcome's model step can set, the
 * button opens that step, where a ChatGPT plan is chosen with one click.
 *
 * A key the model step has no box for (ElevenLabs, Exa, OpenRouter) goes to
 * its page, and so does an OpenAI key that only a tool needs: the agents then
 * have a model already, and the step is about choosing one. With both kinds
 * missing the button opens the other key's page first; once that is saved,
 * the same button opens the model step.
 */
export type MissingKeysTarget =
  | { kind: "settings"; item: KeySettingsItem; key: string }
  | { kind: "model-step" };

/** The keys the local edition's model step has a box for (`model-step.tsx`). */
const MODEL_STEP_KEYS: ReadonlySet<string> = new Set([OPENAI_API_KEY, ANTHROPIC_API_KEY]);

export function missingKeysTarget({
  local,
  missingKeys,
  modelKeys,
}: {
  local: boolean;
  /** The unset keys the agents are waiting for, in the order they are shown. */
  missingKeys: readonly string[];
  /** The keys these agents' models are billed to (`requiredKeyForModel`). */
  modelKeys: ReadonlySet<string>;
}): MissingKeysTarget | null {
  if (missingKeys.length === 0) return null;
  const open = (key: string): MissingKeysTarget => ({ kind: "settings", item: settingsItemForKey(key), key });
  if (!local) return open(missingKeys[0]);
  const forSettings = missingKeys.find((key) => !(MODEL_STEP_KEYS.has(key) && modelKeys.has(key)));
  return forSettings ? open(forSettings) : { kind: "model-step" };
}
