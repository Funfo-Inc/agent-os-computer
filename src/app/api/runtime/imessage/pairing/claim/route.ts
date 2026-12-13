import { NextResponse, type NextRequest } from "next/server";

import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";
import { claimChannelPairingCode, PAIRING_CODE_RE } from "@/lib/channels/pairing";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 15;

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * POST /api/runtime/imessage/pairing/claim
 *
 * Runtime → control plane. The iMessage channel's pairing gate calls this when
 * an unlinked sender texts a 6-digit code to an agent's line. A valid,
 * unexpired, unclaimed code (minted by a signed-in member for themselves via
 * /api/agents/[agentId]/channels/imessage/pairing) links that member to the
 * sender's handle for this (tenant, agent) connection.
 *
 * Auth: bearer + X-Mastra-Auth = the runtime gateway secret.
 *
 * Body: { tenantId, agentSlug, code, handle }
 *
 * Response: { ok: true, displayName } — the linked MEMBER's label, echoed back
 * so the agent can confirm who the number now speaks for. Invalid/expired/
 * foreign codes → 404 { ok: false, error: "invalid_code" } (deliberately
 * uniform: don't leak whether a code exists for another agent).
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as {
    tenantId?: unknown;
    agentSlug?: unknown;
    code?: unknown;
    handle?: unknown;
  } | null;

  const tenantId = stringValue(body?.tenantId);
  const agentSlug = stringValue(body?.agentSlug);
  const code = stringValue(body?.code);
  const handle = stringValue(body?.handle);

  if (!tenantId || !agentSlug || !handle || !code || !PAIRING_CODE_RE.test(code)) {
    return NextResponse.json(
      { ok: false, error: "tenantId, agentSlug, handle and a 6-digit code are required" },
      { status: 400, headers: NO_STORE },
    );
  }
  if (!(await isRuntimeRequestAuthorized(request, tenantId))) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }

  try {
    const result = await claimChannelPairingCode({
      tenantId,
      agentSlug,
      platform: "imessage",
      code,
      externalUserId: handle,
      // The handle IS the readable identity on iMessage — no separate profile name.
      externalDisplayName: null,
    });
    if (!result.ok) {
      return NextResponse.json(result, { status: 404, headers: NO_STORE });
    }
    return NextResponse.json(result, { headers: NO_STORE });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ ok: false, error: message }, { status: 500, headers: NO_STORE });
  }
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}
