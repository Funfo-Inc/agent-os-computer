import type { RuntimeEditorAgent, SupabaseAgent } from "@/lib/api/runtime-agents";

/**
 * The Supabase `agents` row `mirrorRuntimeAgents` upserts for one runtime
 * agent. Pure (no `server-only`) so the drift check below is unit-testable.
 */
export function agentMirrorRow(tenantId: string, agent: RuntimeEditorAgent) {
  return {
    tenant_id: tenantId,
    slug: agent.slug,
    name: agent.name,
    description: agent.description ?? null,
    model: agent.model,
    instructions: agent.instructions,
    tool_names: agent.tool_names ?? [],
    mcp_client_ids: agent.mcp_client_ids ?? [],
    skill_names: agent.skill_names ?? [],
    subagent_slugs: agent.subagent_slugs ?? [],
    skillsFormat: agent.skillsFormat ?? "xml",
    status: "active" as const,
  };
}

/**
 * The runtime agents whose Supabase mirror row is missing or differs from what
 * `mirrorRuntimeAgents` would write. In steady state this is empty, so a list
 * read can skip the upsert — and the full re-read after it — entirely.
 */
export function staleMirrorAgents(
  agents: RuntimeEditorAgent[],
  indexed: SupabaseAgent[],
): RuntimeEditorAgent[] {
  const bySlug = new Map(indexed.map((row) => [row.slug, row as Record<string, unknown>]));
  return agents.filter((agent) => {
    const current = bySlug.get(agent.slug);
    if (!current) return true;
    return Object.entries(agentMirrorRow("", agent)).some(
      ([key, value]) =>
        key !== "tenant_id" &&
        // An undefined field is dropped from the upsert body, so it never differs.
        value !== undefined &&
        JSON.stringify(value) !== JSON.stringify(current[key] ?? null),
    );
  });
}
