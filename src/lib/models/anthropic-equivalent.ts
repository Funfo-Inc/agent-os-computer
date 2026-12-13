/**
 * The Anthropic model that stands in for an OpenAI one, tier for tier, on an
 * agent computer that runs on an Anthropic key and has no OpenAI key.
 *
 * Every agent we seed (the managers, the specialists) names an `openai/*`
 * model. On such an agent computer that model cannot run, so the seed paths
 * write this one instead (`preferredSeedModel`), the way a computer with a
 * ChatGPT subscription gets the `codex/*` twin.
 *
 * The tiers are the model picker's own (model-catalog.ts): Astra is the
 * frontier model, as Fable is; Sol sits under it, as Opus does; Terra is the
 * balanced default, as Sonnet is; Luna is the low-cost one, as Haiku is.
 */
const ANTHROPIC_BY_TIER = {
  astra: "anthropic/claude-fable-5-1",
  sol: "anthropic/claude-opus-5-5",
  terra: "anthropic/claude-sonnet-5-5",
  luna: "anthropic/claude-haiku-5-5",
} as const;

/** What an OpenAI model with no tier in its name maps to: the balanced default. */
export const ANTHROPIC_DEFAULT_MODEL = ANTHROPIC_BY_TIER.terra;

/**
 * The Anthropic stand-in for an `openai/*` model, or null for anything that
 * should be left alone: a model already on another provider, which somebody
 * chose.
 */
export function anthropicEquivalentModel(model: string | null | undefined): string | null {
  if (typeof model !== "string") return null;
  const trimmed = model.trim();
  if (!trimmed.startsWith("openai/")) return null;
  const tier = trimmed.slice(trimmed.lastIndexOf("-") + 1) as keyof typeof ANTHROPIC_BY_TIER;
  return ANTHROPIC_BY_TIER[tier] ?? ANTHROPIC_DEFAULT_MODEL;
}

/**
 * Whether an agent computer's agents should be moved onto Anthropic models
 * now: it has an Anthropic key and no other way to run the OpenAI models its
 * agents name. With an OpenAI key or a ChatGPT subscription the agents already
 * run, and the Anthropic key is one more key that nothing is moved for.
 *
 * The Mac app's welcome asks this when a person leaves its model step with
 * only an Anthropic key saved (`switch-to-anthropic` route).
 */
export type AnthropicMoveDecision = "move" | "no-anthropic-key" | "has-openai";

export function anthropicMoveDecision(input: {
  anthropicKeySaved: boolean;
  openaiKeySaved: boolean;
  chatgptConnected: boolean;
}): AnthropicMoveDecision {
  if (!input.anthropicKeySaved) return "no-anthropic-key";
  if (input.openaiKeySaved || input.chatgptConnected) return "has-openai";
  return "move";
}
