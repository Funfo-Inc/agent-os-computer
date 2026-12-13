"use client";

import * as React from "react";

import { AgentAvatar } from "@/components/agent-art/agent-avatar";
import { useWorkspaceMembers } from "@/components/agents/canvas/use-workspace-members";
import { type AgentOwner, agentOwnerUserId } from "@/components/chat/agent-owner";
import { useChatConversations } from "@/components/chat/context";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/** The member who owns this agent, with the name and photo the header shows. */
export function useAgentOwner(agentSlug: string | null | undefined): AgentOwner | null {
  const { runtimeAgents } = useChatConversations();
  const { members, callerUserId } = useWorkspaceMembers();
  const ownerId = React.useMemo(
    () => agentOwnerUserId(runtimeAgents.find((agent) => agent.slug === agentSlug) ?? null),
    [agentSlug, runtimeAgents],
  );
  return React.useMemo(() => {
    if (!ownerId || ownerId === callerUserId) return null;
    const member = members.find((row) => row.userId === ownerId);
    // Someone who has left the agent computer has no name to show here.
    const name = member?.name?.trim() || member?.email?.split("@")[0]?.trim();
    return member && name ? { userId: ownerId, name, avatarUrl: member.avatarUrl } : null;
  }, [callerUserId, members, ownerId]);
}

/**
 * An agent's mark, with its owner's photo on the corner when it belongs to
 * another member: Office Nina, worn by the person she works for.
 */
export function AgentAvatarWithOwner({
  slug,
  name,
  owner,
  px,
  className,
}: {
  slug: string;
  name: string;
  owner: AgentOwner | null;
  px: number;
  className?: string;
}) {
  const t = useT();
  const badge = Math.max(14, Math.round(px / 2));
  return (
    <span className={cn("relative inline-flex shrink-0", className)} style={{ width: px, height: px }}>
      <AgentAvatar slug={slug} name={name} px={px} className="size-full!" />
      {owner ? (
        <Avatar
          className="absolute -right-1 -bottom-1 ring-2 ring-background"
          style={{ width: badge, height: badge }}
          title={t("{name}'s agent", { name: owner.name })}
        >
          {owner.avatarUrl ? <AvatarImage src={owner.avatarUrl} alt={owner.name} /> : null}
          <AvatarFallback className="text-[9px] font-medium">
            {owner.name.slice(0, 1).toUpperCase()}
          </AvatarFallback>
        </Avatar>
      ) : null}
    </span>
  );
}
