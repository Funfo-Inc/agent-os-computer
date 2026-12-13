import { NextResponse, type NextRequest } from "next/server";

import type { TenantRole } from "@/lib/agents/run-access";
import { buildTeamsAppPackage } from "@/lib/agents/teams-manifest";
import { canEditAgentBySlug } from "@/lib/api/agent-edit-guard";
import { currentTenant } from "@/lib/api/current-tenant";
import { supabaseAdmin } from "@/lib/supabase/server";
import { agentRefFilter } from "@/lib/agents/agent-ref";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

type Params = { params: Promise<{ agentId: string }> };

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * GET → the agent's Teams app package (manifest.json + icons) as a zip. Needs
 * an existing Teams connection: the manifest's id/botId is the Entra app id
 * the operator registered, which only the connect flow knows. Guarded like the
 * connect flow itself (agent owner/collaborators) — the package is part of
 * wiring the channel up.
 */
export async function GET(request: NextRequest, { params }: Params): Promise<Response> {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });
  }

  const { agentId } = await params;
  const admin = supabaseAdmin();
  // Same slug-or-uuid resolution as the channels route, widened to fetch the
  // display fields the manifest needs.
  const filter = agentRefFilter(agentId);
  const { data: agent } = await admin
    .from("agents")
    .select("slug, name, description")
    .eq("tenant_id", tenant.tenantId)
    .or(filter)
    .maybeSingle<{ slug: string; name: string | null; description: string | null }>();
  if (!agent) {
    return NextResponse.json({ error: "agent not found" }, { status: 404, headers: NO_STORE });
  }

  const canEdit = await canEditAgentBySlug({
    tenantId: tenant.tenantId,
    agentSlug: agent.slug,
    userId: tenant.userId,
    callerRole: tenant.role as TenantRole,
  });
  if (!canEdit) {
    return NextResponse.json(
      { error: "only this agent's owner or collaborators can download the Teams app package" },
      { status: 403, headers: NO_STORE },
    );
  }

  const { data: connection } = await admin
    .from("channel_connections")
    .select("status, external_app_id")
    .eq("tenant_id", tenant.tenantId)
    .eq("agent_slug", agent.slug)
    .eq("platform", "teams")
    .maybeSingle<{ status: string; external_app_id: string | null }>();
  if (!connection || connection.status === "disabled" || !connection.external_app_id) {
    return NextResponse.json(
      { error: "connect the Teams channel first — the app package needs the bot's app id" },
      { status: 409, headers: NO_STORE },
    );
  }

  const zip = buildTeamsAppPackage({
    appId: connection.external_app_id,
    agentSlug: agent.slug,
    agentName: agent.name ?? agent.slug,
    agentDescription: agent.description,
    baseUrl: request.nextUrl.origin,
  });

  return new Response(new Uint8Array(zip), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${agent.slug}-teams-app.zip"`,
      ...NO_STORE,
    },
  });
}
