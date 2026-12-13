/**
 * Who may stop a chat run.
 *
 * A run is attributed to the thread OWNER (`owner_user_id`) even when a
 * shared-thread viewer pressed send — memory and approvals stay owner-scoped
 * that way. Stopping is wider than that by exactly one person: whoever started
 * the run (`created_by`). A viewer is allowed to start a run in a thread shared
 * with them, so they must be able to stop what they started; before this, their
 * Stop hit an owner-only DELETE that answered 404, the client swallowed it, and
 * the run went on while the bubble said "Stopped.". Everyone else the thread is
 * shared with can watch, and their Stop only detaches locally.
 *
 * Owner-less runs (surface sessions: a feed group, a discussion) keep the old
 * answer — anyone who can see the run may stop it.
 */
export function canCancelChatRun(
  run: { owner_user_id: string | null; created_by: string | null },
  userId: string,
): boolean {
  if (!run.owner_user_id) return true;
  return run.owner_user_id === userId || run.created_by === userId;
}
