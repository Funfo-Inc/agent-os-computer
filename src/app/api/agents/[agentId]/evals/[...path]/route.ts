import { NextResponse, type NextRequest } from "next/server";
import { currentTenant } from "@/lib/api/current-tenant";
import { canEditAgentBySlug } from "@/lib/api/agent-edit-guard";
import { canRunAgent } from "@/lib/agents/run-access";
import { supabaseAdmin } from "@/lib/supabase/server";
import { tenantRuntimeFetch } from "@/lib/runtime/client";
import {
  canReadEvalConversation,
  evalConversationMessages,
  evalOperation,
  runRequest,
  runSummary,
  visibleRun,
} from "@/lib/evals/gateway";
import type { EvalRun, EvalRunDetail } from "@/lib/evals/types";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;
const headers = { "Cache-Control": "no-store" };
type Params = { params: Promise<{ agentId: string; path: string[] }> };
const json = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers });

async function handle(request: NextRequest, { params }: Params) {
  const tenant = await currentTenant();
  if (!tenant.ok) return json({ error: tenant.error }, tenant.status);
  const { agentId, path } = await params;
  const op = evalOperation(request.method, path);
  if (!op || !/^[a-z0-9][a-z0-9_-]*$/.test(agentId))
    return json({ error: "Not found" }, 404);
  const { data: agent, error } = await supabaseAdmin()
    .from("agents")
    .select("id,owner_user_id,run_visibility")
    .eq("tenant_id", tenant.tenantId)
    .eq("slug", agentId)
    .maybeSingle();
  if (error) return json({ error: "Could not check agent access." }, 500);
  if (
    !agent ||
    !(await canRunAgent({
      agentId: agent.id,
      runVisibility: agent.run_visibility,
      ownerUserId: agent.owner_user_id,
      userId: tenant.userId,
      tenantId: tenant.tenantId,
      callerRole: tenant.role,
    }))
  ) {
    return json({ error: "Agent not found" }, 404);
  }
  const canEdit = await canEditAgentBySlug({
    tenantId: tenant.tenantId,
    agentSlug: agentId,
    userId: tenant.userId,
    callerRole: tenant.role,
  });
  if (op.edit && !canEdit)
    return json({ error: "Only the owner or editors can change tests." }, 403);
  let body: Record<string, unknown> | undefined;
  if (request.method === "POST" || request.method === "PATCH") {
    const raw = await request.text();
    if (raw.length > 100_000) return json({ error: "Test is too large." }, 413);
    let input: Record<string, unknown>;
    try {
      input = JSON.parse(raw);
      if (!input || typeof input !== "object" || Array.isArray(input))
        throw new Error();
    } catch {
      return json({ error: "Invalid request." }, 400);
    }
    if (op.start) {
      try {
        body = runRequest(input, tenant, agentId);
      } catch (error) {
        return json(
          {
            error: error instanceof Error ? error.message : "Invalid request.",
          },
          400,
        );
      }
    } else if (op.cancel) {
      body = { user_id: tenant.userId };
    } else {
      body = { test: input.test, created_by: tenant.userId };
    }
  }
  try {
    if (op.start) {
      const { response: capability } = await tenantRuntimeFetch(
        tenant.tenantId,
        `/admin/evals/${encodeURIComponent(agentId)}/tests`,
        { signal: AbortSignal.timeout(20_000) },
      );
      const supported = await capability.json().catch(() => null);
      if (!capability.ok || supported?.real_tasks !== true)
        return json(
          {
            error:
              "Real task tests require agent computer version 0.207.0 or later.",
            code: "UPDATE_REQUIRED",
          },
          409,
        );
    }
    if (op.conversation) {
      const { response: runResponse } = await tenantRuntimeFetch(
        tenant.tenantId,
        `/admin/evals/${encodeURIComponent(agentId)}/runs/${encodeURIComponent(path[1])}`,
        { signal: AbortSignal.timeout(20_000) },
      );
      const payload = await runResponse.json().catch(() => null);
      if (
        !runResponse.ok ||
        !payload?.run ||
        !canReadEvalConversation(payload.run, tenant.userId, path[3])
      ) {
        return json({ error: "Conversation not found" }, 404);
      }
      const outcome = (payload.run as EvalRunDetail).results
        ?.flatMap((r) => r.outcomes)
        .find((o) => o.thread_id === path[3]);
      const resourceId = outcome?.resource_id ?? `eval:${tenant.userId}`;
      const { response: messagesResponse } = await tenantRuntimeFetch(
        tenant.tenantId,
        `/api/memory/threads/${encodeURIComponent(path[3])}/messages?agentId=${encodeURIComponent(agentId)}&resourceId=${encodeURIComponent(resourceId)}&perPage=200&page=0`,
        { signal: AbortSignal.timeout(20_000) },
      );
      if (!messagesResponse.ok)
        return json(
          {
            error:
              "This test conversation is no longer available. Saved excerpts are kept.",
          },
          messagesResponse.status === 404 ? 410 : 502,
        );
      const messages = await messagesResponse.json();
      return json({
        messages: evalConversationMessages(messages.messages),
        has_more:
          messages.hasMore === true || messages.pagination?.hasMore === true,
      });
    }
    const { response } = await tenantRuntimeFetch(
      tenant.tenantId,
      `/admin/evals/${encodeURIComponent(agentId)}/${path.map(encodeURIComponent).join("/")}`,
      {
        method: request.method,
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(50_000),
      },
    );
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      if (response.status === 404 && path.length === 1)
        return json(
          {
            error: "Tests require agent computer version 0.206.0 or later.",
            code: "UPDATE_REQUIRED",
          },
          409,
        );
      return json(
        {
          error: data?.error ?? "Could not load tests.",
          ...(data?.code ? { code: data.code } : {}),
        },
        response.status,
      );
    }
    if (path[0] === "runs" && request.method === "GET") {
      return path.length === 1
        ? json({ runs: ((data?.runs ?? []) as EvalRun[]).map(runSummary) })
        : json({ run: visibleRun(data.run as EvalRunDetail, tenant.userId) });
    }
    return json({ ...data, can_edit: canEdit });
  } catch {
    return json(
      { error: "The agent computer could not be reached. Try again." },
      502,
    );
  }
}
export { handle as GET, handle as POST, handle as PATCH, handle as DELETE };
