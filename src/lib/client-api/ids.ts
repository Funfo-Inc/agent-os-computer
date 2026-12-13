/**
 * Ids in the client API (docs/client-api.md). Ours are opaque strings with a
 * prefix that says what they name: `cmp_…` an agent computer, `turn_…` a
 * turn, `msg_…` an agent's reply, `evt_…` an event. Inside they are the row's
 * UUID without dashes; a client stores them as given and never parses them.
 *
 * Pure: the routes, the event sender and the staff script all use it.
 */

export type ClientIdKind = "cmp" | "turn" | "msg" | "evt";

const HEX32 = /^[0-9a-f]{32}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function publicId(kind: ClientIdKind, uuid: string): string {
  return `${kind}_${uuid.replace(/-/g, "").toLowerCase()}`;
}

/** The row UUID behind a public id, or null when it isn't one of that kind. */
export function internalId(kind: ClientIdKind, value: unknown): string | null {
  if (typeof value !== "string" || !value.startsWith(`${kind}_`)) return null;
  const hex = value.slice(kind.length + 1);
  if (!HEX32.test(hex)) return null;
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

const CARD_ID = /^card_([0-9a-f]{32})([0-9a-f])$/;

/**
 * A connect card's id: the reply it is under and which of that reply's
 * requests it is. Nothing is stored for a card until somebody opens it, so
 * the id itself says where to find it.
 */
export function publicCardId(messageId: string, index: number): string {
  return `card_${messageId.replace(/-/g, "").toLowerCase()}${index.toString(16)}`;
}

export function parseCardId(value: unknown): { messageId: string; index: number } | null {
  const match = typeof value === "string" ? CARD_ID.exec(value) : null;
  if (!match) return null;
  const hex = match[1]!;
  return {
    messageId: `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`,
    index: Number.parseInt(match[2]!, 16),
  };
}
