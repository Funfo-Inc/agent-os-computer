import { isLocalEdition } from "@/lib/local-edition";
import { isAdminAgentSlug } from "@/lib/mastra/default-agents";

/**
 * The agents a person is shown, by edition.
 *
 * The cloud lists every agent. A local edition leaves out the 管理者
 * (`administrator`): it is the one agent that belongs to a team rather than to
 * a person, there to report on members, access and security for the admins.
 * On one person's computer the Agent Manager already does what is left of that
 * job, so a second, half-shown manager only confuses. The agent itself stays
 * where it is; this is about lists.
 */
export function rosterForEdition<T extends { slug: string }>(
  agents: T[],
  local: boolean = isLocalEdition(),
): T[] {
  return local ? agents.filter((agent) => !isAdminAgentSlug(agent.slug)) : agents;
}
