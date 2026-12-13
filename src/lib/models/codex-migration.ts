// The top and bottom of what the ChatGPT (Codex) subscription serves. Kept in
// sync with the picker in `src/components/agents/agent-detail/llm.tsx` and the
// runtime's `codex-model.ts`.
//
// FLAGSHIP is the best tier available on the subscription — used as the
// fallback when a model has no same-tier twin, so "we could not map this" lands
// on the most capable option rather than the cheapest. MINI is the floor that
// unmapped `openai/*` models fall through to — the cheapest tier the picker
// offers (5.6 Luna since the 5.5/5.4 family left the picker on 2026-09-23).
export const CODEX_FLAGSHIP_MODEL = "codex/gpt-6.2-sol";
export const CODEX_MINI_MODEL = "codex/gpt-5.6-luna";

/**
 * OpenAI-API models the codex backend serves under the SAME model id — these
 * keep their exact tier on the subscription.
 *
 * Luna used to be absent here, on the belief that it was API-only. It isn't
 * (probed live — see the note in model-catalog.ts), and leaving it out had a
 * real cost: connecting a subscription silently moved a Luna agent to the then
 * floor (codex 5.4), a downgrade nobody asked for. It now keeps its tier like the rest.
 *
 * GPT-6 Astra was probed on the subscription before being listed here
 * (2026-09-05, see model-catalog.ts), so an Astra agent keeps its tier on
 * subscription connect instead of dropping to the mini floor. GPT-6 Sol and
 * Luna followed on 2026-09-23 after the same probe, GPT-6.1 Sol on
 * 2026-09-30, GPT-6.1 Terra on 2026-10-27, GPT-6.2 Astra and Sol on
 * 2026-11-18, and GPT-6.3 Astra on 2026-12-12.
 *
 * GPT-5.5 is the one entry that changes model: it left the picker, and the
 * runtime now budgets every `codex/*` id from the 1M window GPT-6 / GPT-5.6
 * get, which would overrun 5.5's 272k input on a long thread. A 5.5 agent
 * moves to GPT-6 Sol, its successor tier, on subscription connect.
 */
const CODEX_SAME_TIER: Record<string, string> = {
  "openai/gpt-6.3-astra": "codex/gpt-6.3-astra",
  "openai/gpt-6.2-astra": "codex/gpt-6.2-astra",
  "openai/gpt-6.2-sol": "codex/gpt-6.2-sol",
  "openai/gpt-6-astra": "codex/gpt-6-astra",
  "openai/gpt-6.1-sol": "codex/gpt-6.1-sol",
  "openai/gpt-6.1-terra": "codex/gpt-6.1-terra",
  "openai/gpt-6-sol": "codex/gpt-6-sol",
  "openai/gpt-6-luna": "codex/gpt-6-luna",
  "openai/gpt-5.6-sol": "codex/gpt-5.6-sol",
  "openai/gpt-5.6-terra": "codex/gpt-5.6-terra",
  "openai/gpt-5.6-luna": "codex/gpt-5.6-luna",
  "openai/gpt-5.5": "codex/gpt-6-sol",
};

/**
 * Map an OpenAI-API model id to the equivalent model on the ChatGPT
 * subscription, so connecting the subscription can move agents off the API key.
 *
 * Returns `null` for anything that should be left alone: models already on
 * `codex/*`, or a non-OpenAI provider the user picked deliberately
 * (`anthropic/*`, `gemini/*`, …). Models the codex backend serves keep their
 * tier (see `CODEX_SAME_TIER`); every other `openai/*` (incl. `gpt-5.4` and
 * `gpt-5.4-mini`) maps to `CODEX_MINI_MODEL`, the smallest tier the picker
 * offers on the subscription.
 */
export function codexEquivalentModel(model: string | null | undefined): string | null {
  if (typeof model !== "string") return null;
  const trimmed = model.trim();
  if (!trimmed.startsWith("openai/")) return null;
  return CODEX_SAME_TIER[trimmed] ?? CODEX_MINI_MODEL;
}
