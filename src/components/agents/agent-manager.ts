import type { Agent } from "@/components/shell/types";

/** The caller's seeded manager, never a colleague's manager or a copy. */
export function findOwnAgentManager(agents: readonly Agent[]): Agent | undefined {
  return agents.find((agent) =>
    /^(?:agent-manager|assistant)-[0-9a-f]{8}$/i.test(agent.id) &&
    agent.isOwner === true &&
    agent.canRun === true &&
    !agent.clonedFromAgentId &&
    (!agent.publishStatus || agent.publishStatus === "published"),
  );
}
