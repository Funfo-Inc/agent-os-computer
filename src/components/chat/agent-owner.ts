import type { RuntimeAgentRow } from "@/components/shell/types";

/** The person an agent belongs to, as the agent's mark and name line show them. */
export type AgentOwner = { userId: string; name: string; avatarUrl: string | null };

/**
 * The member who owns this agent, when it is someone other than the viewer.
 *
 * Two members' agents can carry the same name (each member's Office Nina), so
 * a thread with someone else's agent has to say whose it is. The roster keeps
 * `owner_user_id` even for another member's private agent, whose
 * configuration it leaves out. An agent the viewer owns, or one nobody owns
 * (the agent computer's own), has no owner to show.
 */
export function agentOwnerUserId(agent: Pick<RuntimeAgentRow, "owner_user_id" | "is_owner"> | null): string | null {
  if (!agent?.owner_user_id || agent.is_owner === true) return null;
  return agent.owner_user_id;
}
