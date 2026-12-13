import { NextResponse, type NextRequest } from "next/server";

import { canEditAgentBySlug } from "@/lib/api/agent-edit-guard";
import { currentTenant } from "@/lib/api/current-tenant";
import { RuntimeHttpError, tenantRuntimeApi } from "@/lib/runtime/client";
import { supabaseAdmin } from "@/lib/supabase/server";
import { agentRefFilter } from "@/lib/agents/agent-ref";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 15;

const NO_STORE = { "Cache-Control": "no-store" } as const;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Params = { params: Promise<{ agentId: string }> };

async function resolveAgentSlug(tenantId: string, value: string): Promise<string | null> {
  const filter = agentRefFilter(value);
  const { data } = await supabaseAdmin()
    .from("agents")
    .select("slug")
    .eq("tenant_id", tenantId)
    .or(filter)
    .maybeSingle<{ slug: string }>();
  return data?.slug ?? null;
}

/**
 * POST → hand the number WeChat shows on the phone to the agent computer's
 * live QR handshake (apps/mastra-runtime wechat-register.ts). Part of
 * connecting, so it follows the same per-agent edit rule as the connect POST.
 *
 * Body: { code } — the digits as shown.
 */
export async function POST(request: NextRequest, { params }: Params): Promise<Response> {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });
  }
  const { agentId } = await params;
  const slug = await resolveAgentSlug(tenant.tenantId, agentId);
  if (!slug) {
    return NextResponse.json({ error: "agent not found" }, { status: 404, headers: NO_STORE });
  }
  const canEdit = await canEditAgentBySlug({
    tenantId: tenant.tenantId,
    agentSlug: slug,
    userId: tenant.userId,
    callerRole: tenant.role,
  });
  if (!canEdit) {
    return NextResponse.json(
      { error: "only this agent's owner or collaborators can connect channels" },
      { status: 403, headers: NO_STORE },
    );
  }

  const body = (await request.json().catch(() => null)) as { code?: unknown } | null;
  const code = typeof body?.code === "string" ? body.code.replace(/\s+/g, "") : "";
  if (!/^\d{1,12}$/.test(code)) {
    return NextResponse.json(
      { error: "enter the number shown in WeChat" },
      { status: 400, headers: NO_STORE },
    );
  }

  try {
    await tenantRuntimeApi(tenant.tenantId, "/admin/channels/wechat/verify-code", {
      method: "POST",
      body: JSON.stringify({ agentSlug: slug, code }),
      passive: false,
    });
  } catch (err) {
    if (err instanceof RuntimeHttpError && err.status === 409) {
      return NextResponse.json(
        { error: "This connection isn't waiting for a number any more — check the card or connect again." },
        { status: 409, headers: NO_STORE },
      );
    }
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 502, headers: NO_STORE });
  }
  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}
