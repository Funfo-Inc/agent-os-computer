/**
 * Format an LLM identifier for display in user-facing UI.
 *
 * Internally we use Vercel AI SDK's `provider/model` identifier shape
 * (e.g. `openai/gpt-5.5`, `anthropic/claude-opus-4-7`). That's the
 * right thing to *store* — it's
 * unambiguous across providers — but in cramped UI surfaces (composer
 * bar pill, chat-left-panel hint, agent overview list, version
 * history) the provider prefix steals horizontal space that the
 * actually-distinguishing slug needs.
 *
 * This helper strips just the provider segment — except for `codex/*`,
 * where the prefix IS the distinguishing information: `codex/gpt-5.6-sol`
 * runs on the workspace's ChatGPT subscription while `openai/gpt-5.6-sol`
 * bills its OpenAI API key, and stripping both to "gpt-5.6-sol" would make
 * the two lanes indistinguishable. If the input contains
 * no slash (e.g. legacy "OpenAI", "Anthropic" strings still floating
 * around the demo data) it's returned untouched so we never blank out
 * a label.
 *
 * Keep this purely cosmetic — never use it for storage, equality
 * checks, or backend payloads.
 */
export function formatModelDisplayName(model: string | null | undefined): string {
  if (!model) return "";
  const trimmed = model.trim();
  if (!trimmed) return "";
  if (trimmed.toLowerCase().startsWith("codex/")) return trimmed;
  const lastSlash = trimmed.lastIndexOf("/");
  if (lastSlash < 0 || lastSlash === trimmed.length - 1) return trimmed;
  return trimmed.slice(lastSlash + 1);
}
