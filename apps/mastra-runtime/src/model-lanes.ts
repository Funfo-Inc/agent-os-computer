// The model ladder of each lane, most capable first.
//
// Deliberately dependency-free (no imports at all), like voice/models.ts: the
// control plane keeps its picker (src/lib/models/model-catalog.ts) in step
// with this table through a parity test that imports THIS file across the
// package boundary, and the root CI job does not install the runtime's
// node_modules — so anything imported here would fail that job.

/**
 * A lane is one credential the runtime spends: the workspace's ChatGPT
 * subscription (`codex/*`), its OpenAI API key (`openai/*`), or its
 * Anthropic API key (`anthropic/*`). Within a lane the models are listed in
 * the picker's order — the most capable first, the cheapest last — which is
 * also the order the overload fallback walks (lane-fallback-model.ts): when
 * an agent's model can't take a request, the same request goes to the
 * strongest other model the same credential can reach, then on down the
 * ladder.
 *
 * Mirror of `MODEL_GROUPS` in the control plane's model-catalog.ts (the
 * parity test in src/lib/models/model-lanes.test.ts fails when they drift).
 * A model absent here — a custom id typed into the picker — has no lane and
 * gets no fallback; that agent behaves exactly as before.
 */
export const MODEL_LANES: Readonly<Record<string, readonly string[]>> = {
  codex: [
    "codex/gpt-6.3-astra",
    "codex/gpt-6.2-astra",
    "codex/gpt-6.2-sol",
    "codex/gpt-6-astra",
    "codex/gpt-6.1-sol",
    "codex/gpt-6.1-terra",
    "codex/gpt-6-sol",
    "codex/gpt-6-luna",
    "codex/gpt-5.6-sol",
    "codex/gpt-5.6-terra",
    "codex/gpt-5.6-luna",
  ],
  openai: [
    "openai/gpt-6.3-astra",
    "openai/gpt-6.2-astra",
    "openai/gpt-6.2-sol",
    "openai/gpt-6-astra",
    "openai/gpt-6.1-sol",
    "openai/gpt-6.1-terra",
    "openai/gpt-6-sol",
    "openai/gpt-6-luna",
    "openai/gpt-5.6-sol",
    "openai/gpt-5.6-terra",
    "openai/gpt-5.6-luna",
  ],
  anthropic: [
    "anthropic/claude-fable-5-1",
    "anthropic/claude-opus-5-5",
    "anthropic/claude-sonnet-5-5",
    "anthropic/claude-haiku-5-5",
  ],
};

/**
 * The lane a catalog model belongs to (its `provider/` prefix), or null for
 * an id the table doesn't list.
 */
export function modelLane(model: string | null | undefined): string | null {
  if (typeof model !== "string") return null;
  const id = model.trim();
  const slash = id.indexOf("/");
  if (slash <= 0) return null;
  const lane = id.slice(0, slash).toLowerCase();
  return MODEL_LANES[lane]?.includes(id) ? lane : null;
}

/**
 * The other models on `model`'s lane, strongest first — the order the
 * overload fallback tries them. Empty for a model the table doesn't list.
 */
export function laneFallbackCandidates(model: string | null | undefined): string[] {
  const lane = modelLane(model);
  if (!lane || typeof model !== "string") return [];
  const id = model.trim();
  return (MODEL_LANES[lane] ?? []).filter((candidate) => candidate !== id);
}
