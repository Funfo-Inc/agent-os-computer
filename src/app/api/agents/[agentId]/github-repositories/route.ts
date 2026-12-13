import { agentRefFilter } from "@/lib/agents/agent-ref";
import { canRunAgent } from "@/lib/agents/run-access";
import { currentTenant } from "@/lib/api/current-tenant";
import { canPickCodingRepository, isGithubRepository, type RepositoryList } from "@/lib/chat/coding-repository";
import { signsInOnComputer } from "@/lib/connections/computer-sign-in";
import { tenantRuntimeFetch } from "@/lib/runtime/client";
import { listGithubRepositories, mintGithubAccessToken } from "@/lib/serverless/github-oauth";
import { supabaseAdmin } from "@/lib/supabase/server";

const headers = { "Cache-Control": "private, no-store" };
const failure = (error: string, status: number) => Response.json({ error }, { status, headers });

export async function GET(request: Request, { params }: { params: Promise<{ agentId: string }> }) {
  const tenant = await currentTenant();
  if (!tenant.ok) return failure(tenant.error, tenant.status);
  const query = new URL(request.url).searchParams;
  const page = Number(query.get("page") ?? 1);
  const installationPage = Number(query.get("installationPage") ?? 1);
  if (![page, installationPage].every((n) => Number.isSafeInteger(n) && n > 0)) return failure("invalid_page", 400);

  const { agentId } = await params;
  const { data: agent } = await supabaseAdmin().from("agents")
    .select("id, slug, run_visibility, owner_user_id, tool_names")
    .eq("tenant_id", tenant.tenantId).or(agentRefFilter(agentId)).maybeSingle();
  if (!agent || !canPickCodingRepository(agent) || !await canRunAgent({
    agentId: agent.id, runVisibility: agent.run_visibility, ownerUserId: agent.owner_user_id,
    userId: tenant.userId, tenantId: tenant.tenantId, callerRole: tenant.role,
  })) return failure("agent_unavailable", 404);

  try {
    if (signsInOnComputer()) {
      const { response } = await tenantRuntimeFetch(tenant.tenantId, "/admin/github/repositories", {
        method: "POST",
        body: JSON.stringify({ agentSlug: agent.slug, page }),
        signal: AbortSignal.timeout(35_000),
      });
      if (response.status === 404) return failure("update_mac", 409);
      if (!response.ok) return failure("unavailable", 502);
      const { connected, repositories } = await response.json();
      if (connected === false) return failure("disconnected", 409);
      if (!Array.isArray(repositories) || !repositories.every(isGithubRepository)) return failure("unavailable", 502);
      return Response.json({
        repositories, next: repositories.length === 100 ? { page: page + 1, installationPage: 1 } : null,
      } satisfies RepositoryList, { headers });
    }
    const token = await mintGithubAccessToken(tenant.tenantId, { agentId: agent.id, ownerUserId: tenant.userId });
    if (!token.ok) return failure("disconnected", 409);
    return Response.json(await listGithubRepositories(token, { page, installationPage }), { headers });
  } catch {
    return failure("unavailable", 502);
  }
}
