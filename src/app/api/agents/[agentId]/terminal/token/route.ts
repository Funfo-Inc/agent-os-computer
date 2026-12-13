import { NextResponse, type NextRequest } from "next/server";

import { agentRefFilter } from "@/lib/agents/agent-ref";
import { canRunAgent } from "@/lib/agents/run-access";
import { currentTenant } from "@/lib/api/current-tenant";
import { isLocalEdition } from "@/lib/local-edition";
import { runtimeSocketUrl } from "@/lib/runtime/browser-address";
import { loadTenantRuntime } from "@/lib/runtime/client";
import { supabaseAdmin } from "@/lib/supabase/server";
import { TERMINAL_TOKEN_TTL_SECONDS, mintTerminalToken } from "@/lib/terminal/token";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/** Must match TERMINAL_PATH in apps/mastra-runtime/src/terminal.ts. */
const TERMINAL_SOCKET_PATH = "/terminal";

type AgentRow = {
  id: string;
  slug: string;
  run_visibility: string | null;
  owner_user_id: string | null;
};

type Params = { params: Promise<{ agentId: string }> };

/**
 * A short-lived pass for the Mac app's Terminal: a shell in this agent's own
 * sandbox on the agent computer, typed into from the person's browser.
 *
 * The browser opens the socket itself, as it does for voice and the live
 * browser view, so what it gets here is the address and a token the agent
 * computer can check: this agent, this person, a few minutes. A local edition
 * only. In the cloud this address does not exist, and neither does the socket
 * (the agent computer refuses it unless it runs as a local edition): several
 * people share a cloud agent computer, and a shell there is a larger question.
 */
export async function POST(_req: NextRequest, { params }: Params): Promise<Response> {
  if (!isLocalEdition()) return NextResponse.json({ error: "not found" }, { status: 404, headers: NO_STORE });
  const tenant = await currentTenant();
  if (!tenant.ok) return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });

  const { agentId } = await params;
  const { data: agent } = await supabaseAdmin()
    .from("agents")
    .select("id, slug, run_visibility, owner_user_id")
    .eq("tenant_id", tenant.tenantId)
    .or(agentRefFilter(agentId))
    .maybeSingle<AgentRow>();
  if (!agent) return NextResponse.json({ error: "agent not found" }, { status: 404, headers: NO_STORE });

  const allowed = await canRunAgent({
    agentId: agent.id,
    runVisibility: agent.run_visibility,
    ownerUserId: agent.owner_user_id,
    userId: tenant.userId,
    tenantId: tenant.tenantId,
    callerRole: tenant.role,
  });
  if (!allowed) {
    return NextResponse.json({ error: "you don't have access to run this agent" }, { status: 403, headers: NO_STORE });
  }

  const record = await loadTenantRuntime(tenant.tenantId);
  if (!record.runtimeUrl || !record.runtimeAuthSecret) {
    return NextResponse.json({ error: "this agent computer is not set up yet" }, { status: 409, headers: NO_STORE });
  }

  const exp = Math.floor(Date.now() / 1000) + TERMINAL_TOKEN_TTL_SECONDS;
  const token = mintTerminalToken(record.runtimeAuthSecret, {
    tenantId: tenant.tenantId,
    agentSlug: agent.slug,
    // The name the chat route gives the agent computer for this person
    // (`user_email`): the shell opens on the same folder the chats use.
    user: tenant.userEmail ?? tenant.userId,
    exp,
  });
  return NextResponse.json(
    { wsUrl: runtimeSocketUrl(record.runtimeUrl, TERMINAL_SOCKET_PATH), token, expiresAt: exp * 1000 },
    { headers: NO_STORE },
  );
}
