"use client";

import { User } from "lucide-react";

import type { TaskAssigneeMember } from "@/components/shell/types";
import { memberDisplayName } from "@/components/tasks/assignees";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";

// Member avatar/label rendering shared by the task detail page and the
// activity feed. Extracted verbatim from task-board-page.tsx.

export type TaskMemberMap = Map<string, TaskAssigneeMember>;

export function resolveTaskMember(
  userId: string | null | undefined,
  memberById: TaskMemberMap,
): TaskAssigneeMember | null {
  if (!userId) return null;
  return memberById.get(userId) ?? {
    userId,
    email: null,
    name: null,
    avatarUrl: null,
    role: "member",
  };
}

export function taskMemberInitials(label: string): string {
  const words = label.trim().split(/\s+/).filter(Boolean);
  const initials = words
    .slice(0, 2)
    .map((word) => word[0])
    .join("")
    .toUpperCase();
  return initials || "?";
}

export function TaskMemberAvatar({
  member,
  label,
  className,
}: {
  member: TaskAssigneeMember | null;
  label: string;
  className?: string;
}) {
  return (
    <Avatar size="sm" className={cn("size-4", className)}>
      {member?.avatarUrl ? <AvatarImage src={member.avatarUrl} alt={label} /> : null}
      <AvatarFallback className="text-[9px]">
        {member ? taskMemberInitials(label) : <User className="size-2.5" />}
      </AvatarFallback>
    </Avatar>
  );
}

export function TaskMemberLabel({
  member,
  fallback,
}: {
  member: TaskAssigneeMember | null;
  fallback: string;
}) {
  const label = member ? memberDisplayName(member) : fallback;
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5 px-1.5 py-1 text-[11px] text-muted-foreground">
      <TaskMemberAvatar member={member} label={label} />
      <span className="truncate">{label}</span>
    </span>
  );
}
