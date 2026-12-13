/**
 * Which step of the local edition's welcome a person is on, from what the page
 * already knows. A person who quits in the middle comes back to the same step.
 *
 * - `names`: there is no agent computer yet, or the person has no name.
 * - `model`: the agent computer exists and the welcome is not recorded as
 *   finished (`user_metadata.onboarded_workspaces`, the marker the cloud's
 *   owner setup wizard uses).
 * - `null`: finished. The app opens straight away.
 */
export type LocalWelcomeStep = "names" | "model";

export function localWelcomeStep({
  needsUsername,
  needsOnboarding,
  showOwnerSetup,
}: {
  /** The owner has no name saved. */
  needsUsername: boolean;
  /** The owner has no agent computer. */
  needsOnboarding: boolean;
  /** The owner's agent computer is not in `onboarded_workspaces`. */
  showOwnerSetup: boolean;
}): LocalWelcomeStep | null {
  if (needsUsername || needsOnboarding) return "names";
  return showOwnerSetup ? "model" : null;
}

/**
 * What the welcome draws right now.
 *
 * - `names`, `model`: the step the person is on.
 * - `agents`: the model step was answered in this page load (a model, or "Set
 *   up later"), and the last screen shows the agents that are already here.
 *   The welcome is recorded as finished when that screen is left, so a person
 *   who quits on it comes back to `model`, one click from here.
 * - `model-again`: the welcome was finished with "Set up later" (or earlier),
 *   and one of the app's "API key needed" notices opened the model step again.
 *   It then only closes when done.
 * - `null`: nothing.
 */
export type LocalWelcomeScreen = "names" | "model" | "agents" | "model-again";

export function localWelcomeScreen({
  step,
  hasAgentComputer,
  modelAnswered,
  finished,
  reopened,
}: {
  step: LocalWelcomeStep | null;
  /** The model step talks to the agent computer, so it needs one. */
  hasAgentComputer: boolean;
  /** The model step was answered in this page load: the agents screen is next. */
  modelAnswered: boolean;
  /** The welcome was finished in this page load; the page still says "model" until the next one. */
  finished: boolean;
  /** A notice asked for the model step. */
  reopened: boolean;
}): LocalWelcomeScreen | null {
  if (step === "names") return "names";
  if (!hasAgentComputer) return null;
  if (step === "model" && !finished) return modelAnswered ? "agents" : "model";
  return reopened ? "model-again" : null;
}
