import { imageRefSemver } from "@/lib/specialists/auto-update-logic";
import { compareSemver } from "@/lib/specialists/templates";

/**
 * A message's `model` and the agent computer that would run it
 * (docs/client-api.md "Choosing the model"). Pure: `turn-model.ts` reads the
 * agent computer, this decides.
 */

/** The first agent computer version that reads a turn's model (`turn_model`). */
export const TURN_MODEL_MIN_RUNTIME = "0.310.0";

/**
 * An older agent computer would answer on the agent's own model and say
 * nothing of it, so a model is refused there. A version that cannot be read
 * is not held against the message.
 */
export function modelNeedsUpdate(imageRef: string | null | undefined): boolean {
  const deployed = imageRefSemver(imageRef);
  return Boolean(deployed) && compareSemver(deployed as string, TURN_MODEL_MIN_RUNTIME) < 0;
}

/** The model key `model` needs is not among the agent computer's. Null names (unread) refuse nothing. */
export function modelKeyMissing(key: string | null, names: ReadonlySet<string> | null): boolean {
  return key !== null && names !== null && !names.has(key);
}
