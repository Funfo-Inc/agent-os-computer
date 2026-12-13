// Validation for the workspace-wide Codex fallback model (the model `codex/*`
// agents fail over to when the ChatGPT subscription hits its usage limit).
// Mirrors the runtime-side guard in `apps/mastra-runtime/src/codex-model.ts`.

// A well-formed AI-SDK registry id: `provider/model`.
const REGISTRY_MODEL_RE = /^[a-z0-9_-]+\/[\w.:-]+$/i;

export type NormalizeResult =
  | { ok: true; model: string | null }
  | { ok: false; error: string };

/**
 * Normalize a fallback-model input from the settings UI/API.
 *
 * - `null` / empty string clears the fallback (agents just fail when quota runs
 *   out again).
 * - A `codex/*` value is rejected: it runs on the same ChatGPT subscription and
 *   shares the exhausted quota, so it can't serve as a fallback.
 * - A malformed id is rejected. Well-formed but unknown `provider/model` ids are
 *   allowed, mirroring the custom-model escape hatch in the agent model picker.
 */
export function normalizeCodexFallbackModel(input: unknown): NormalizeResult {
  if (input === null || input === undefined) return { ok: true, model: null };
  if (typeof input !== "string") {
    return { ok: false, error: "Fallback model must be a string or null." };
  }
  const trimmed = input.trim();
  if (!trimmed) return { ok: true, model: null };
  if (trimmed.toLowerCase().startsWith("codex/")) {
    return {
      ok: false,
      error:
        "The fallback must run on an API key — a ChatGPT-subscription model shares the same usage limit.",
    };
  }
  if (!REGISTRY_MODEL_RE.test(trimmed)) {
    return { ok: false, error: "Fallback model must be a valid provider/model id." };
  }
  return { ok: true, model: trimmed };
}
