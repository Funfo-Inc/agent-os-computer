import { NextResponse, type NextRequest } from "next/server";

import { canRunAgent } from "@/lib/agents/run-access";
import { currentTenant } from "@/lib/api/current-tenant";
import { needsAgentIntro } from "@/lib/chat/agent-intro";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;
const AGENT_SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,62}$/i;

/**
 * GET /api/chat/sessions/intro?agent=<slug>
 *
 * Whether opening a chat with `agent` should prefill its introduction prompt
 * (`agent-intro.ts`): the caller may run the agent and has no conversation
 * with it yet — any thread they own, the intro itself included, means they
 * have met. Read off `chat_sessions` alone, so it never wakes the agent
 * computer.
 *
 * Answers `{ needsIntro: boolean }`; an unknown agent is `false`.
 */
export async function GET(request: NextRequest): Promise<Response> {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });
  }
  const slug = new URL(request.url).searchParams.get("agent") ?? "";
  if (!AGENT_SLUG_RE.test(slug)) {
    return NextResponse.json({ error: "agent is required" }, { status: 400, headers: NO_STORE });
  }

  const admin = supabaseAdmin();
  const { data: agent, error: agentError } = await admin
    .from("agents")
    .select("id, run_visibility, owner_user_id")
    .eq("tenant_id", tenant.tenantId)
    .eq("slug", slug)
    .maybeSingle();
  if (agentError) {
    return NextResponse.json({ error: agentError.message }, { status: 500, headers: NO_STORE });
  }
  if (!agent) return NextResponse.json({ needsIntro: false }, { headers: NO_STORE });

  const [canRun, existing] = await Promise.all([
    canRunAgent({
      agentId: agent.id,
      runVisibility: agent.run_visibility,
      ownerUserId: agent.owner_user_id,
      userId: tenant.userId,
      tenantId: tenant.tenantId,
    }),
    admin
      .from("chat_sessions")
      .select("id")
      .eq("tenant_id", tenant.tenantId)
      .eq("agent_id", agent.id)
      .eq("user_id", tenant.userId)
      .limit(1),
  ]);
  if (existing.error) {
    return NextResponse.json({ error: existing.error.message }, { status: 500, headers: NO_STORE });
  }
  const needsIntro = needsAgentIntro({
    canRun,
    hasConversation: (existing.data ?? []).length > 0,
  });
  return NextResponse.json({ needsIntro }, { headers: NO_STORE });
}
