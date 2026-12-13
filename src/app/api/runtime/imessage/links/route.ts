import { NextResponse, type NextRequest } from "next/server";

import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";
import { lookupChannelLink } from "@/lib/channels/pairing";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 15;

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * POST /api/runtime/imessage/links
 *
 * Runtime → control plane link lookup: "is this iMessage sender paired with a
 * workspace member for this agent?" — the read side of the pairing gate on
 * every inbound iMessage DM (the runtime caches positives briefly). POST so
 * the sender's phone number never lands in a query string / access log.
 *
 * Auth: bearer + X-Mastra-Auth = the runtime gateway secret.
 *
 * Body: { tenantId, agentSlug, handle }
 * Response: { linked: boolean, userId: string | null, displayName: string | null }
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as {
    tenantId?: unknown;
    agentSlug?: unknown;
    handle?: unknown;
  } | null;

  const tenantId = stringValue(body?.tenantId);
  const agentSlug = stringValue(body?.agentSlug);
  const handle = stringValue(body?.handle);

  if (!tenantId || !agentSlug || !handle) {
    return NextResponse.json(
      { error: "tenantId, agentSlug and handle are required" },
      { status: 400, headers: NO_STORE },
    );
  }
  if (!(await isRuntimeRequestAuthorized(request, tenantId))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }

  try {
    const link = await lookupChannelLink({
      tenantId,
      agentSlug,
      platform: "imessage",
      externalUserId: handle,
    });
    return NextResponse.json(link, { headers: NO_STORE });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500, headers: NO_STORE });
  }
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}
