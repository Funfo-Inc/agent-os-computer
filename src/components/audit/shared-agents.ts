// Which of a teammate's agents count as "shared with you" in the Inbox.
//
// Two lanes, and they answer different questions:
//
//   - shared      — a teammate published this agent and you can USE it. The
//                   section invites you to "open it to chat", so run access is
//                   the qualifying fact, not the visibility label.
//   - introduced  — still private, but flagged `cloneable`: the owner is
//                   handing you a blueprint. You deliberately CANNOT run it —
//                   the clone is the whole point — so run access must not gate
//                   this lane.
//
// The shared lane is gated on `canRun`, never on `runVisibility` alone. Run
// access is the three-valued rule (`run_visibility` is 'public' | 'private' |
// 'admins', plus per-member `agent_members` grants); `runVisibility` on the
// client is only the binary that survived `toAgent`, which maps 'admins' onto
// 'public'. Filtering on it advertised the workspace 管理者 to every ordinary
// member as an agent shared with them — one they cannot open, and whose whole
// reason for the 'admins' tier is to stay out of their reach. `can_run` is
// computed server-side by `canRunAgentSync`, so it is the only field here that
// knows about the 'admins' tier and about grants.
//
// Both lanes exclude the caller's own agents, workspace-seeded agents with no
// human owner (those are defaults, not gifts), and serverless (API) copies.
//
// Pure + isomorphic (no React, no DOM) so it can be unit-tested directly.

import type { Agent } from "@/components/shell/types";

export type SharedAgentLanes = {
  /** Teammates' agents this caller may actually run. */
  shared: Agent[];
  /** Private agents whose owner opted into blueprint sharing. */
  introduced: Agent[];
};

/** True for an agent that belongs to another human in this workspace. */
function isTeammateAgent(agent: Agent): boolean {
  return (
    agent.isOwner === false && Boolean(agent.ownerUserId) && agent.kind !== "serverless"
  );
}

export function splitSharedAgents(fleetAgents: readonly Agent[]): SharedAgentLanes {
  const teammates = fleetAgents.filter(isTeammateAgent);
  return {
    // `canRun` is optional on the type and undecorated rows default to true in
    // `toAgent`, so compare against false rather than truthiness — an older
    // payload should keep behaving as it did, not empty the section.
    shared: teammates.filter(
      (agent) => agent.runVisibility === "public" && agent.canRun !== false,
    ),
    introduced: teammates.filter(
      (agent) => agent.runVisibility === "private" && agent.cloneable === true,
    ),
  };
}
