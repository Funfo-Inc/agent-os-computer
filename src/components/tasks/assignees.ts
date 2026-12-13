import type {
  TaskAgentOption,
  TaskAssignee,
  TaskAssigneeMember,
  TaskAssigneeSelection,
  TaskAssigneeType,
  TaskTicket,
} from "@/components/shell/types";

import type { TFunction } from "@/components/tasks/task-formatters";

export function memberDisplayName(member: TaskAssigneeMember): string {
  return member.name ?? member.email ?? member.userId.slice(0, 8);
}

/**
 * Compact form for chip-sized surfaces. Falls back from the member's first
 * name -> local part of the email (before `@`) -> first 8 chars of the user id.
 */
export function memberShortName(member: TaskAssigneeMember): string {
  const name = member.name?.trim();
  if (name && name.length > 0) {
    const first = name.split(/\s+/)[0];
    return first.length > 0 ? first : name;
  }
  if (member.email) {
    const local = member.email.split("@")[0];
    if (local && local.length > 0) return local;
  }
  return member.userId.slice(0, 8);
}

export function taskAssigneeKey(assignee: TaskAssigneeSelection): string {
  return `${assignee.type}:${assignee.id}`;
}

export function taskAssigneeSelectionFromTicket(ticket: TaskTicket): TaskAssigneeSelection[] {
  if (ticket.assignees?.length > 0) {
    return ticket.assignees
      .map((assignee) => {
        const id = assignee.assignee_type === "agent" ? assignee.agent_id : assignee.user_id;
        return id ? { type: assignee.assignee_type, id } : null;
      })
      .filter(Boolean) as TaskAssigneeSelection[];
  }
  if (ticket.assignee_type === "agent" && ticket.assignee_agent_id) {
    return [{ type: "agent", id: ticket.assignee_agent_id }];
  }
  if (ticket.assignee_user_id) {
    return [{ type: "user", id: ticket.assignee_user_id }];
  }
  return [];
}

export function assigneeLabel(
  assignee: TaskAssigneeSelection,
  membersById: Map<string, TaskAssigneeMember>,
  agentsById: Map<string, TaskAgentOption>,
  t: TFunction,
): string {
  if (assignee.type === "agent") return agentsById.get(assignee.id)?.label ?? t("Agent");
  const member = membersById.get(assignee.id);
  return member ? memberShortName(member) : assignee.id.slice(0, 8);
}

export function assigneeSummaryLabel(
  assignees: TaskAssigneeSelection[],
  membersById: Map<string, TaskAssigneeMember>,
  agentsById: Map<string, TaskAgentOption>,
  t: TFunction,
): string {
  if (assignees.length === 0) return t("Assign");
  if (assignees.length === 1) return assigneeLabel(assignees[0]!, membersById, agentsById, t);
  return `${assigneeLabel(assignees[0]!, membersById, agentsById, t)} +${assignees.length - 1}`;
}

export function primaryAgentId(assignees: TaskAssigneeSelection[]): string | null {
  return assignees.find((assignee) => assignee.type === "agent")?.id ?? null;
}

export function primaryAssigneeType(assignees: TaskAssigneeSelection[]): TaskAssigneeType {
  return primaryAgentId(assignees) ? "agent" : "user";
}

export function taskAssigneesPayload(assignees: TaskAssigneeSelection[]): { type: TaskAssigneeType; id: string }[] {
  return assignees.map((assignee) => ({ type: assignee.type, id: assignee.id }));
}

export function parseTaskAssigneePayload(
  value: unknown,
  agents: TaskAgentOption[],
): TaskAssignee[] | null {
  if (!Array.isArray(value)) return null;
  const agentById = new Map(agents.map((agent) => [agent.id, agent]));
  return value
    .map((entry) => {
      if (!entry || typeof entry !== "object") return null;
      const record = entry as Record<string, unknown>;
      const type = record.type === "agent" || record.assignee_type === "agent" ? "agent" : "user";
      const id =
        typeof record.id === "string"
          ? record.id
          : type === "agent" && typeof record.agent_id === "string"
            ? record.agent_id
            : type === "user" && typeof record.user_id === "string"
              ? record.user_id
              : null;
      if (!id) return null;
      const agent = type === "agent" ? agentById.get(id) : null;
      return {
        assignee_type: type,
        user_id: type === "user" ? id : null,
        agent_id: type === "agent" ? id : null,
        agent: agent
          ? {
              id: agent.id,
              slug: agent.slug ?? "",
              name: agent.label,
              model: agent.model ?? null,
            }
          : null,
      };
    })
    .filter(Boolean) as TaskAssignee[];
}
