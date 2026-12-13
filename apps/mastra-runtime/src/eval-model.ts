import { AGENTOS_TURN_KEY } from "./agentos-turns.js";
import { laneFallbackCandidates } from "./model-lanes.js";

/** Only the explicitly selected target gets the candidate model. Child agents keep theirs. */
export function evalCandidateModel(
  context: { get: (key: string) => unknown } | undefined,
  slug: string,
): string | null {
  if (
    context?.get("eval_real_run") !== true ||
    context.get("eval_target_slug") !== slug
  )
    return null;
  const model = context.get("eval_candidate_model");
  return typeof model === "string" && model.length > 0 ? model : null;
}

/** Request-context key: the model one Agent OS turn was asked to run on (the client API's `model`). */
export const TURN_MODEL_KEY = "turn_model";

/**
 * What a turn may ask for: a model that runs on the agent computer's own
 * OpenAI or Anthropic key. The control plane checks the id against its price
 * list before it sends it; this only keeps anything else out of the model
 * builder.
 */
const TURN_MODEL_PATTERN = /^(?:openai|anthropic)\/[a-zA-Z0-9][a-zA-Z0-9._:-]{0,120}$/;

/**
 * The model this turn was asked to run on, for the agent the turn belongs to.
 * An agent it hands work to keeps its own, like a test's candidate model.
 */
export function turnModel(
  context: { get: (key: string) => unknown } | undefined,
  slug: string,
): string | null {
  const binding = context?.get(AGENTOS_TURN_KEY) as { agentSlug?: unknown } | null | undefined;
  if (!binding || binding.agentSlug !== slug) return null;
  const model = context?.get(TURN_MODEL_KEY);
  return typeof model === "string" && TURN_MODEL_PATTERN.test(model) ? model : null;
}

/** The model this one run uses in place of the agent's own, when a test or a turn named one. */
export function runModel(
  context: { get: (key: string) => unknown } | undefined,
  slug: string,
): string | null {
  return evalCandidateModel(context, slug) ?? turnModel(context, slug);
}

/**
 * Request-context key: this run is a second attempt at a channel turn whose
 * first run failed part-way (channel-turn-retry.ts), so it starts on the next
 * model of the lane instead of the one that just broke. Holds the slug of the
 * agent that retries: an agent it hands work to keeps its own model.
 */
export const RETRY_ON_NEXT_MODEL_KEY = "retry_on_next_model";

/**
 * The model a run of `slug` is on when no test named one: the model its turn
 * asked for, else the agent's own, one step down its lane (model-lanes.ts,
 * strongest other first) when the run is a second attempt. That model keeps
 * the whole lane below it, the first model included, if it can't take a call.
 */
export function chatModel(
  context: { get: (key: string) => unknown } | undefined,
  slug: string,
  agentModel: string,
): string {
  const base = turnModel(context, slug) ?? agentModel;
  if (context?.get(RETRY_ON_NEXT_MODEL_KEY) !== slug) return base;
  return laneFallbackCandidates(base)[0] ?? base;
}

/** The model one run of `slug` is on: a test's candidate, else `chatModel`. */
export function runModelOf(
  context: { get: (key: string) => unknown } | undefined,
  slug: string,
  agentModel: string,
): string {
  return evalCandidateModel(context, slug) ?? chatModel(context, slug, agentModel);
}
