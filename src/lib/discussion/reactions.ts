/**
 * Emoji reactions on discussion messages — the pure half.
 *
 * Stored as `reactions jsonb` on task_comments/project_comments:
 * `{"👍": ["<user_id>", ...]}`. Both lanes' reaction routes parse the stored
 * value defensively, toggle through one function, and write back the pruned
 * result, so the column never accumulates junk shapes.
 */

export type ReactionMap = Record<string, string[]>;

/** Stored jsonb → a clean map. Anything malformed degrades to empty. */
export function parseReactions(value: unknown): ReactionMap {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: ReactionMap = {};
  for (const [emoji, users] of Object.entries(value as Record<string, unknown>)) {
    if (!Array.isArray(users)) continue;
    const ids = users.filter((id): id is string => typeof id === "string" && id.length > 0);
    if (ids.length > 0) out[emoji] = [...new Set(ids)];
  }
  return out;
}

/**
 * An emoji we accept from the client: short, no whitespace/control characters.
 * Length is in code points — ZWJ family sequences are long in UTF-16 but few
 * code points.
 */
export function isReactableEmoji(value: string): boolean {
  if (!value || value.length > 32) return false;
  if ([...value].length > 8) return false;
  if (/[\s\p{Cc}]/u.test(value)) return false;
  // Printable ASCII is prose, not a reaction.
  return !/^[\x20-\x7e]*$/.test(value);
}

/** Toggle `userId` under `emoji`; empty emoji keys are pruned. */
export function toggleReaction(current: ReactionMap, emoji: string, userId: string): ReactionMap {
  const next: ReactionMap = { ...current };
  const users = next[emoji] ?? [];
  const without = users.filter((id) => id !== userId);
  if (without.length === users.length) {
    next[emoji] = [...users, userId];
  } else if (without.length > 0) {
    next[emoji] = without;
  } else {
    delete next[emoji];
  }
  return next;
}
