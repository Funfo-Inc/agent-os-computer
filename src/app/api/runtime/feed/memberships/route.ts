import { NextResponse, type NextRequest } from "next/server";

import { NO_STORE } from "@/lib/api/feed";
import { groupMembershipPayload, groupMembershipSnapshot } from "@/lib/api/group-membership";
import { runtimeFeedError } from "@/lib/api/runtime-feed";
import { stringValue } from "@/lib/api/runtime-agent-auth";
import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

/**
 * POST /api/runtime/feed/memberships
 *
 * Runtime-only: the whole tenant's agent group membership, pulled once per
 * runtime boot so the runtime's copy (which decides whether an agent gets the
 * group tools) is repaired even when a push never landed — a sleeping agent
 * computer that failed to wake, or a change made while the tenant still ran
 * an image without the sync endpoint. Same payload as the push
 * (`lib/api/group-membership.ts`); the runtime replaces its copy wholesale.
 *
 * Body: { tenantId }
 */
export async function POST(request: NextRequest) {
  const payload = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const tenantId = stringValue(payload?.tenantId);
  if (!tenantId) return runtimeFeedError("tenantId is required", 400);
  if (!(await isRuntimeRequestAuthorized(request, tenantId))) {
    return runtimeFeedError("unauthorized", 401);
  }
  try {
    const snapshot = await groupMembershipSnapshot(tenantId);
    return NextResponse.json(groupMembershipPayload(snapshot), { headers: NO_STORE });
  } catch (error) {
    return runtimeFeedError(error instanceof Error ? error.message : "failed to load memberships", 500);
  }
}
