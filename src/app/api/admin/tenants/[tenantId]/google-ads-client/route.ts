import { NextResponse } from "next/server";

import { NO_STORE_HEADERS, jsonError, requireTenantMember } from "@/lib/api/tenant-route-guard";
import { oauthCallbackUrl } from "@/lib/oauth/callback-url";
import {
  getGoogleAdsClientStatus,
  removeGoogleAdsWorkspaceClient,
  setGoogleAdsWorkspaceClient,
  type GoogleAdsClientStatus,
} from "@/lib/serverless/google-ads-client";
import { supabaseAdmin } from "@/lib/supabase/server";

/**
 * Settings → Keychain → "Google Ads Cloud project": the workspace's own Google
 * Cloud OAuth client for the `google-ads` lane
 * (src/lib/serverless/google-ads-client.ts).
 *
 *   GET    → { status }            the client in use (id only — the secret is
 *                                  never returned), platform fallback
 *                                  availability, who registered it, how many
 *                                  agents are connected, and the callback URL
 *                                  the Cloud project must whitelist.
 *   PUT    → { clientId, clientSecret } — validated, verified live against
 *                                  Google, stored; existing connections issued
 *                                  under another client are flagged for
 *                                  reconnect (`reconnectRequired`).
 *   DELETE → removes the workspace client (connections it issued are flagged).
 *
 * Reads are member-visible (the Keychain page lists the item for everyone);
 * writes are owner/admin. Embed viewers are refused outright — this is
 * host-workspace configuration.
 */

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 30;

type Params = { params: Promise<{ tenantId: string }> };

function callbackUrl(): string {
  return oauthCallbackUrl("/api/google-ads/oauth/callback");
}

async function userEmail(userId: string | null): Promise<string | null> {
  if (!userId) return null;
  try {
    const { data } = await supabaseAdmin().auth.admin.getUserById(userId);
    return data.user?.email ?? null;
  } catch {
    return null;
  }
}

async function view(status: GoogleAdsClientStatus) {
  return {
    ...status,
    registeredByEmail: await userEmail(status.registeredByUserId),
    callbackUrl: callbackUrl(),
  };
}

export async function GET(_req: Request, { params }: Params): Promise<Response> {
  const { tenantId } = await params;
  const guard = await requireTenantMember(tenantId, "member");
  if (!guard.ok) return guard.response;
  if (guard.isEmbedViewer) return jsonError("forbidden", 403);
  const status = await getGoogleAdsClientStatus(tenantId);
  return NextResponse.json({ status: await view(status) }, { headers: NO_STORE_HEADERS });
}

export async function PUT(req: Request, { params }: Params): Promise<Response> {
  const { tenantId } = await params;
  const guard = await requireTenantMember(tenantId, "admin");
  if (!guard.ok) return guard.response;
  if (guard.isEmbedViewer) return jsonError("forbidden", 403);

  let body: { clientId?: unknown; clientSecret?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return jsonError("invalid JSON body", 400);
  }
  const clientId = typeof body.clientId === "string" ? body.clientId : "";
  const clientSecret = typeof body.clientSecret === "string" ? body.clientSecret : "";
  if (!clientId.trim() || !clientSecret.trim()) {
    return jsonError("clientId and clientSecret are required", 400);
  }

  const result = await setGoogleAdsWorkspaceClient({
    tenantId,
    userId: guard.userId,
    clientId,
    clientSecret,
  });
  if (!result.ok) return jsonError(result.error, result.status);
  const status = await getGoogleAdsClientStatus(tenantId);
  return NextResponse.json(
    { status: await view(status), reconnectRequired: result.reconnectRequired },
    { headers: NO_STORE_HEADERS },
  );
}

export async function DELETE(_req: Request, { params }: Params): Promise<Response> {
  const { tenantId } = await params;
  const guard = await requireTenantMember(tenantId, "admin");
  if (!guard.ok) return guard.response;
  if (guard.isEmbedViewer) return jsonError("forbidden", 403);
  await removeGoogleAdsWorkspaceClient(tenantId);
  const status = await getGoogleAdsClientStatus(tenantId);
  return NextResponse.json({ status: await view(status) }, { headers: NO_STORE_HEADERS });
}
