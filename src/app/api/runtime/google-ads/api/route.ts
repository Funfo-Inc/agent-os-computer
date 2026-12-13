import { NextResponse, type NextRequest } from "next/server";

import { resolveConnectionAgent } from "@/lib/agents/connection-scope";
import { isCurrentMember } from "@/lib/agents/ownership";
import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";
import { GOOGLE_ADS_API } from "@/lib/connections/google-own-app";
import {
  describeGoogleAdsResource,
  googleAdsErrorHttpStatus,
  listAccessibleGoogleAdsCustomers,
  normalizeGoogleAdsCustomerId,
  searchGoogleAds,
  type GoogleAdsApiResult,
} from "@/lib/serverless/google-ads-api";
import { applyGoogleAdsChanges, previewGoogleAdsChanges } from "@/lib/serverless/google-ads-changes";
import { ownGoogleAppHint } from "@/lib/serverless/google-own-app";

/**
 * POST /api/runtime/google-ads/api — the Google Ads proxy for a tenant's
 * agent computer.
 *
 * Runtime-only (gateway secret). The runtime's `google_ads_*` tools send the
 * operation here instead of calling googleads.googleapis.com themselves, so
 * the per-Cloud-project quota, the API-version pin and the (optional)
 * developer token stay on the control plane — see
 * src/lib/serverless/google-ads-api.ts for why. The access token is minted per
 * call from the AGENT's own connection (`agentSlug`), falling back to the
 * member row like every other lane.
 *
 * Body (one of):
 *   { tenantId, agentSlug?, ownerUserId?, op: "list_accessible_customers" }
 *   { tenantId, agentSlug?, ownerUserId?, op: "search",
 *     customerId, loginCustomerId?, query, pageToken?, maxRows? }
 *   { tenantId, agentSlug?, ownerUserId?, op: "describe_resource", resource }
 *   { tenantId, agentSlug, ownerUserId?, op: "preview_changes",
 *     customerId, loginCustomerId?, changes }
 *   { tenantId, agentSlug, ownerUserId, op: "apply_changes",
 *     customerId, loginCustomerId?, changes, previewToken }
 *
 * Changes (src/lib/serverless/google-ads-changes.ts) use the agent's own
 * connection only, and an apply names the member whose turn asked for it:
 * the agent computer offers the apply only in a turn a person started, and
 * this route refuses one that names nobody (docs/integrations/google-ads.md).
 *
 * 200: { ok: true, ...result }
 * 4xx/5xx: { ok: false, code, error, googleErrors } — 404 no connection,
 *          409 reconnect, 400 Google rejected the request (the GAQL, usually),
 *          403 the account can't see that customer / no change allowed here,
 *          422 a change refused or an apply that doesn't match its preview,
 *          503 the Google project's access level, 502 Google/network failure.
 */

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 60;

const NO_STORE = { "Cache-Control": "no-store" } as const;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG_RE = /^[a-z0-9][a-z0-9._-]{0,127}$/i;

/** Rows forwarded from one page by default / at most. A Google page is 10k. */
const DEFAULT_MAX_ROWS = 200;
const HARD_MAX_ROWS = 2_000;

type Body = {
  tenantId?: unknown;
  agentSlug?: unknown;
  ownerUserId?: unknown;
  op?: unknown;
  customerId?: unknown;
  loginCustomerId?: unknown;
  query?: unknown;
  pageToken?: unknown;
  maxRows?: unknown;
  resource?: unknown;
  changes?: unknown;
  previewToken?: unknown;
};

function bad(error: string, status = 400): Response {
  return NextResponse.json(
    { ok: false, code: "bad_request", error, googleErrors: [] },
    { status, headers: NO_STORE },
  );
}

/**
 * A refusal, as the agent computer reads it. A missing or broken connection
 * also says whether the agent computer has its own Google app (`googleApp`):
 * without one, connecting starts with a first-time setup in Google Cloud,
 * which the agent walks the person through (its `google-ads-setup` skill);
 * with one, it's a single sign-in, and `enableApisUrl` opens the page that
 * turns the Google Ads API on in that app's project first (an app made for
 * another Google agent never did). Left out when the lookup fails.
 */
async function failure(
  tenantId: string,
  result: Extract<GoogleAdsApiResult<unknown>, { ok: false }>,
): Promise<Response> {
  const hint =
    result.code === "not_connected" || result.code === "reconnect"
      ? await ownGoogleAppHint(tenantId, [GOOGLE_ADS_API]).catch(() => undefined)
      : undefined;
  return NextResponse.json(
    {
      ok: false,
      code: result.code,
      error: result.error,
      googleErrors: result.googleErrors,
      ...hint,
    },
    { status: googleAdsErrorHttpStatus(result.code), headers: NO_STORE },
  );
}

export async function POST(request: NextRequest): Promise<Response> {
  const body = (await request.json().catch(() => null)) as Body | null;
  const tenantId = typeof body?.tenantId === "string" ? body.tenantId : "";
  if (!UUID_RE.test(tenantId)) return bad("tenantId required");
  if (!(await isRuntimeRequestAuthorized(request, tenantId))) {
    return NextResponse.json(
      { ok: false, code: "unauthorized", error: "unauthorized", googleErrors: [] },
      { status: 401, headers: NO_STORE },
    );
  }
  const ownerUserId =
    typeof body?.ownerUserId === "string" && UUID_RE.test(body.ownerUserId)
      ? body.ownerUserId
      : null;
  const agentSlug =
    typeof body?.agentSlug === "string" && SLUG_RE.test(body.agentSlug) ? body.agentSlug : null;
  // Unknown/deleted slug ⇒ no agent row ⇒ the mint's member fallback applies.
  const agentId = agentSlug
    ? await resolveConnectionAgent(tenantId, agentSlug)
        .then((agent) => agent?.id ?? null)
        .catch(() => null)
    : null;
  const scope = { agentId, ownerUserId };

  const op = typeof body?.op === "string" ? body.op : "";
  if (op === "list_accessible_customers") {
    const result = await listAccessibleGoogleAdsCustomers(tenantId, scope);
    if (!result.ok) return failure(tenantId, result);
    return NextResponse.json({ ok: true, ...result.data }, { headers: NO_STORE });
  }
  if (op === "describe_resource") {
    const resource = typeof body?.resource === "string" ? body.resource : "";
    if (!resource.trim()) return bad("resource required");
    const result = await describeGoogleAdsResource(tenantId, scope, resource);
    if (!result.ok) return failure(tenantId, result);
    return NextResponse.json({ ok: true, ...result.data }, { headers: NO_STORE });
  }
  if (op === "search") {
    const customerId =
      typeof body?.customerId === "string" ? normalizeGoogleAdsCustomerId(body.customerId) : null;
    if (!customerId) return bad("customerId must be a 10-digit Google Ads customer id");
    let loginCustomerId: string | null = null;
    if (typeof body?.loginCustomerId === "string" && body.loginCustomerId.trim()) {
      loginCustomerId = normalizeGoogleAdsCustomerId(body.loginCustomerId);
      if (!loginCustomerId) {
        return bad("loginCustomerId must be a 10-digit Google Ads customer id");
      }
    }
    const query = typeof body?.query === "string" ? body.query : "";
    if (!query.trim()) return bad("query required");
    const pageToken =
      typeof body?.pageToken === "string" && body.pageToken ? body.pageToken : null;
    const requestedMax =
      typeof body?.maxRows === "number" && Number.isFinite(body.maxRows)
        ? Math.floor(body.maxRows)
        : DEFAULT_MAX_ROWS;
    const maxRows = Math.min(Math.max(requestedMax, 1), HARD_MAX_ROWS);

    const result = await searchGoogleAds(tenantId, scope, {
      customerId,
      loginCustomerId,
      query,
      pageToken,
    });
    if (!result.ok) return failure(tenantId, result);
    const { results, ...rest } = result.data;
    return NextResponse.json(
      {
        ok: true,
        customerId,
        results: results.slice(0, maxRows),
        rowCount: results.length,
        truncated: results.length > maxRows,
        ...rest,
      },
      { headers: NO_STORE },
    );
  }
  if (op === "preview_changes" || op === "apply_changes") {
    const customerId =
      typeof body?.customerId === "string" ? normalizeGoogleAdsCustomerId(body.customerId) : null;
    if (!customerId) return bad("customerId must be a 10-digit Google Ads customer id");
    let loginCustomerId: string | null = null;
    if (typeof body?.loginCustomerId === "string" && body.loginCustomerId.trim()) {
      loginCustomerId = normalizeGoogleAdsCustomerId(body.loginCustomerId);
      if (!loginCustomerId) return bad("loginCustomerId must be a 10-digit Google Ads customer id");
    }
    // The agent's own connection, never a member's: an unknown slug gets none.
    const agentScope = { agentId, ownerUserId: null };
    const input = { customerId, loginCustomerId, changes: body?.changes };
    if (op === "preview_changes") {
      const result = await previewGoogleAdsChanges(tenantId, agentScope, input);
      if (!result.ok) return failure(tenantId, result);
      return NextResponse.json({ ok: true, ...result.data }, { headers: NO_STORE });
    }
    // Someone asked for it: the member whose turn this is.
    if (!ownerUserId || !(await isCurrentMember(tenantId, ownerUserId))) {
      return failure(tenantId, {
        ok: false,
        code: "not_allowed",
        error: "Changes are applied only in a turn a member of this agent computer started.",
        googleErrors: [],
      });
    }
    const result = await applyGoogleAdsChanges(tenantId, agentScope, { ...input, previewToken: body?.previewToken });
    if (!result.ok) return failure(tenantId, result);
    return NextResponse.json({ ok: true, ...result.data }, { headers: NO_STORE });
  }
  return bad(
    "op must be 'list_accessible_customers', 'search', 'describe_resource', 'preview_changes' or 'apply_changes'",
  );
}
