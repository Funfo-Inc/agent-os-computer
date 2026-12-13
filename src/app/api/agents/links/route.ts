import { NextResponse } from "next/server";

import {
  buildAgentLinks,
  type AgentLinkAgentRow,
  type AgentLinkChannelRow,
  type AgentLinkMcpRow,
  type AgentLinkOauthRow,
} from "@/lib/agents/agent-links";
import { currentTenant } from "@/lib/api/current-tenant";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * GET /api/agents/links
 *
 * The channels each agent is reachable on and the accounts it is signed in
 * to, for the HQ org chart's cards: `{ agents: { [slug]: AgentLinks } }`.
 * Platform and provider names with a working/failing state only — no account,
 * no bot name, no credential. Read from the database alone, so it answers
 * while the agent computer sleeps and never wakes it. Filtered to what the
 * caller may see (`buildAgentLinks`).
 */
export async function GET() {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });
  }
  const admin = supabaseAdmin();
  const [agents, grants, channels, oauth, mcp] = await Promise.all([
    admin
      .from("agents")
      .select("id, slug, owner_user_id, run_visibility, mcp_client_ids, status")
      .eq("tenant_id", tenant.tenantId),
    admin
      .from("agent_members")
      .select("agent_id, role")
      .eq("tenant_id", tenant.tenantId)
      .eq("user_id", tenant.userId),
    admin
      .from("channel_connections")
      .select("agent_slug, platform, status")
      .eq("tenant_id", tenant.tenantId),
    admin
      .from("tenant_llm_oauth_creds")
      .select("agent_id, provider, status")
      .eq("tenant_id", tenant.tenantId)
      .not("agent_id", "is", null),
    admin
      .from("agent_mcp_servers")
      .select("agent_id, runtime_mcp_client_id, name, oauth_status")
      .eq("tenant_id", tenant.tenantId)
      .eq("lane", "runtime")
      .not("agent_id", "is", null),
  ]);
  const failed = [agents, grants, channels, oauth, mcp].find((result) => result.error);
  if (failed?.error) {
    return NextResponse.json({ error: failed.error.message }, { status: 500, headers: NO_STORE });
  }

  const links = buildAgentLinks({
    userId: tenant.userId,
    agents: (agents.data ?? []) as AgentLinkAgentRow[],
    grants: new Map((grants.data ?? []).map((row) => [row.agent_id as string, row.role as string])),
    channels: (channels.data ?? []) as AgentLinkChannelRow[],
    oauth: (oauth.data ?? []) as AgentLinkOauthRow[],
    mcp: (mcp.data ?? []) as AgentLinkMcpRow[],
  });
  return NextResponse.json({ agents: links }, { headers: NO_STORE });
}
