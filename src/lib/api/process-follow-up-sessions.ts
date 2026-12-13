import { isRuntimeAsleepResponse, tenantRuntimeFetch } from "@/lib/runtime/client";
import type { supabaseAdmin } from "@/lib/supabase/server";

// A new watch can only be registered by a turn. Once the runtime reports
// zero watches, idle sidebar polls can reuse that answer until a run changes.
const idleByTenant = new Map<string, string>();

export async function visibleProcessWaits(
  admin: ReturnType<typeof supabaseAdmin>, tenantId: string, visibilityFilter: string,
): Promise<Record<string, string> | null> {
  const latest = await admin.from("background_agent_runs").select("id, updated_at")
    .eq("tenant_id", tenantId).order("updated_at", { ascending: false }).limit(1).maybeSingle();
  if (latest.error) return null;
  if (!latest.data) return {};
  const revision = `${latest.data.id}:${latest.data.updated_at}`;
  if (idleByTenant.get(tenantId) === revision) return {};

  try {
    const { response, transport } = await tenantRuntimeFetch(tenantId, "/admin/process-follow-ups", {
      passive: true,
      signal: AbortSignal.timeout(3_000),
    });
    // A sleeping runtime has no processes. Older images lack watch status.
    if (transport.providerUnavailable) return null;
    let ids: string[] = [];
    if (response.ok) {
      const body = await response.json();
      if (!Array.isArray(body.sessionIds) || !body.sessionIds.every((id: unknown) => typeof id === "string")) return null;
      ids = body.sessionIds;
    } else if (response.status !== 404 && !isRuntimeAsleepResponse(response)) {
      return null;
    }
    if (ids.length === 0) {
      if (idleByTenant.size >= 256) idleByTenant.delete(idleByTenant.keys().next().value!);
      idleByTenant.set(tenantId, revision);
      return {};
    }
    // Watches are tenant-wide. Apply the session list's owner/share filter
    // before returning IDs or rolling them up to an agent, including threads
    // beyond the first page of results.
    const visible = await admin.from("chat_sessions").select("id, agents!inner ( slug )")
      .eq("tenant_id", tenantId).is("channel_platform", null).or(visibilityFilter).in("id", ids);
    if (visible.error) return null;
    const waits: Record<string, string> = {};
    for (const session of visible.data) {
      const agent = Array.isArray(session.agents) ? session.agents[0] : session.agents;
      if (agent?.slug) waits[session.id] = agent.slug;
    }
    return waits;
  } catch {
    return null;
  }
}
