import { NextResponse, type NextRequest } from "next/server";

import { canEditAgentBySlug } from "@/lib/api/agent-edit-guard";
import { currentTenant } from "@/lib/api/current-tenant";
import { normalizePhoneNumber, registerImessageContact } from "@/lib/channels/imessage-contacts";
import { supabaseAdmin } from "@/lib/supabase/server";
import { agentRefFilter } from "@/lib/agents/agent-ref";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
// Registering can wake a sleeping agent computer (the Photon secret lives there).
export const maxDuration = 60;

const NO_STORE = { "Cache-Control": "no-store" } as const;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
 * POST → let someone text this agent over iMessage: register their number with
 * the agent's Photon project and return the number they text (their own pool
 * number on a shared pool, the line on a dedicated one) plus an `sms:` link.
 *
 * Editors only: on a shared pool every person takes one of the plan's few
 * slots (Free 25, Pro 100). Members linking their OWN phone go through the
 * pairing route instead.
 */
export async function POST(request: NextRequest, { params }: Params): Promise<Response> {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });
  }
  const { agentId } = await params;
  const slug = await resolveAgentSlug(tenant.tenantId, agentId);
  if (!slug) return NextResponse.json({ error: "agent not found" }, { status: 404, headers: NO_STORE });
  const canEdit = await canEditAgentBySlug({
    tenantId: tenant.tenantId,
    agentSlug: slug,
    userId: tenant.userId,
    callerRole: tenant.role,
  });
  if (!canEdit) {
    return NextResponse.json(
      { error: "only this agent's owner or collaborators can add people to its iMessage" },
      { status: 403, headers: NO_STORE },
    );
  }

  const body = (await request.json().catch(() => null)) as {
    phoneNumber?: unknown;
    firstName?: unknown;
    defaultCallingCode?: unknown;
  } | null;
  const phoneNumber =
    typeof body?.phoneNumber === "string"
      ? normalizePhoneNumber(body.phoneNumber, {
          defaultCallingCode: typeof body.defaultCallingCode === "string" ? body.defaultCallingCode : null,
        })
      : null;
  if (!phoneNumber) {
    return NextResponse.json(
      { error: "Enter a phone number with its country code, e.g. +81 90 1234 5678.", code: "invalid_number" },
      { status: 400, headers: NO_STORE },
    );
  }
  const firstName =
    typeof body?.firstName === "string" && body.firstName.trim() ? body.firstName.trim().slice(0, 80) : null;

  const result = await registerImessageContact(tenant.tenantId, slug, { phoneNumber, firstName });
  if (!result.ok) {
    return NextResponse.json({ error: result.error, code: result.code }, { status: result.status, headers: NO_STORE });
  }
  return NextResponse.json(
    {
      phoneNumber: result.phoneNumber,
      textNumber: result.textNumber,
      lineType: result.lineType,
      smsUrl: result.smsUrl,
    },
    { headers: NO_STORE },
  );
}
