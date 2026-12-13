import { NextResponse, type NextRequest } from "next/server";

import { resolveConnectionAgent } from "@/lib/agents/connection-scope";
import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";
import {
  FUNFO_POS_MAX_RANGE_DAYS,
  funfoPosRangeDays,
  isFunfoPosDate,
} from "@/lib/funfo-pos/client";
import { funfoPosMatrixForAgent } from "@/lib/funfo-pos/connection";
import { resolveMemberLabels } from "@/lib/drive/member-labels";
import { supabaseAdmin } from "@/lib/supabase/server";

/**
 * POST /api/runtime/funfo-pos/matrix
 *
 * Runtime-only PROXY for the funfo POS payment matrix — the runtime never
 * holds the org credential or its token (they are org-wide: any holder can
 * read every store), so the control plane makes the upstream call and
 * enforces per-user store scoping before data leaves:
 *
 * - workspace members are ALWAYS filtered to the store whose registered
 *   email equals their sign-in email (`storeEmails` from them is rejected);
 * - workspace owners/admins default to the whole org and may pass
 *   `storeEmails` explicitly.
 *
 * The caller identity is the runtime-asserted `userId` (the acting member on
 * chat turns) falling back to `ownerUserId` (scheduled/background runs act as
 * the agent's owner). Same Tier-2 trust model as every other runtime mint:
 * the gateway secret authenticates the tenant, the runtime asserts the user.
 *
 * Body: { tenantId, agentSlug, userId?, ownerUserId?, beginDate, endDate?,
 *         storeEmails? }
 * 200:  { orgId, scope: "own_store"|"org_wide"|"explicit",
 *         matchedStoreEmail: string|null, matrix }
 * 403:  caller may not use storeEmails / is not a workspace member
 * 404:  agent has no POS connection (tool → point at the connect card)
 * 409:  connection needs re-verification (org changed)
 * 422:  the caller's email matches no store in the org (setup problem)
 * 502:  upstream POS error
 * 503:  POS endpoints not configured on this deployment
 */

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 60;

const NO_STORE = { "Cache-Control": "no-store" } as const;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG_RE = /^[a-z0-9][a-z0-9._-]{0,127}$/i;

function bad(status: number, error: string, code?: string): Response {
  return NextResponse.json({ error, ...(code ? { code } : {}) }, { status, headers: NO_STORE });
}

export async function POST(request: NextRequest): Promise<Response> {
  const body = (await request.json().catch(() => null)) as {
    tenantId?: unknown;
    agentSlug?: unknown;
    userId?: unknown;
    ownerUserId?: unknown;
    beginDate?: unknown;
    endDate?: unknown;
    storeEmails?: unknown;
  } | null;
  const tenantId = typeof body?.tenantId === "string" ? body.tenantId : "";
  if (!UUID_RE.test(tenantId)) return bad(400, "tenantId required");
  const agentSlug =
    typeof body?.agentSlug === "string" && SLUG_RE.test(body.agentSlug) ? body.agentSlug : null;
  if (!agentSlug) return bad(400, "agentSlug required");
  if (!(await isRuntimeRequestAuthorized(request, tenantId))) {
    return bad(401, "unauthorized");
  }

  const beginDate = body?.beginDate;
  if (!isFunfoPosDate(beginDate)) return bad(400, "beginDate must be YYYY-MM-DD");
  const endDate = body?.endDate === undefined || body?.endDate === null ? beginDate : body.endDate;
  if (!isFunfoPosDate(endDate)) return bad(400, "endDate must be YYYY-MM-DD");
  const span = funfoPosRangeDays(beginDate, endDate);
  if (span < 1) return bad(400, "beginDate must not be after endDate");
  if (span > FUNFO_POS_MAX_RANGE_DAYS) {
    return bad(400, `date range is limited to ${FUNFO_POS_MAX_RANGE_DAYS} days`);
  }
  const storeEmails = Array.isArray(body?.storeEmails)
    ? body.storeEmails.filter((e): e is string => typeof e === "string" && e.trim().length > 0)
    : null;

  const callerId =
    typeof body?.userId === "string" && UUID_RE.test(body.userId)
      ? body.userId
      : typeof body?.ownerUserId === "string" && UUID_RE.test(body.ownerUserId)
        ? body.ownerUserId
        : null;
  if (!callerId) return bad(400, "caller identity missing (userId/ownerUserId)");

  const agent = await resolveConnectionAgent(tenantId, agentSlug).catch(() => null);
  if (!agent) return bad(404, "agent not found");

  const admin = supabaseAdmin();
  const { data: membership } = await admin
    .from("tenant_members")
    .select("role")
    .eq("tenant_id", tenantId)
    .eq("user_id", callerId)
    .maybeSingle();
  if (!membership) return bad(403, "the calling user is not a member of this agent computer");
  const isAdmin = membership.role === "owner" || membership.role === "admin";

  // Store scoping — the whole point of the proxy. Members never choose their
  // scope; the platform derives it from who they are.
  let scope: "own_store" | "org_wide" | "explicit";
  let effectiveStoreEmails: string[] | undefined;
  let callerEmail: string | null = null;
  if (storeEmails && storeEmails.length > 0) {
    if (!isAdmin) {
      return bad(
        403,
        "store_emails is available to agent computer owners/admins only — member calls are scoped to their own store automatically",
        "store_selection_forbidden",
      );
    }
    scope = "explicit";
    effectiveStoreEmails = storeEmails;
  } else if (isAdmin) {
    scope = "org_wide";
    effectiveStoreEmails = undefined;
  } else {
    const labels = await resolveMemberLabels(admin, [callerId]);
    callerEmail = labels[callerId]?.email ?? null;
    if (!callerEmail) {
      return bad(403, "could not resolve the calling member's email", "no_caller_email");
    }
    scope = "own_store";
    effectiveStoreEmails = [callerEmail];
  }

  const outcome = await funfoPosMatrixForAgent(tenantId, agent.id, {
    beginDate,
    endDate,
    storeEmails: effectiveStoreEmails,
  });
  if (!outcome.ok) {
    switch (outcome.code) {
      case "not_connected":
        return bad(404, outcome.error, "not_connected");
      case "org_mismatch":
        return bad(409, outcome.error, "org_mismatch");
      case "not_configured":
        return bad(503, outcome.error, "not_configured");
      default:
        return bad(502, outcome.error, "upstream");
    }
  }

  // Every member store appears as a row (zero-sales stores included), so an
  // empty own-store result means the member's email is not a registered
  // store — a setup problem, not an empty business day.
  if (scope === "own_store" && outcome.matrix.rows.length === 0) {
    return bad(
      422,
      `no store in this organization is registered under ${callerEmail} — the member's sign-in email must match the store's registered email in the POS system`,
      "no_matching_store",
    );
  }

  return NextResponse.json(
    {
      orgId: outcome.orgId,
      scope,
      matchedStoreEmail: scope === "own_store" ? callerEmail : null,
      matrix: outcome.matrix,
    },
    { headers: NO_STORE },
  );
}
