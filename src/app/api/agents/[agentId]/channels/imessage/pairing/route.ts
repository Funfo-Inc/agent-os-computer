import { NextResponse, type NextRequest } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { normalizePhoneNumber, registerImessageContact } from "@/lib/channels/imessage-contacts";
import {
  channelMemberLink,
  mintChannelPairingCode,
  unlinkChannelMember,
} from "@/lib/channels/pairing";
import { supabaseAdmin } from "@/lib/supabase/server";
import { agentRefFilter } from "@/lib/agents/agent-ref";
import { canRunAgentBySlug, type TenantRole } from "@/lib/agents/run-access";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
// A shared-pool pairing registers the member's number first, which can wake a
// sleeping agent computer.
export const maxDuration = 60;

const NO_STORE = { "Cache-Control": "no-store" } as const;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Self-service iMessage pairing for the signed-in member (ANY role — pairing
 * your own phone is not an admin action; connecting the channel itself is).
 * Same contract as the LINE pairing route.
 *
 *   POST   → mint a 6-digit code (10-min TTL) to text to the agent's number.
 *            The runtime claims it via /api/runtime/imessage/pairing/claim.
 *            Body `{ phoneNumber, defaultCallingCode? }` (needed on Photon's
 *            shared pool, where nobody can text the agent before their number
 *            is registered): registers the member's number first and returns
 *            `textNumber`, the pool number THEY text.
 *   GET    → the caller's link status for this agent (the UI polls this while
 *            the code countdown runs).
 *   DELETE → unlink the caller's own number from this agent.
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

type Scope = {
  tenantId: string;
  agentSlug: string;
  platform: "imessage";
  userId: string;
  role: TenantRole;
};

async function resolveScope(
  params: Params["params"],
): Promise<{ ok: true; scope: Scope } | { ok: false; response: Response }> {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return {
      ok: false,
      response: NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE }),
    };
  }
  const { agentId } = await params;
  const slug = await resolveAgentSlug(tenant.tenantId, agentId);
  if (!slug) {
    return {
      ok: false,
      response: NextResponse.json({ error: "agent not found" }, { status: 404, headers: NO_STORE }),
    };
  }
  return {
    ok: true,
    scope: { tenantId: tenant.tenantId, agentSlug: slug, platform: "imessage", userId: tenant.userId, role: tenant.role },
  };
}

export async function POST(request: NextRequest, { params }: Params): Promise<Response> {
  const resolved = await resolveScope(params);
  if (!resolved.ok) return resolved.response;
  // Pairing makes this person a sender the agent answers. That is running
  // the agent, so it needs the same access as chatting with it: without the
  // check any member could pair with someone's private agent.
  if (
    !(await canRunAgentBySlug(resolved.scope.tenantId, resolved.scope.agentSlug, resolved.scope.userId, resolved.scope.role))
  ) {
    return NextResponse.json({ error: "you don't have access to run this agent" }, { status: 403, headers: NO_STORE });
  }
  const body = (await request.json().catch(() => null)) as {
    phoneNumber?: unknown;
    defaultCallingCode?: unknown;
  } | null;
  let textNumber: string | null = null;
  if (typeof body?.phoneNumber === "string" && body.phoneNumber.trim()) {
    const phoneNumber = normalizePhoneNumber(body.phoneNumber, {
      defaultCallingCode: typeof body.defaultCallingCode === "string" ? body.defaultCallingCode : null,
    });
    if (!phoneNumber) {
      return NextResponse.json(
        { error: "Enter your phone number with its country code, e.g. +81 90 1234 5678.", code: "invalid_number" },
        { status: 400, headers: NO_STORE },
      );
    }
    const contact = await registerImessageContact(resolved.scope.tenantId, resolved.scope.agentSlug, {
      phoneNumber,
    });
    if (!contact.ok) {
      return NextResponse.json(
        { error: contact.error, code: contact.code },
        { status: contact.status, headers: NO_STORE },
      );
    }
    textNumber = contact.textNumber;
  }
  try {
    const minted = await mintChannelPairingCode(resolved.scope);
    return NextResponse.json({ ...minted, textNumber }, { headers: NO_STORE });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500, headers: NO_STORE });
  }
}

export async function GET(_request: NextRequest, { params }: Params): Promise<Response> {
  const resolved = await resolveScope(params);
  if (!resolved.ok) return resolved.response;
  try {
    const link = await channelMemberLink(resolved.scope);
    return NextResponse.json(
      { linked: link.linked, handle: link.externalUserId, linkedAt: link.linkedAt },
      { headers: NO_STORE },
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500, headers: NO_STORE });
  }
}

export async function DELETE(_request: NextRequest, { params }: Params): Promise<Response> {
  const resolved = await resolveScope(params);
  if (!resolved.ok) return resolved.response;
  try {
    await unlinkChannelMember(resolved.scope);
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500, headers: NO_STORE });
  }
}
