// Which agent cards belong in a member's lane on the workspace org chart.
//
// Grouping by ownership alone answers "whose agent is this?", but not "which
// agents does this person actually work with?" — an agent a teammate shared is
// drawn only in the OWNER's lane, so a member who relies on it daily shows an
// empty lane and the sharing is invisible. Each lane therefore carries two
// kinds of card:
//
//   - owned  — the member's own agents (solid card), and
//   - shared — someone else's agent this member works with (the canvas draws it
//              dotted and attributes it to its owner).
//
// Two things make an agent "theirs to work with", and both are needed:
//
//   - an explicit GRANT (`agent_members`) — someone deliberately shared a
//     private agent with this person. That is a standing relationship, so the
//     card appears immediately, before they have ever opened a thread; waiting
//     for first use is exactly what made sharing invisible.
//   - recent USE — the 7-day chat-session signal behind the adoption avatars on
//     the owner's card. This is what covers workspace-wide (public) agents,
//     where "has access" is everyone and drawing a card per member per agent
//     would bury the chart.
//
// Pure + isomorphic (no React, no DOM) so it can be unit-tested directly.

import { compareAgentDisplay } from "@/lib/agents/display-order";
import { isAdminAgentSlug } from "@/lib/mastra/default-agents";
import type { Agent } from "@/components/shell/types";

/** One agent card inside a member lane. */
export type LaneAgent = {
  /** The agent slug — identical on the owner's card and every borrowed twin. */
  id: string;
  name: string;
  agent: Agent;
  /** True on a borrowed card: this lane's member uses it but doesn't own it. */
  shared: boolean;
};

function sortForDisplay(list: readonly Agent[]): Agent[] {
  return [...list].sort((a, b) =>
    compareAgentDisplay({ name: a.name, slug: a.id }, { name: b.name, slug: b.id }),
  );
}

function toCards(list: readonly Agent[], shared: boolean): LaneAgent[] {
  return sortForDisplay(list).map((agent) => ({
    id: agent.id,
    name: agent.name,
    agent,
    shared,
  }));
}

/**
 * The cards for one lane: the member's own agents first, then the agents shared
 * with them.
 *
 * `memberUserId: null` builds the fallback "Unassigned" lane — agents nobody
 * owns, plus agents whose owner is no longer a workspace member, so nothing
 * silently disappears from the chart. That lane never borrows.
 *
 * A borrowed card is only produced when the owner still has a lane of their
 * own (`knownOwners`): the card is attributed to the owner by name, and it also
 * keeps the borrowed twin anchored to a canonical card the canvas can thread
 * back to.
 */
export function laneAgentsForMember({
  memberUserId,
  agents,
  recentUsersBySlug,
  grantedUsersBySlug,
  knownOwners,
}: {
  memberUserId: string | null;
  /** Every chart agent — the 管理者 dock excluded by the caller. */
  agents: readonly Agent[];
  /** Distinct member ids that recently ran each agent, keyed by slug. */
  recentUsersBySlug?: Record<string, string[]>;
  /** Member ids a private agent is explicitly shared with, keyed by slug. */
  grantedUsersBySlug?: Record<string, string[]>;
  /** Owner ids that have a lane of their own. */
  knownOwners: ReadonlySet<string>;
}): LaneAgent[] {
  const owned: Agent[] = [];
  const shared: Agent[] = [];

  for (const agent of agents) {
    const owner = agent.ownerUserId ?? null;
    const ownerHasLane = owner !== null && knownOwners.has(owner);

    if (memberUserId === null) {
      if (!ownerHasLane) owned.push(agent);
      continue;
    }
    if (owner === memberUserId) {
      owned.push(agent);
      continue;
    }
    if (!ownerHasLane) continue;
    const granted = (grantedUsersBySlug?.[agent.id] ?? []).includes(memberUserId);
    const used = (recentUsersBySlug?.[agent.id] ?? []).includes(memberUserId);
    if (granted || used) shared.push(agent);
  }

  return [...toCards(owned, false), ...toCards(shared, true)];
}

/**
 * The agents the org chart draws for this viewer: every agent, except the
 * 管理者 when the viewer can't run it (anyone but its owner, agent computer
 * owners/admins, or an explicit grantee). Its dock is a chat button, and for
 * those members it only ever opens a locked page — so they get no dock, and it
 * stays out of the running count too. Other people's private agents stay: the
 * chart is the "who's on the team" map, and their lanes say who owns them.
 */
export function orgChartAgentsForViewer(agents: readonly Agent[]): Agent[] {
  return agents.filter((agent) => !(isAdminAgentSlug(agent.id) && agent.canRun === false));
}
