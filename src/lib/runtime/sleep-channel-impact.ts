import "server-only";

import { canEditAgentSync } from "@/lib/agents/edit-access";
import type { TenantRole } from "@/lib/agents/run-access";
import { ALWAYS_ON_PLATFORMS, isAlwaysOnPlatform, type SleepChannelImpact } from "@/lib/runtime/always-on-channels";
import { supabaseAdmin } from "@/lib/supabase/server";

/** The durable index only: viewing power settings must not wake the computer. */
export async function readSleepChannelImpact(tenant: {
  tenantId: string; userId: string; role: TenantRole;
}): Promise<SleepChannelImpact> {
  const impact: SleepChannelImpact = { agents: [], privateAgentCount: 0 };
  const admin = supabaseAdmin();
  const { data: connections, error } = await admin.from("channel_connections")
    .select("agent_slug, platform, status")
    .eq("tenant_id", tenant.tenantId)
    .in("platform", [...ALWAYS_ON_PLATFORMS])
    // Pending/error connections retain the same always-on pin as active ones.
    .neq("status", "disabled");
  if (error) throw new Error(error.message);
  if (!connections?.length) return impact;

  const [{ data: agents, error: agentsError }, { data: grants, error: grantsError }] = await Promise.all([
    admin.from("agents").select("id, slug, name, status, run_visibility, owner_user_id")
      .eq("tenant_id", tenant.tenantId).in("slug", [...new Set(connections.map((row) => row.agent_slug))]),
    admin.from("agent_members").select("agent_id")
      .eq("tenant_id", tenant.tenantId).eq("user_id", tenant.userId).eq("role", "editor"),
  ]);
  if (agentsError || grantsError) throw new Error((agentsError ?? grantsError)!.message);
  const bySlug = new Map((agents ?? []).map((agent) => [agent.slug, agent]));
  const editorIds = new Set((grants ?? []).map((grant) => grant.agent_id));
  const visible = new Map<string, SleepChannelImpact["agents"][number]>();
  const privateAgents = new Set<string>();
  for (const connection of connections) {
    const agent = bySlug.get(connection.agent_slug);
    if (!agent || agent.status === "archived" || agent.status === "deleted") continue;
    if (!isAlwaysOnPlatform(connection.platform)) continue;
    // Match canReadAgentChannelsBySlug: running/cloning a private agent does
    // not grant access to its channels, even to a computer owner or admin.
    if (agent.run_visibility === "private" && !canEditAgentSync(agent, tenant.userId, editorIds, tenant.role)) {
      if (tenant.role === "owner" || tenant.role === "admin") privateAgents.add(agent.slug);
      continue;
    }
    const entry = visible.get(agent.slug) ?? { slug: agent.slug, name: agent.name || agent.slug, channels: [] };
    entry.channels.push({ platform: connection.platform, status: connection.status });
    visible.set(agent.slug, entry);
  }
  impact.agents = [...visible.values()].sort((a, b) => a.name.localeCompare(b.name) || a.slug.localeCompare(b.slug));
  for (const agent of impact.agents) agent.channels.sort((a, b) => a.platform.localeCompare(b.platform));
  impact.privateAgentCount = privateAgents.size;
  return impact;
}
