import "server-only";

import { isAdminAgentSlug } from "@/lib/mastra/default-agents";
import { supabaseAdmin } from "@/lib/supabase/server";

/**
 * Public-agent helpers for the embed, shared by the agent-add API
 * (POST /api/embed/team/agents) and the direct-agent embed entry page
 * (/embed/team/[handle]/agent/[agentSlug]).
 *
 * "Addable" means: one of the workspace's own agents with
 * `run_visibility='public'`, excluding the Leader/admin. Members never touch a
 * public agent directly — adding clones it into a per-member private copy.
 */

export type AddablePublicAgent = {
  id: string;
  slug: string;
  name: string | null;
  description: string | null;
};

/** Workspace agents a member may add: public, runnable, and not the Leader. */
export async function listAddablePublicAgents(
  tenantId: string,
): Promise<AddablePublicAgent[]> {
  const { data } = await supabaseAdmin()
    .from("agents")
    .select("id, slug, name, description")
    .eq("tenant_id", tenantId)
    .eq("run_visibility", "public");
  return (data ?? [])
    .filter((a) => Boolean(a.slug) && !isAdminAgentSlug(a.slug as string))
    .map((a) => ({
      id: a.id,
      slug: a.slug as string,
      name: a.name,
      description: a.description,
    }));
}

export type AgentEmbedEntry = {
  /** The workspace's public source agent (what the intro dialog describes). */
  agent: { slug: string; name: string; description: string | null };
  /**
   * The member's own clone of that agent, if they've already added it — the
   * slug the chat surface should open. Null on first visit; the shell clones
   * on "agree" via POST /api/embed/team/agents.
   */
  memberAgentSlug: string | null;
};

/**
 * Resolve what the direct-agent embed page needs for one public agent: the
 * source agent's display info plus the member's existing clone (if any).
 * Returns null when the slug isn't one of the workspace's addable public
 * agents — the page renders "not available" rather than leaking whether a
 * private agent with that slug exists.
 */
export async function resolveAgentEmbedEntry(
  tenantId: string,
  agentSlug: string,
  userId: string,
): Promise<AgentEmbedEntry | null> {
  const addable = await listAddablePublicAgents(tenantId);
  const source = addable.find((a) => a.slug === agentSlug);
  if (!source) return null;

  const { data: clone } = await supabaseAdmin()
    .from("agents")
    .select("slug")
    .eq("tenant_id", tenantId)
    .eq("owner_user_id", userId)
    .eq("cloned_from_agent_id", source.id)
    .maybeSingle();

  return {
    agent: {
      slug: source.slug,
      name: source.name ?? source.slug,
      description: source.description,
    },
    memberAgentSlug: clone?.slug ?? null,
  };
}
