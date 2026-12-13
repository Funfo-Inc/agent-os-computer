type DirectoryAgent = {
  name: string;
  slug: string;
  model: string | null;
  owner_user_id: string | null;
};

/** Only stable IDs resolve ownership. Identical names belong to separate agents. */
export function usageAgentDirectory(agents: DirectoryAgent[]) {
  return new Map(agents.map((agent) => [agent.slug, {
    name: agent.name,
    ownerUserId: agent.owner_user_id,
    model: agent.model,
    isCodex: Boolean(agent.model?.startsWith("codex/")),
  }]));
}
