/**
 * Who may edit or remove a discussion message — the same rule on a ticket's
 * channel and a Project topic, since both render through the shared discussion
 * components.
 *
 * Two kinds of message can be yours:
 *
 *   - One you wrote: `author_id` is you. Unchanged from the original rule.
 *   - One an agent you control wrote: `agent_id` is an agent you may edit
 *     (`src/lib/agents/edit-access.ts` — owner, `agent_members` collaborator,
 *     or workspace owner/admin when the agent is workspace-shared). An agent
 *     posts on your behalf, so its run summaries and replies are yours to
 *     correct or clear; a duplicate or wrong post is otherwise permanent.
 *
 * Deliberately NOT enough on its own: being the ticket's creator, or having
 * write access to the Project. Access to the surface lets you post, not to
 * rewrite what somebody else's agent said.
 *
 * Pure module (unit-tested). Callers resolve the agent set with
 * `editableAgentIds` in `src/lib/api/agent-edit-guard.ts`.
 */

export type DiscussionCommentAuthorship = {
  author_id: string | null;
  agent_id: string | null;
};

export type CommentMutationFlags = {
  can_edit: boolean;
  can_delete: boolean;
};

export const NO_COMMENT_MUTATIONS: CommentMutationFlags = { can_edit: false, can_delete: false };

export function commentMutationFlags(
  comment: DiscussionCommentAuthorship,
  userId: string,
  editableAgents: ReadonlySet<string>,
): CommentMutationFlags {
  // An agent-authored row carries a null `author_id` (the board must never show
  // a person as the author of text they did not write), so the two cases can't
  // overlap — `agent_id` decides which rule applies.
  const allowed = comment.agent_id
    ? editableAgents.has(comment.agent_id)
    : Boolean(comment.author_id) && comment.author_id === userId;
  // Separate flags because the routes enforce them separately (PATCH vs
  // DELETE); they happen to agree under today's rule.
  return { can_edit: allowed, can_delete: allowed };
}
