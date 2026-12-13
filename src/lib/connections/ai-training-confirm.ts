/**
 * Google data on an agent that runs on a personal AI plan (2026-11-17).
 *
 * Google's Limited Use rules forbid using Google user data to train
 * generalized AI models (/privacy#google-user-data). An agent on a personal
 * ChatGPT plan (`codex/*` models) sends what it reads to that ChatGPT
 * account, and a personal plan may let OpenAI train on its conversations
 * unless the person turned that off. So connecting a Google account to such an
 * agent asks the person to confirm that model training is off first: the card
 * shows the note and a checkbox (or a confirm dialog where there is no room),
 * and the connect POST must carry `aiTrainingOff: true`.
 *
 * Checked when connecting only. Switching an already connected agent to a
 * personal plan later is covered by the privacy policy's rule, not by code.
 *
 * Client-safe (no server imports): the lane route decides, the card reads the
 * `aiTrainingConfirm` flag from the status payload.
 */

/** The connection lanes that hand an agent Google user data. */
export const GOOGLE_DATA_LANES = ["gws", "gbp", "youtube", "google-ads", "google-analytics"] as const;

/** Does this agent model run on someone's personal AI plan (ChatGPT via Codex)? */
export function runsOnPersonalAiPlan(model: string | null | undefined): boolean {
  return typeof model === "string" && model.startsWith("codex/");
}

/** Must connecting this lane on an agent with this model confirm training is off? */
export function needsAiTrainingConfirm(laneId: string, model: string | null | undefined): boolean {
  return (GOOGLE_DATA_LANES as readonly string[]).includes(laneId) && runsOnPersonalAiPlan(model);
}

/** The connect body's confirmation, sent only after the person ticked it. */
export function aiTrainingConfirmed(body: Record<string, unknown>): boolean {
  return body.aiTrainingOff === true;
}

export const AI_TRAINING_CONFIRM_MISSING =
  "This agent runs on a personal ChatGPT plan. Confirm that model training is off for that ChatGPT account before connecting Google.";

/** The card's note (dictionary key; ja / zh in src/lib/i18n/dictionary.ts). */
export const AI_TRAINING_NOTE =
  "This agent runs on a personal ChatGPT plan. Google doesn’t allow its data to be used to train AI models, so before you connect, turn off “Improve the model for everyone” in ChatGPT (Settings → Data controls). Business and Enterprise plans have it off already.";

/** The checkbox label (dictionary key). */
export const AI_TRAINING_CHECKBOX = "Model training is off for this ChatGPT account";

/** The confirm dialog's question, where the card has no room for the checkbox (dictionary key). */
export const AI_TRAINING_QUESTION = "Is model training off for this ChatGPT account?";
