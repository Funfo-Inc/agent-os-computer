"use client";

import { AtSign, User, X } from "lucide-react";
import * as React from "react";

import { AgentIcon } from "@/components/icons/emblems";

import type {
  TaskAgentOption,
  TaskAssigneeMember,
  TaskAssigneeSelection,
} from "@/components/shell/types";
import {
  assigneeLabel,
  assigneeSummaryLabel,
  memberDisplayName,
  taskAssigneeKey,
} from "@/components/tasks/assignees";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export function AssigneePicker({
  assignees,
  onChange,
  members,
  agentOptions,
  callerUserId,
  disabled,
  membersLoading,
  agentsLoading,
  className,
  align = "start",
  children,
}: {
  assignees: TaskAssigneeSelection[];
  onChange: (next: TaskAssigneeSelection[]) => void;
  members: TaskAssigneeMember[];
  agentOptions: TaskAgentOption[];
  callerUserId: string | null;
  disabled?: boolean;
  membersLoading?: boolean;
  agentsLoading?: boolean;
  className?: string;
  /** Which edge of the button the list lines up with. */
  align?: "start" | "end";
  /**
   * The button's own content, for a place that already lists everyone by name
   * (the task page's rail): there the button only says "Edit". Without it the
   * button names the first assignee and counts the rest.
   */
  children?: React.ReactNode;
}) {
  const t = useT();
  const membersById = React.useMemo(() => {
    const map = new Map<string, TaskAssigneeMember>();
    for (const member of members) map.set(member.userId, member);
    return map;
  }, [members]);
  const agentsById = React.useMemo(() => {
    const map = new Map<string, TaskAgentOption>();
    for (const agent of agentOptions) map.set(agent.id, agent);
    return map;
  }, [agentOptions]);
  const selectedKeys = React.useMemo(
    () => new Set(assignees.map(taskAssigneeKey)),
    [assignees],
  );
  const toggle = React.useCallback(
    (target: TaskAssigneeSelection) => {
      const key = taskAssigneeKey(target);
      const exists = selectedKeys.has(key);
      onChange(
        exists
          ? assignees.filter((assignee) => taskAssigneeKey(assignee) !== key)
          : [...assignees, target],
      );
    },
    [assignees, onChange, selectedKeys],
  );

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <button
            type="button"
            disabled={disabled || membersLoading || agentsLoading}
            className={cn(
              "inline-flex min-h-7 max-w-full items-center gap-1.5 rounded-md border bg-background px-2 text-xs hover:bg-muted disabled:opacity-60",
              className,
            )}
          />
        }
      >
        {children ?? (
          <>
            <AtSign className="size-3.5" />
            <span className="truncate">{assigneeSummaryLabel(assignees, membersById, agentsById, t)}</span>
          </>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align={align} className="max-h-[360px] w-72 p-1">
        {assignees.length > 0 ? (
          <>
            <div className="flex flex-wrap gap-1 px-1 py-1">
              {assignees.map((assignee) => (
                <span
                  key={taskAssigneeKey(assignee)}
                  className="inline-flex max-w-full items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px]"
                >
                  {assignee.type === "agent" ? <AgentIcon className="size-3" /> : <User className="size-3" />}
                  <span className="truncate">{assigneeLabel(assignee, membersById, agentsById, t)}</span>
                  <button
                    type="button"
                    className="rounded-full text-muted-foreground hover:text-foreground"
                    onClick={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      toggle(assignee);
                    }}
                    aria-label={t("Remove assignee")}
                  >
                    <X className="size-3" />
                  </button>
                </span>
              ))}
            </div>
            <DropdownMenuSeparator />
          </>
        ) : null}
        <DropdownMenuGroup>
          <DropdownMenuLabel>{t("@ Members")}</DropdownMenuLabel>
          {members.length === 0 ? (
            <DropdownMenuItem disabled>
              <User className="size-3.5" />
              {membersLoading ? t("Loading...") : t("No members")}
            </DropdownMenuItem>
          ) : (
            members.map((member) => {
              const key = `user:${member.userId}`;
              return (
                <DropdownMenuCheckboxItem
                  key={member.userId}
                  checked={selectedKeys.has(key)}
                  onCheckedChange={() => toggle({ type: "user", id: member.userId })}
                >
                  <User className="size-3.5" />
                  <span className="truncate">{memberDisplayName(member)}</span>
                  {member.userId === callerUserId ? (
                    <span className="ml-1 text-[10px] text-muted-foreground">({t("you")})</span>
                  ) : null}
                </DropdownMenuCheckboxItem>
              );
            })
          )}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuLabel>{t("@ Agents")}</DropdownMenuLabel>
          {agentOptions.length === 0 ? (
            <DropdownMenuItem disabled>
              <AgentIcon className="size-3.5" />
              {agentsLoading ? t("Loading...") : t("No agents")}
            </DropdownMenuItem>
          ) : (
            agentOptions.map((option) => {
              const key = `agent:${option.id}`;
              return (
                <DropdownMenuCheckboxItem
                  key={option.id}
                  checked={selectedKeys.has(key)}
                  onCheckedChange={() => toggle({ type: "agent", id: option.id })}
                >
                  <AgentIcon className="size-3.5" />
                  <span className="truncate">{option.label}</span>
                </DropdownMenuCheckboxItem>
              );
            })
          )}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <div className="px-2 py-1.5 text-[11px] leading-4 text-muted-foreground">
          {t("People you @ can view and edit this task. Scheduled automation uses the first selected agent.")}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
