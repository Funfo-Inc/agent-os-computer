/**
 * Opens the local edition's model step again (`LocalWelcome`), for a person
 * who chose "Set up later". Sent in a local edition by: a first message to an
 * agent with no model, the "Choose a model" button on a reply that failed for
 * want of one, and the key buttons ("API key needed", "Add keys") when a
 * model's key is all that is missing (`missingKeysTarget`). The step is where
 * the ChatGPT plan is chosen; a local Keychain does not list it. For any other
 * missing key the key buttons open Keychain, as in the cloud. Nothing listens
 * in the cloud app.
 */
export const OPEN_LOCAL_MODEL_STEP_EVENT = "agent-os:open-local-model-step";

export function openLocalModelStep(): void {
  window.dispatchEvent(new Event(OPEN_LOCAL_MODEL_STEP_EVENT));
}
