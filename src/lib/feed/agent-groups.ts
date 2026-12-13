/**
 * Which groups an agent reaches through the runtime group tools
 * (`group_read` / `group_post`) — one rule, shared by both callbacks and
 * unit-tested on its own.
 *
 * Groups are human-only until someone adds an agent by hand. Public agents
 * can join any group. A private agent can join a members-only group in two
 * ways: its owner puts it there (`agentMayBeAddedBy`), and from then on every
 * person in the group may ask it in that group and nowhere else; or every
 * person in the group already has run access of their own. Being added is the
 * grant — the runtime attaches the group tools to any agent with at least one
 * membership.
 *
 * - A public group: reachable when the agent was added to it, or when the
 *   agent carries the group tool as a manual `tool_names` grant — the
 *   pre-membership lane (the 管理者, Project Managers, bespoke publishers),
 *   kept as "every public group".
 * - A members-only group: reachable only when the agent was added to it AND
 *   the person it is working for is in the group too. A public agent answers
 *   anyone in the agent computer, so its membership alone would let a
 *   non-member ask it to read the group back to them. No person behind the
 *   call (an unattended run with no owner) reaches no members-only group.
 *
 * A leaf (no imports) so tests and every route share the one copy.
 */

export type AgentGroupAccessInput = {
  /** `run_visibility === 'public'`. A private agent's memberships count only in `privateGroupIds`. */
  agentIsPublic: boolean;
  /** Groups the agent was added to (`feed_channel_members` agent rows). */
  agentGroupIds: ReadonlySet<string>;
  /** The agent carries the tool itself (`tool_names`), not via membership. */
  manualGrant: boolean;
  /** Members-only groups the acting person belongs to; empty with no person. */
  actingUserGroupIds: ReadonlySet<string>;
  /** Members-only groups the private agent may be in now (`agentMayJoinGroup`), with the acting person in them. */
  privateGroupIds?: ReadonlySet<string>;
};

export type GroupAgentAudienceInput = {
  visibility: string | null;
  humanUserIds: readonly string[];
  agent: { status: string; run_visibility: string | null; owner_user_id: string | null };
  /** People holding a runner or editor grant on the agent. */
  runUserIds?: readonly string[];
  /**
   * False when the owner has left the agent computer. Their row in a group
   * outlives that, so it must not keep counting as "the owner is here".
   * Unset reads as true, for a caller checking its own agents.
   */
  ownerIsMember?: boolean;
};

/** Every person in the group could run the agent anywhere: they own it or hold a grant. */
function everyPersonHasRunAccess(input: GroupAgentAudienceInput): boolean {
  const granted = new Set(input.runUserIds ?? []);
  return input.humanUserIds.every((userId) => userId === input.agent.owner_user_id || granted.has(userId));
}

/**
 * Whether the agent may be in the group as the group is now. Asked again on
 * every use, so a membership row that stops passing (the owner left the group
 * or the agent computer, a grant was taken back, the agent was deleted) does
 * nothing until it passes again.
 *
 * A private agent counts in a members-only group while its owner is one of
 * the group's people, or while every person in the group has run access of
 * their own. A public group holds only agents shared with everyone: its
 * audience is the whole agent computer, which is what sharing with everyone
 * is for. The database keeps the same rule (`private.guard_group_audience`).
 */
export function agentMayJoinGroup(input: GroupAgentAudienceInput): boolean {
  if (input.agent.status === "deleted") return false;
  if (input.agent.run_visibility === "public") return true;
  if (input.visibility !== "members" || input.agent.run_visibility !== "private") return false;
  const owner = input.agent.owner_user_id;
  if (owner === null || input.humanUserIds.length === 0) return false;
  const ownerIsHere = input.ownerIsMember !== false && input.humanUserIds.includes(owner);
  return ownerIsHere || everyPersonHasRunAccess(input);
}

/**
 * Whether this person may put the agent in the group. Adding a private agent
 * lets everyone in the group use it there, so that is its owner's decision:
 * anyone else may add it only when every person in the group could already
 * run it. Who added an agent is not stored, so this is asked once, on the add.
 */
export function agentMayBeAddedBy(input: GroupAgentAudienceInput & { addedByUserId: string | null }): boolean {
  if (!agentMayJoinGroup(input)) return false;
  if (input.agent.run_visibility === "public") return true;
  return input.agent.owner_user_id === input.addedByUserId || everyPersonHasRunAccess(input);
}

export function agentReachesGroup(
  channel: { id: string; visibility: string | null },
  input: AgentGroupAccessInput,
): boolean {
  const member = (input.agentIsPublic || (channel.visibility === "members" && input.privateGroupIds?.has(channel.id) === true))
    && input.agentGroupIds.has(channel.id);
  // Same restrictive reading as `isMembersChannel`: only an explicit
  // 'public' is world-readable.
  if (channel.visibility === "public") return member || input.manualGrant;
  return member && input.actingUserGroupIds.has(channel.id);
}

/** Runtime tool ids (either spelling — mirrors lag the rename) that grant a tool by hand. */
export const GROUP_READ_GRANT_IDS: readonly string[] = ["group_read", "feed_read"];
export const GROUP_POST_GRANT_IDS: readonly string[] = ["group_post", "feed_post"];

export function holdsGrant(toolNames: readonly string[] | null | undefined, ids: readonly string[]): boolean {
  return (toolNames ?? []).some((name) => ids.includes(name));
}
