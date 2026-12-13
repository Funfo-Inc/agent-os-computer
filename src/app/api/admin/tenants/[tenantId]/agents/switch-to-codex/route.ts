import { NextResponse } from "next/server";

import { migrateWorkspaceAgentsToCodex } from "@/lib/api/codex-agent-migration";
import { loadRuntimeAgents } from "@/lib/api/runtime-agents";
import {
  NO_STORE_HEADERS,
  jsonError,
  requireTenantMember,
} from "@/lib/api/tenant-route-guard";
import { codexEquivalentModel } from "@/lib/models/codex-migration";
import { getCodexStatus } from "@/lib/serverless/codex-oauth";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

/**
 * Move a workspace's agents from OpenAI-API models onto the connected ChatGPT
 * (Codex) subscription. Rewrites each agent on an `openai/*` model to its
 * `codex/*` equivalent so they run on the subscription with no API key.
 *
 *   GET  -> { connected, candidates } so the UI can show "Switch N agents".
 *   POST -> migrate; returns { migrated, total, failed }.
 */

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ tenantId: string }> },
) {
  const { tenantId } = await params;
  const guard = await requireTenantMember(tenantId, "member");
  if (!guard.ok) return guard.response;

  const status = await getCodexStatus(tenantId).catch(() => null);
  const connected = status?.status === "active";

  const list = await loadRuntimeAgents(tenantId, { timeoutMs: 15_000 });
  const candidates = list.ok
    ? list.agents.filter((agent) => codexEquivalentModel(agent.model) !== null).length
    : 0;

  return NextResponse.json(
    { connected, candidates, asleep: list.asleep },
    { headers: NO_STORE_HEADERS },
  );
}

export async function POST(
  _req: Request,
  { params }: { params: Promise<{ tenantId: string }> },
) {
  const { tenantId } = await params;
  const guard = await requireTenantMember(tenantId, "admin");
  if (!guard.ok) return guard.response;

  const status = await getCodexStatus(tenantId).catch(() => null);
  if (status?.status !== "active") {
    return jsonError("Connect a ChatGPT subscription first.", 409);
  }

  const result = await migrateWorkspaceAgentsToCodex(tenantId);
  return NextResponse.json(result, { headers: NO_STORE_HEADERS });
}
