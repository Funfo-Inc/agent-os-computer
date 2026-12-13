import type { RuntimeAgentRow } from "@/components/shell/types";
import { isProjectManagerSlug } from "./discussion-dock-roster";

/** Never hand a new project to another member's manager, even for admins who
 * can run the entire fleet. Clones and unpublished agents are not the default. */
export function projectCreationAgent<
  T extends Pick<RuntimeAgentRow, "slug" | "is_owner" | "can_run" | "cloned_from_agent_id" | "editor_status">,
>(agents: readonly T[]): T | null {
  return agents.find((agent) =>
    isProjectManagerSlug(agent.slug) &&
    agent.is_owner === true &&
    agent.can_run === true &&
    !agent.cloned_from_agent_id &&
    (!agent.editor_status || agent.editor_status === "published"),
  ) ?? null;
}
