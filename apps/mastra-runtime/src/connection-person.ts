/**
 * Whose own connection a credential lookup may fall back to: the person this
 * turn acts for (docs/security/connection-fallback.md).
 *
 * Connections belong to agents; a token request names the agent first, and
 * the control plane answers with the agent's own connection when it has one.
 * Only an older connection made before that belongs to a person, and it may
 * serve that person's own turns and nobody else's.
 *
 * So the caller (`user_id`) comes first. On a viewer's turn in someone else's
 * shared web thread `owner_user_id` is the thread's creator, whose accounts
 * are not the viewer's to use; it used to come first. Then `owner_user_id`,
 * for a run that names only that. Every run the control plane starts that
 * names a person sets both to the same id (a group, project or ticket turn's
 * requester, a task's creator). A chat-channel, visitor or client API turn
 * names nobody, and gets null: the request then carries no person at all.
 */

type ContextLike = { get?: (key: string) => unknown } | null | undefined;

function read(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function connectionPersonFromRequestContext(rc: ContextLike): string | null {
  return read(rc?.get?.("user_id")) ?? read(rc?.get?.("owner_user_id"));
}
