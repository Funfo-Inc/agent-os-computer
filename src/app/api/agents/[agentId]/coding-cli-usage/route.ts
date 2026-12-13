import { agentRefFilter } from "@/lib/agents/agent-ref";
import { canRunAgent } from "@/lib/agents/run-access";
import { currentTenant } from "@/lib/api/current-tenant";
import { signsInOnComputer } from "@/lib/connections/computer-sign-in";
import { codingCliPickerForAgent } from "@/lib/models/coding-cli-options";
import { codexPlanWindows, type CodingCliUsage, type PlanWindow } from "@/lib/models/coding-cli-usage";
import { isRuntimeAsleepResponse, tenantRuntimeFetch } from "@/lib/runtime/client";
import { mintClaudeCodeToken } from "@/lib/serverless/claude-code-connection";
import { mintCodexAccessToken } from "@/lib/serverless/codex-oauth";
import { supabaseAdmin } from "@/lib/supabase/server";

export const maxDuration = 60;
const headers = { "Cache-Control": "no-store" };

function usage(state: CodingCliUsage["state"], windows: PlanWindow[] = []) {
  return Response.json({ state, windows } satisfies CodingCliUsage, { headers });
}

async function codexUsage(tenantId: string) {
  const token = await mintCodexAccessToken(tenantId, { use: "codex-cli" });
  if (!token.ok) return usage(token.status === 404 ? "disconnected" : "unavailable");
  const response = await fetch("https://chatgpt.com/backend-api/wham/usage", {
    headers: {
      Authorization: `Bearer ${token.accessToken}`,
      ...(token.accountId && { "ChatGPT-Account-Id": token.accountId }),
    },
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) return usage("unavailable");
  const windows = codexPlanWindows(await response.json());
  return usage(windows.length ? "ready" : "unavailable", windows);
}

async function claudeUsage(tenantId: string, agent: { id: string; slug: string }) {
  let token: string | null = null;
  if (!signsInOnComputer()) {
    const credential = await mintClaudeCodeToken(tenantId, agent.id);
    if (!credential.ok) return usage(credential.status === 404 ? "disconnected" : "unavailable");
    token = credential.token;
  }
  const { response } = await tenantRuntimeFetch(tenantId, "/admin/claude-code/usage", {
    method: "POST",
    passive: true,
    redirect: "error",
    body: JSON.stringify({ agentSlug: agent.slug, token }),
    signal: AbortSignal.timeout(18_000),
  });
  if (isRuntimeAsleepResponse(response)) return usage("asleep");
  if (response.status === 404) return usage("update-computer");
  if (!response.ok) return usage("unavailable");
  const { windows, recentRequests } = await response.json() as Pick<CodingCliUsage, "windows" | "recentRequests">;
  return Response.json({
    state: windows.length ? "ready" : "unavailable", windows, recentRequests,
  } satisfies CodingCliUsage, { headers });
}

export async function GET(_request: Request, { params }: { params: Promise<{ agentId: string }> }) {
  const tenant = await currentTenant();
  if (!tenant.ok) return Response.json({ error: tenant.error }, { status: tenant.status, headers });
  const { agentId } = await params;
  const { data: agent } = await supabaseAdmin().from("agents")
    .select("id, slug, run_visibility, owner_user_id, tool_names")
    .eq("tenant_id", tenant.tenantId).or(agentRefFilter(agentId)).maybeSingle();
  if (!agent || !await canRunAgent({
    agentId: agent.id, runVisibility: agent.run_visibility, ownerUserId: agent.owner_user_id,
    userId: tenant.userId, tenantId: tenant.tenantId, callerRole: tenant.role,
  })) return Response.json({ error: "agent unavailable" }, { status: 404, headers });
  const picker = codingCliPickerForAgent(agent);
  if (!picker) return Response.json({ error: "No coding CLI" }, { status: 404, headers });
  try {
    return picker.cli === "codex" ? await codexUsage(tenant.tenantId) : await claudeUsage(tenant.tenantId, agent);
  } catch {
    return usage("unavailable");
  }
}
