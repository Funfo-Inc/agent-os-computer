/**
 * A value saved as a model provider's API key that cannot be one. Checked where
 * Settings → Keychain saves a key (the runtime-secrets route), and before that
 * in the screens that save one, so the person reads why in their language.
 *
 * Only the Anthropic key has a check: a person once saved a document title as
 * it, and every agent and every Claude Code run on it then failed in ways that
 * never named the key. The pattern is the agent computer's own
 * (apps/mastra-runtime/src/anthropic-key-format.ts, tested to match).
 */
export const ANTHROPIC_API_KEY_RE = /^sk-ant-[A-Za-z0-9_-]+$/;

export const NOT_AN_ANTHROPIC_KEY =
  "That isn't an Anthropic API key. Anthropic API keys start with sk-ant-: copy the whole key from the API keys page of the Claude Console.";

/** Why `value` can't be saved as `key`, or null when it can (removing a key always can). */
export function providerKeyValueError(key: string, value: string | null): string | null {
  if (value === null || key !== "ANTHROPIC_API_KEY") return null;
  return ANTHROPIC_API_KEY_RE.test(value.trim()) ? null : NOT_AN_ANTHROPIC_KEY;
}
