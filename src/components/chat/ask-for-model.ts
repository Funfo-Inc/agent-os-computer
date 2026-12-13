import { modelKeyStatus } from "@/lib/models/provider-keys";

/**
 * Whether a message to an agent on `model` should open the model step instead
 * of being sent.
 *
 * In a local edition a person who chose "Set up later" has no model yet: the
 * agent computer holds no key for the agent's model, so the message could only
 * fail, with the model library's own text about an environment variable.
 *
 * True only when the missing key is known for certain. A read still in
 * flight, an agent computer that did not answer, a model on a ChatGPT plan and
 * a model id nobody recognizes all send as usual (`modelKeyStatus`). The cloud
 * always sends: a key there is often someone else's to add, and the notice
 * above the composer already says which one.
 */
export function shouldAskForModelFirst({
  local,
  model,
  setKeys,
  ready,
}: {
  local: boolean;
  model: string | null | undefined;
  /** The names of the keys set on the agent computer (`useRuntimeSecretStatus`). */
  setKeys: ReadonlySet<string> | null;
  ready: boolean;
}): boolean {
  return local && modelKeyStatus(model, setKeys, ready)?.state === "missing";
}
