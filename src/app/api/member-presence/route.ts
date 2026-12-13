import { NextResponse, type NextRequest } from "next/server";

import { memberPresenceEnabledFor, memberPresenceGloballyEnabled } from "@/lib/presence/config";
import { presenceCaller } from "@/lib/presence/guard";
import {
  PRESENCE_RATE_LIMITS,
  createRateLimiter,
  isSameOriginRequest,
} from "@/lib/presence/request-guards";
import { memberPresenceSnapshot, touchMemberPresence } from "@/lib/presence/store";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

/**
 * Member online presence for the HQ org chart
 * (docs/plans/member-online-presence.md). Always addressed as
 * `/api/w/<slug>/member-presence` — the proxy rewrite supplies the scope header
 * the guard requires.
 *
 *   POST — heartbeat. No body: identity, tenant and time all come from the
 *          server (session, URL scope, database clock). 204 when recorded.
 *   GET  — `{ enabled: true, members: [{ userId, online }] }` for every current
 *          eligible member, or `{ enabled: false }` when the feature is off.
 *
 * Presence never touches the execution plane: a sleeping, failed, or absent
 * agent computer is neither woken nor consulted.
 */

// Browser-only v1, per-user data: forbid every shared cache.
const NO_STORE = { "Cache-Control": "private, no-store" } as const;

const postLimiter = createRateLimiter(PRESENCE_RATE_LIMITS.POST);
const getLimiter = createRateLimiter(PRESENCE_RATE_LIMITS.GET);

function error(status: number, message: string, extra?: Record<string, string>): Response {
  return NextResponse.json({ error: message }, { status, headers: { ...NO_STORE, ...extra } });
}

function disabled(): Response {
  return NextResponse.json({ enabled: false }, { headers: NO_STORE });
}

function rateLimited(result: { limited: true; retryAfterSeconds: number }): Response {
  return error(429, "too many presence requests", {
    "Retry-After": String(result.retryAfterSeconds),
  });
}

export async function POST(request: NextRequest): Promise<Response> {
  // Flag off: answer before auth or any query against the new table.
  if (!memberPresenceGloballyEnabled()) return disabled();
  if (!isSameOriginRequest(request.headers)) return error(403, "cross-origin request refused");

  const guard = await presenceCaller();
  if (!guard.ok) return error(guard.status, guard.error);
  const { caller } = guard;
  if (!memberPresenceEnabledFor(caller)) return disabled();

  const limit = postLimiter(`${caller.tenantId}:${caller.userId}`, Date.now());
  if (limit.limited) return rateLimited(limit);

  try {
    const written = await touchMemberPresence(caller.tenantId, caller.userId);
    // Membership ended between the guard and the write: same answer the
    // guard gives a non-member.
    if (!written) return error(404, "agent computer not found or you are not a member");
  } catch (err) {
    console.error("[member-presence] heartbeat write failed", err);
    return error(500, "presence is temporarily unavailable");
  }
  return new Response(null, { status: 204, headers: NO_STORE });
}

export async function GET(): Promise<Response> {
  if (!memberPresenceGloballyEnabled()) return disabled();

  const guard = await presenceCaller();
  if (!guard.ok) return error(guard.status, guard.error);
  const { caller } = guard;
  if (!memberPresenceEnabledFor(caller)) return disabled();

  const limit = getLimiter(`${caller.tenantId}:${caller.userId}`, Date.now());
  if (limit.limited) return rateLimited(limit);

  try {
    const members = await memberPresenceSnapshot(caller.tenantId);
    return NextResponse.json({ enabled: true, members }, { headers: NO_STORE });
  } catch (err) {
    console.error("[member-presence] snapshot read failed", err);
    return error(500, "presence is temporarily unavailable");
  }
}
