// Models reached through OpenRouter, on the agent computer's OPENROUTER_API_KEY.
//
// Dependency-free on purpose (like model-lanes.ts), so the control plane's
// eval gateway can share the id rule through a parity test.
//
// An id is `openrouter/<vendor>/<model>`, the OpenRouter model id behind the
// `openrouter/` prefix Mastra's model router already understands — for example
// `openrouter/deepseek/deepseek-v4.1-flash-1017`. OpenRouter normally picks
// whichever of a model's providers is cheapest or fastest at the moment, and
// those differ in quantization, data handling and tool-call support. A
// `@<provider>` suffix pins one provider with no fallback, which is what a
// test comparing models needs and what an operator who cares where prompts go
// wants: `openrouter/deepseek/deepseek-v4.1-flash-1017@digitalocean`. The
// suffix is ours: it is stripped before the id reaches OpenRouter and sent as
// the request's `provider: { only: [...], allow_fallbacks: false }`.

/** `openrouter/<vendor>/<model>`, optionally `@<provider slug>`. */
export const OPENROUTER_MODEL_PATTERN =
  /^openrouter\/[a-z0-9][a-z0-9._-]{0,60}\/[a-zA-Z0-9][a-zA-Z0-9._:-]{0,120}(?:@[a-z0-9][a-z0-9._/-]{0,60})?$/;

export type OpenRouterModel = {
  /** The id Mastra's router resolves: `openrouter/<vendor>/<model>`, no suffix. */
  routerId: string;
  /** The one provider requests may use, or null to let OpenRouter route. */
  provider: string | null;
};

export function isOpenRouterModel(model: string | null | undefined): boolean {
  return typeof model === "string" && model.trim().toLowerCase().startsWith("openrouter/");
}

/** The parts of an OpenRouter model id, or null for any other (or malformed) id. */
export function parseOpenRouterModel(model: string | null | undefined): OpenRouterModel | null {
  if (typeof model !== "string") return null;
  const id = model.trim();
  if (!OPENROUTER_MODEL_PATTERN.test(id)) return null;
  const at = id.indexOf("@");
  return at === -1
    ? { routerId: id, provider: null }
    : { routerId: id.slice(0, at), provider: id.slice(at + 1) };
}

/**
 * Per-request options for an OpenRouter model: the provider pin, if any.
 * The OpenRouter provider spreads `providerOptions.openrouter` into the
 * request body, so this becomes `"provider": { "only": [...] }` on the wire.
 */
export function openRouterProviderOptions(
  model: string,
): { openrouter: { provider: { only: string[]; allow_fallbacks: false } } } | undefined {
  const parsed = parseOpenRouterModel(model);
  if (!parsed?.provider) return undefined;
  return { openrouter: { provider: { only: [parsed.provider], allow_fallbacks: false } } };
}
