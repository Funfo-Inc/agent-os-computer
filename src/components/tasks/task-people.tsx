"use client";

import { Pencil } from "lucide-react";
import * as React from "react";

import { AgentAvatar } from "@/components/agent-art/agent-avatar";
import type {
  TaskAgentOption,
  TaskAssigneeMember,
  TaskAssigneeSelection,
  TaskTicket,
} from "@/components/shell/types";
import { AssigneePicker } from "@/components/tasks/assignee-picker";
import { memberDisplayName, taskAssigneeSelectionFromTicket } from "@/components/tasks/assignees";
import { TaskMemberAvatar, resolveTaskMember, type TaskMemberMap } from "@/components/tasks/task-members";
import { useT } from "@/lib/i18n";

/**
 * Who is on a task, each by name: the agents assigned to it, then the people
 * who can open it. A task opens only for its creator and the people assigned
 * (`canAccessTicket`), so that list is exactly "who sees this" (docs/tasks.md).
 *
 * It replaced a single "Assignee" row that named the first assignee and
 * counted the rest ("Lark Daily Brief +1"), which hid who the others were.
 * Edit opens the same assignee list as before.
 */
export function TaskPeopleCard({
  ticket,
  members,
  memberById,
  agentOptions,
  callerUserId,
  disabled,
  membersLoading,
  agentsLoading,
  onChange,
}: {
  ticket: TaskTicket;
  members: TaskAssigneeMember[];
  memberById: TaskMemberMap;
  agentOptions: TaskAgentOption[];
  callerUserId: string | null;
  disabled?: boolean;
  membersLoading?: boolean;
  agentsLoading?: boolean;
  onChange: (next: TaskAssigneeSelection[]) => void;
}) {
  const t = useT();
  const selection = taskAssigneeSelectionFromTicket(ticket);
  const agents = selection
    .filter((assignee) => assignee.type === "agent")
    .map((assignee) => {
      const assigned =
        ticket.assignees?.find((entry) => entry.agent_id === assignee.id)?.agent ??
        (ticket.assignee_agent?.id === assignee.id ? ticket.assignee_agent : null);
      const option = agentOptions.find((entry) => entry.id === assignee.id);
      return {
        id: assignee.id,
        slug: assigned?.slug || option?.slug || null,
        name: assigned?.name || option?.label || t("Agent"),
      };
    });
  // The creator first: they can always open the task, assigned or not.
  const people = [
    ...new Set(
      [ticket.created_by, ...selection.filter((assignee) => assignee.type === "user").map((assignee) => assignee.id)]
        .filter((userId): userId is string => Boolean(userId)),
    ),
  ];
  const rowClass = "flex min-w-0 items-center gap-2 px-3 py-1.5 text-sm";
  const tagClass = "ml-auto shrink-0 text-[11px] text-muted-foreground";
  const groupClass = "px-3 pb-0.5 pt-2 text-[11px] text-muted-foreground";

  return (
    <section className="overflow-hidden rounded-xl border bg-background shadow-sm">
      <div className="flex items-center justify-between gap-2 py-1 pl-3 pr-1.5 text-xs font-medium text-muted-foreground">
        <span>{t("On this task")}</span>
        <AssigneePicker
          assignees={selection}
          onChange={onChange}
          members={members}
          agentOptions={agentOptions}
          callerUserId={callerUserId}
          disabled={disabled}
          membersLoading={membersLoading}
          agentsLoading={agentsLoading}
          align="end"
          className="min-h-7 gap-1 border-0 bg-transparent px-1.5 text-xs font-normal shadow-none hover:bg-muted/50 hover:text-foreground"
        >
          <Pencil className="size-3" />
          {t("Edit")}
        </AssigneePicker>
      </div>
      <div className="border-t pb-1">
        {agents.length > 0 && (
          <>
            <p className={groupClass}>{t("Agents")}</p>
            <ul>
              {agents.map((agent, index) => (
                <li key={agent.id} className={rowClass}>
                  <AgentAvatar slug={agent.slug} name={agent.name} px={20} className="size-5 shrink-0" />
                  <span className="truncate">{agent.name}</span>
                  {/* Only the first agent runs on the schedule; the others are there to be asked. */}
                  {index === 0 && <span className={tagClass}>{t("Runs it")}</span>}
                </li>
              ))}
            </ul>
          </>
        )}
        <p className={groupClass}>{t("Can open this task")}</p>
        <ul>
          {people.map((userId) => {
            const member = resolveTaskMember(userId, memberById);
            const name = member ? memberDisplayName(member) : t("Human");
            return (
              <li key={userId} className={rowClass}>
                <TaskMemberAvatar member={member} label={name} className="size-5" />
                <span className="truncate">{name}</span>
                {userId === callerUserId && (
                  <span className="shrink-0 text-[11px] text-muted-foreground">({t("you")})</span>
                )}
                {userId === ticket.created_by && <span className={tagClass}>{t("Creator")}</span>}
              </li>
            );
          })}
        </ul>
        <p className="px-3 pb-1.5 pt-1 text-[11px] leading-4 text-muted-foreground">
          {t("Only the people listed here can open this task.")}
        </p>
      </div>
    </section>
  );
}
