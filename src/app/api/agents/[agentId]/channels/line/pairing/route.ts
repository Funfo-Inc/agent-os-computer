import { randomInt } from "node:crypto";

import { NextResponse, type NextRequest } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { supabaseAdmin } from "@/lib/supabase/server";
import { agentRefFilter } from "@/lib/agents/agent-ref";
import { canRunAgentBySlug } from "@/lib/agents/run-access";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 15;

const NO_STORE = { "Cache-Control": "no-store" } as const;

const CODE_TTL_MS = 10 * 60 * 1000;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Self-service LINE pairing for the signed-in member (ANY role — pairing your
 * own LINE account is not an admin action; connecting the channel itself is).
 *
 *   POST   → mint a 6-digit code (10-min TTL) to DM to the agent's LINE bot.
 *            The runtime claims it via /api/runtime/line/pairing/claim.
 *   GET    → the caller's link status for this agent (the UI polls this while
 *            the code countdown runs).
 *   DELETE → unlink the caller's own LINE account from this agent.
 */

async function resolveAgentSlug(tenantId: string, value: string): Promise<string | null> {
  const admin = supabaseAdmin();
  const filter = agentRefFilter(value);
  const { data } = await admin
    .from("agents")
    .select("slug")
    .eq("tenant_id", tenantId)
    .or(filter)
    .maybeSingle<{ slug: string }>();
  return data?.slug ?? null;
}

type Params = { params: Promise<{ agentId: string }> };

export async function POST(_request: NextRequest, { params }: Params): Promise<Response> {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });
  }
  const { agentId } = await params;
  const slug = await resolveAgentSlug(tenant.tenantId, agentId);
  if (!slug) {
    return NextResponse.json({ error: "agent not found" }, { status: 404, headers: NO_STORE });
  }
  // Pairing makes this person a sender the agent answers. That is running
  // the agent, so it needs the same access as chatting with it: without the
  // check any member could pair with someone's private agent.
  if (!(await canRunAgentBySlug(tenant.tenantId, slug, tenant.userId, tenant.role))) {
    return NextResponse.json({ error: "you don't have access to run this agent" }, { status: 403, headers: NO_STORE });
  }

  const admin = supabaseAdmin();
  const expiresAt = new Date(Date.now() + CODE_TTL_MS).toISOString();
  // The partial unique index only spans UNCLAIMED codes, so colliding with a
  // live code for the same agent is the only conflict case — retry a few times.
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    const { error } = await admin.from("line_pairing_codes").insert({
      tenant_id: tenant.tenantId,
      agent_slug: slug,
      user_id: tenant.userId,
      code,
      expires_at: expiresAt,
    });
    if (!error) {
      return NextResponse.json({ code, expiresAt }, { headers: NO_STORE });
    }
    if (error.code !== "23505") {
      return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
    }
  }
  return NextResponse.json(
    { error: "could not mint a pairing code — try again" },
    { status: 500, headers: NO_STORE },
  );
}

export async function GET(_request: NextRequest, { params }: Params): Promise<Response> {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });
  }
  const { agentId } = await params;
  const slug = await resolveAgentSlug(tenant.tenantId, agentId);
  if (!slug) {
    return NextResponse.json({ error: "agent not found" }, { status: 404, headers: NO_STORE });
  }

  const { data: link, error } = await supabaseAdmin()
    .from("line_user_links")
    .select("line_display_name, created_at")
    .eq("tenant_id", tenant.tenantId)
    .eq("agent_slug", slug)
    .eq("user_id", tenant.userId)
    .maybeSingle();
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
  }
  return NextResponse.json(
    {
      linked: Boolean(link),
      lineDisplayName: link?.line_display_name ?? null,
      linkedAt: link?.created_at ?? null,
    },
    { headers: NO_STORE },
  );
}

export async function DELETE(_request: NextRequest, { params }: Params): Promise<Response> {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });
  }
  const { agentId } = await params;
  const slug = await resolveAgentSlug(tenant.tenantId, agentId);
  if (!slug) {
    return NextResponse.json({ error: "agent not found" }, { status: 404, headers: NO_STORE });
  }

  const { error } = await supabaseAdmin()
    .from("line_user_links")
    .delete()
    .eq("tenant_id", tenant.tenantId)
    .eq("agent_slug", slug)
    .eq("user_id", tenant.userId);
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
  }
  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}
