/**
 * How the "add members" picker arranges a workspace's agents: by whose they
 * are.
 *
 * The seeded roster gives every member an identically named Agent Manager
 * and Project Manager (docs: seed roster), so a flat list reads as five rows
 * of "エージェントマネージャー" told apart only by a slug hash — which nobody
 * reads. Grouping by owner is the information a person picking an agent is
 * actually after: mine, the workspace's, or a specific colleague's.
 *
 * Order: the caller's own private agents first (the ones they reach for), then
 * agents the whole workspace can run (the seeded 管理者, shared specialists —
 * ownership alone can't tell these from personal ones, since seeds are
 * stamped to a human), then each other member's private agents under that
 * member's name, then anything whose owner is unknown.
 *
 * Pure module (unit-tested); the view supplies the owner directory.
 */

export type OwnerProfile = {
  userId: string;
  name: string | null;
  email?: string | null;
  avatarUrl: string | null;
};

export type GroupableAgent = {
  ownerUserId: string | null;
  /** Runnable by the workspace — `run_visibility` other than `private`. */
  shared: boolean;
  /** The caller owns it. */
  isOwner: boolean;
};

export type AgentGroupKind = "own" | "workspace" | "owner" | "other";

export type AgentGroup<T extends GroupableAgent> = {
  key: string;
  kind: AgentGroupKind;
  /** The member the group belongs to; set for `owner` groups only. */
  owner: OwnerProfile | null;
  agents: T[];
};

/** What a person is called in a group header: name, else email, else a stub. */
export function ownerLabel(owner: OwnerProfile): string {
  return owner.name?.trim() || owner.email?.trim() || owner.userId.slice(0, 8);
}

export function groupAgentsByOwner<T extends GroupableAgent>(
  agents: readonly T[],
  owners: ReadonlyMap<string, OwnerProfile>,
): AgentGroup<T>[] {
  const own: T[] = [];
  const workspace: T[] = [];
  const other: T[] = [];
  const byOwner = new Map<string, { owner: OwnerProfile; agents: T[] }>();

  for (const agent of agents) {
    if (agent.shared) {
      workspace.push(agent);
      continue;
    }
    if (agent.isOwner) {
      own.push(agent);
      continue;
    }
    const owner = agent.ownerUserId ? owners.get(agent.ownerUserId) : undefined;
    if (!owner) {
      other.push(agent);
      continue;
    }
    const bucket = byOwner.get(owner.userId) ?? { owner, agents: [] };
    bucket.agents.push(agent);
    byOwner.set(owner.userId, bucket);
  }

  const ownerGroups = [...byOwner.values()]
    .sort((a, b) => ownerLabel(a.owner).localeCompare(ownerLabel(b.owner)))
    .map(
      ({ owner, agents: members }): AgentGroup<T> => ({
        key: `owner:${owner.userId}`,
        kind: "owner",
        owner,
        agents: members,
      }),
    );

  const groups: AgentGroup<T>[] = [
    { key: "own", kind: "own", owner: null, agents: own },
    { key: "workspace", kind: "workspace", owner: null, agents: workspace },
    ...ownerGroups,
    { key: "other", kind: "other", owner: null, agents: other },
  ];
  return groups.filter((group) => group.agents.length > 0);
}
