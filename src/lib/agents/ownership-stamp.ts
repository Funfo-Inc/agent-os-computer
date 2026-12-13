/**
 * When the agent computer may stamp an owner on an agent's row
 * (`POST /api/runtime/agents/stamp-ownership`, called right after
 * `agent_create`).
 */

/** The slug shape the other runtime-facing routes accept. */
export const AGENT_SLUG_RE = /^[a-z0-9][a-z0-9._-]{0,127}$/i;

export type StampVerdict =
  /** No owner yet: the new agent's row, made by the mirror first. */
  | "unowned"
  /** A deleted agent whose slug is being used for a new one. */
  | "revive"
  /** Already this person's: a repeated call. Nothing to change. */
  | "keep"
  /** A live agent that belongs to someone else. */
  | "refuse";

/**
 * How long after its row appears a new agent can still be given its owner. The
 * stamp follows `agent_create` within seconds; an agent that has had no owner
 * for longer than this is one of the shared ones every agent computer starts
 * with, and nobody gets to claim those.
 */
export const STAMP_WINDOW_MS = 15 * 60 * 1000;

export function stampVerdict(
  row: { owner_user_id: string | null; status: string | null; created_at: string | null },
  ownerUserId: string,
  now: number = Date.now(),
): StampVerdict {
  if (row.status === "deleted") return "revive";
  if (row.owner_user_id === ownerUserId) return "keep";
  if (row.owner_user_id !== null) return "refuse";
  const createdAt = row.created_at ? Date.parse(row.created_at) : Number.NaN;
  return Number.isFinite(createdAt) && now - createdAt <= STAMP_WINDOW_MS ? "unowned" : "refuse";
}
