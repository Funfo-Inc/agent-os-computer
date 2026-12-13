import { NextResponse, type NextRequest } from "next/server";

import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";
import { resolveMemberLabels } from "@/lib/drive/member-labels";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 15;

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * POST /api/runtime/line/links
 *
 * Runtime → control plane link lookup: "is this LINE user paired with a
 * workspace member for this agent?" — the read side of the pairing gate on
 * every inbound LINE DM (the runtime caches positives briefly, so this stays
 * a POST-shaped read on the same auth as the claim route rather than a GET
 * with the LINE userId in a query string / access log).
 *
 * Auth: bearer + X-Mastra-Auth = the runtime gateway secret.
 *
 * Body: { tenantId, agentSlug, lineUserId }
 * Response: { linked: boolean, userId: string | null, displayName: string | null }
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as {
    tenantId?: unknown;
    agentSlug?: unknown;
    lineUserId?: unknown;
  } | null;

  const tenantId = stringValue(body?.tenantId);
  const agentSlug = stringValue(body?.agentSlug);
  const lineUserId = stringValue(body?.lineUserId);

  if (!tenantId || !agentSlug || !lineUserId) {
    return NextResponse.json(
      { error: "tenantId, agentSlug and lineUserId are required" },
      { status: 400, headers: NO_STORE },
    );
  }
  if (!(await isRuntimeRequestAuthorized(request, tenantId))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }

  const admin = supabaseAdmin();
  const { data: link, error } = await admin
    .from("line_user_links")
    .select("user_id")
    .eq("tenant_id", tenantId)
    .eq("agent_slug", agentSlug)
    .eq("line_user_id", lineUserId)
    .maybeSingle();
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
  }
  if (!link) {
    return NextResponse.json(
      { linked: false, userId: null, displayName: null },
      { headers: NO_STORE },
    );
  }

  const labels = await resolveMemberLabels(admin, [link.user_id]);
  const label = labels[link.user_id];
  return NextResponse.json(
    { linked: true, userId: link.user_id, displayName: label?.name ?? label?.email ?? null },
    { headers: NO_STORE },
  );
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}
