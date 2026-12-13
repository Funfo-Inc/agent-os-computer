/**
 * The display names of the agents this computer has built, by slug, for a
 * line that names another agent (lark-doc-refusal.ts). Filled as agents are
 * built (agents.ts); an agent not built yet has no name here.
 */
const names = new Map<string, string>();

export function rememberAgentName(slug: string, name: string | null | undefined): void {
  const trimmed = name?.trim();
  if (trimmed) names.set(slug, trimmed);
  else names.delete(slug);
}

export function agentDisplayName(slug: string): string | null {
  return names.get(slug) ?? null;
}
