import type { AgentStorageSummary, FileAgent } from "./browser-types";

export function groupFileAgents(
  agents: FileAgent[],
  storage?: AgentStorageSummary,
) {
  const bytes = new Map(storage?.agents.map((a) => [a.slug, a.bytes]));
  const owners = new Map<string | null, FileAgent[]>();
  for (const agent of new Map(agents.map((a) => [a.id, a])).values()) {
    const group = owners.get(agent.ownerUserId) ?? [];
    group.push(agent);
    owners.set(agent.ownerUserId, group);
  }
  return [...owners].map(([ownerUserId, items]) => ({
    ownerUserId,
    agents: items,
    bytes: items.every((a) => bytes.has(a.slug))
      ? items.reduce((sum, a) => sum + bytes.get(a.slug)!, 0)
      : null,
  }));
}
