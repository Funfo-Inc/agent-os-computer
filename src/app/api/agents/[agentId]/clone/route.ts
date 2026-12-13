import { NextResponse, type NextRequest } from "next/server";

import { notifyAgentCloned } from "@/lib/agents/share-notifications";
import { cloneAgent } from "@/lib/api/agent-clone";
import { currentTenant } from "@/lib/api/current-tenant";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

type Params = { params: Promise<{ agentId: string }> };

/**
 * POST /api/agents/[agentId]/clone
 *
 * Fork a workspace agent into a new private agent owned by the caller — a
 * one-time independent snapshot of its config (see cloneAgent). Any workspace
 * member may clone any agent, since every agent's config is workspace-visible;
 * this is the member-friendly "create your own agent" path. `agentId` is the
 * source agent's id or slug.
 */
export async function POST(_request: NextRequest, { params }: Params) {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }

  const { agentId } = await params;
  const result = await cloneAgent(tenant.tenantId, tenant.userId, agentId, {
    callerRole: tenant.role,
  });
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status, headers: NO_STORE },
    );
  }

  // Tell the source agent's owner someone took a copy. Re-resolve the source
  // row (agentId may be an id or a slug); the helper is a no-op when the
  // source is unowned or the cloner IS the owner, and never fails the clone.
  const admin = supabaseAdmin();
  const UUID_RE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  let sourceQuery = admin
    .from("agents")
    .select("id, slug, name, owner_user_id")
    .eq("tenant_id", tenant.tenantId);
  sourceQuery = UUID_RE.test(agentId)
    ? sourceQuery.eq("id", agentId)
    : sourceQuery.eq("slug", agentId);
  const { data: source } = await sourceQuery.maybeSingle<{
    id: string;
    slug: string;
    name: string;
    owner_user_id: string | null;
  }>();
  if (source) {
    await notifyAgentCloned({
      admin,
      tenantId: tenant.tenantId,
      agent: { id: source.id, slug: source.slug, name: source.name },
      ownerUserId: source.owner_user_id,
      clonedBy: tenant.userId,
    });
  }

  return NextResponse.json({ agent: result.agent }, { status: 201, headers: NO_STORE });
}
