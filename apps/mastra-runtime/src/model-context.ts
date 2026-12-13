/**
 * Model context windows and the per-agent context token budget derived from
 * them. Replaces the old fixed 180k `CONTEXT_TOKEN_BUDGET`: the budget the
 * token limiter enforces is now HALF the serving model's context window, so
 * a 1M-window agent gets real headroom instead of the smallest-window
 * ceiling, and a 200k-window agent keeps ample room for the turn's own
 * output, reasoning, and provider-side bookkeeping.
 *
 * Windows are resolved from the stored model id (`openai/gpt-5.6-sol`,
 * `codex/gpt-5.5`, `anthropic/claude-sonnet-4-6`) by first-prefix match
 * against the ordered rules below — most specific first, so a family with
 * a smaller window than its provider's default (Claude Haiku 4.5) resolves
 * correctly. Windows per current provider docs: Anthropic Opus/Sonnet (4.6+)
 * and Haiku 5.5 are 1M with Haiku 4.5 at 200k (no 1M option — models
 * overview, checked 2026-11-05); the `openai/*` and `gemini/*` API tiers are
 * 1M-class.
 *
 * `codex/*` is the same models served through the ChatGPT subscription,
 * whose windows come from the Codex model catalog
 * (openai/codex `codex-rs/models-manager/models.json`, 2026-09-22): each
 * model has a default input window (`context_window`, 272k across the
 * lineup) and a ceiling a client may raise it to (`max_context_window`).
 * A window here counts input plus the 128k reserved output, so GPT-6,
 * GPT-6.1, GPT-6.2, GPT-6.3 and GPT-5.6 — 872k input — are 1M, budget 500k. Every `codex/` id resolves
 * there: GPT-5.5 and GPT-5.4 (272k input) are out of the model picker and
 * the seeds, so they get no row of their own; an agent still stored on
 * one should move to a current model. This runtime calls the backend directly
 * (`codex-model.ts`), so no client-side default binds it — but input past
 * 272k is where a subscription session is documented to meter at a higher
 * rate, so a long GPT-6/5.6 thread spends the tenant's plan faster there.
 *
 * When a family's window is uncertain, resolve LOW: too small only trims
 * history earlier, too large can blow a real window mid-turn.
 */

/**
 * Fallback window for model ids with an unknown prefix — the smallest
 * window we deploy, so an unrecognized model is never over-budgeted. This
 * is the floor that matters for the 2026-08-02 incident class (a thread
 * accumulating past the model window): resolving too SMALL merely trims
 * history earlier, resolving too LARGE is what could blow a window.
 */
export const DEFAULT_CONTEXT_WINDOW_TOKENS = 200_000;

// Ordered: first match wins, so family-specific rows precede their
// provider's default row.
const MODEL_CONTEXT_WINDOWS: ReadonlyArray<readonly [string, number]> = [
  // Claude Haiku 4.5 is the 200k exception in an otherwise 1M Anthropic lineup
  // (out of the picker, but agents can still be stored on it).
  ["anthropic/claude-haiku-4", 200_000],
  ["anthropic/", 1_000_000],
  ["openai/", 1_000_000],
  // Same models as openai/ over the ChatGPT subscription, windowed by the
  // Codex catalog's ceiling (see module doc): 872k input + 128k output.
  ["codex/", 1_000_000],
  ["gemini/", 1_000_000],
  // Through OpenRouter (openrouter-model.ts): every DeepSeek V4 variant there
  // lists a 1,048,576-token window. Other OpenRouter models keep the default.
  ["openrouter/deepseek/deepseek-v4", 1_000_000],
];

/** Context window of the model id's family (first prefix match wins). */
export function contextWindowForModel(model: string | null | undefined): number {
  const id = model?.trim().toLowerCase() ?? "";
  for (const [prefix, window] of MODEL_CONTEXT_WINDOWS) {
    if (id.startsWith(prefix)) return window;
  }
  return DEFAULT_CONTEXT_WINDOW_TOKENS;
}

/**
 * The context token budget the limiter enforces for an agent on `model`:
 * half the model's window. The other half stays free for the turn's own
 * output — a ceiling generous enough that no deployed tier can be pushed
 * past its window by a single budget-full step.
 */
export function contextBudgetForModel(model: string | null | undefined): number {
  return Math.floor(contextWindowForModel(model) / 2);
}
