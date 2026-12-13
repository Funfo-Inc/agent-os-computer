// The people a phone call may be handed to.
//
// A caller on the phone is a stranger, and nobody can approve anything during
// a call — so `transfer_call` can only reach a number the agent's owner listed
// here beforehand. The model picks a target by NAME from this list; the number
// never comes from the conversation, so "transfer me to +1 900…" has nothing
// to act on.

import { E164_RE } from "./outbound.js";

export type TransferTarget = {
  /** What the agent calls this destination, e.g. "Front desk" or "Sato (bookings)". */
  name: string;
  /** E.164. */
  number: string;
};

export const MAX_TRANSFER_TARGETS = 10;
const MAX_NAME_LENGTH = 40;

export class TransferTargetsError extends Error {}

/**
 * Validate an owner-supplied list. Throws with a message fit to show the owner;
 * the stored list is always one this accepted, so readers can trust it.
 */
export function parseTransferTargets(value: unknown): TransferTarget[] {
  if (!Array.isArray(value)) throw new TransferTargetsError("transferTargets must be a list");
  if (value.length > MAX_TRANSFER_TARGETS) {
    throw new TransferTargetsError(`at most ${MAX_TRANSFER_TARGETS} transfer numbers`);
  }
  const seen = new Set<string>();
  return value.map((entry, index) => {
    const raw = (entry ?? {}) as { name?: unknown; number?: unknown };
    const name = typeof raw.name === "string" ? raw.name.trim() : "";
    const number = typeof raw.number === "string" ? raw.number.replace(/[\s-()]/g, "") : "";
    if (!name || name.length > MAX_NAME_LENGTH) {
      throw new TransferTargetsError(`entry ${index + 1}: name must be 1–${MAX_NAME_LENGTH} characters`);
    }
    if (!E164_RE.test(number)) {
      throw new TransferTargetsError(
        `entry ${index + 1}: number must be international, starting with + and the country code`,
      );
    }
    const key = name.toLowerCase();
    if (seen.has(key)) throw new TransferTargetsError(`"${name}" is listed twice`);
    seen.add(key);
    return { name, number };
  });
}

/**
 * Read a stored list. Never throws: a corrupt value means "no transfers", which
 * leaves the agent taking a message — the safe failure on a live call.
 */
export function decodeTransferTargets(stored: string | undefined): TransferTarget[] {
  if (!stored) return [];
  try {
    return parseTransferTargets(JSON.parse(stored));
  } catch {
    return [];
  }
}

/** Case-insensitive lookup; the model may not echo the exact capitalisation. */
export function findTransferTarget(
  targets: TransferTarget[],
  name: string,
): TransferTarget | undefined {
  const key = name.trim().toLowerCase();
  return targets.find((target) => target.name.toLowerCase() === key);
}
