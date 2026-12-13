import type { ChatConversation, RuntimeAgentRow } from "@/components/shell/types";

/**
 * The chat sidebar's one row per agent (`cv_agent_<slug>`), rebuilt from the
 * current /api/agents rows, with real session threads carried over.
 */
export function mergeRuntimeConversations(
  prev: ChatConversation[],
  agents: RuntimeAgentRow[],
): ChatConversation[] {
  const indexed = new Map(prev.map((c) => [c.id, c] as const));
  // Dedup agents by their conversation id. A fresh-workspace /api/agents
  // response can briefly list the same agent twice while the runtime is still
  // mirroring its config into Supabase.
  const seenAgentIds = new Set<string>();
  const uniqueAgents = agents.filter((agent) => {
    // An archived agent is unloaded and leaves the team list: it can't answer,
    // and a successor often keeps its name (an agent's slug can't change, so
    // moving one to a new address archives the old one). It stays on the
    // Agents page, where it can be restored.
    if (agent.editor_status === "archived") return false;
    const id = `cv_agent_${agent.slug}`;
    if (seenAgentIds.has(id)) return false;
    seenAgentIds.add(id);
    return true;
  });
  const next: ChatConversation[] = uniqueAgents.map((agent) => {
    const id = `cv_agent_${agent.slug}`;
    const existing = indexed.get(id);
    if (existing) {
      // Preserve any user-typed history that's already accumulated.
      return {
        ...existing,
        title: agent.name,
        preview: existing.preview || "No messages yet.",
        participants: [agent.name],
        agents: [agent.name],
        runtimeAgentId: agent.id,
        runtimeAgentSlug: agent.slug,
        threadAgentSlug: existing.threadAgentSlug ?? agent.slug,
        runtimeAgentModel: agent.model ?? undefined,
        runtimeAgentToolNames: agent.tool_names ?? [],
        runtimeAgentMcpClientIds: agent.mcp_client_ids ?? [],
        runtimeAgentSkillNames: agent.skill_names ?? [],
        agentIsOwner: agent.is_owner,
        agentOwnerUserId: agent.owner_user_id ?? null,
        agentRunVisibility: agent.run_visibility ?? null,
        agentCanRun: agent.can_run,
      };
    }
    return {
      id,
      kind: "dm" as const,
      origin: "native" as const,
      title: agent.name,
      preview: "No messages yet.",
      participants: [agent.name],
      agents: [agent.name],
      runtimeAgentId: agent.id,
      runtimeAgentSlug: agent.slug,
      threadAgentSlug: agent.slug,
      runtimeAgentModel: agent.model ?? undefined,
      runtimeAgentToolNames: agent.tool_names ?? [],
      runtimeAgentMcpClientIds: agent.mcp_client_ids ?? [],
      runtimeAgentSkillNames: agent.skill_names ?? [],
      agentIsOwner: agent.is_owner,
      agentOwnerUserId: agent.owner_user_id ?? null,
      agentRunVisibility: agent.run_visibility ?? null,
      agentCanRun: agent.can_run,
      updatedAt: "now",
      unread: false,
      mention: false,
      needsApproval: false,
      saved: false,
      priority: "normal" as const,
      messages: [],
      // Synthetic agent placeholders are always "owned" by the local
      // user — they're a per-user shortcut, not a real shared session.
      // A first send through this placeholder materializes a new
      // chat_sessions row with the caller as the owner.
      isOwner: true,
      isShared: false,
    };
  });
  // Carry over only non-agent conversations (real user threads). Every
  // `cv_agent_<slug>` placeholder is regenerated above from the CURRENT agent
  // rows, so prev placeholders are dropped rather than carried over: a slug that
  // changed between the first (runtime-cold, Supabase fallback) and second
  // (runtime-ready) /api/agents fetch on a fresh workspace would otherwise leave
  // a stale placeholder that renders as a duplicate agent in the sidebar.
  const carryOver = prev.filter((c) => !c.id.startsWith("cv_agent_"));
  return [...next, ...carryOver];
}
