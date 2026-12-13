import { NextResponse } from "next/server";

import { NO_STORE_HEADERS, jsonError, requireTenantMember } from "@/lib/api/tenant-route-guard";
import {
  ownGoogleAppIsOptional,
  ownGoogleAppRecords,
  setDefaultGoogleApp,
  renameGoogleApp,
} from "@/lib/serverless/google-own-app";
import {
  googleAppConnectionCounts,
  saveAgentComputerGoogleApp,
  stopUsingAgentComputerGoogleApp,
} from "@/lib/serverless/google-own-app-lanes";
import { gwsOauthRedirectUri } from "@/lib/serverless/gws-oauth";
import { supabaseAdmin } from "@/lib/supabase/server";

// Client names and IDs are member-visible. Only an owner or admin may manage keys and defaults.
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 30;

type Params = { params: Promise<{ tenantId: string }> };

async function userEmail(userId: string | null): Promise<string | null> {
  if (!userId) return null;
  try {
    const { data } = await supabaseAdmin().auth.admin.getUserById(userId);
    return data.user?.email ?? null;
  } catch {
    return null;
  }
}

async function status(tenantId: string) {
  const records = await ownGoogleAppRecords(tenantId);
  const optional = ownGoogleAppIsOptional();
  const counts = records.length ? await googleAppConnectionCounts(tenantId) : new Map<string, number>();
  const apps = await Promise.all(
    records.map(async ({ clientId, name, savedAt, savedByUserId }) => {
      const connectedAgents = counts.get(clientId) ?? 0;
      const savedByEmail = await userEmail(savedByUserId);
      return { clientId, name, savedAt, savedByEmail, connectedAgents };
    }),
  );
  return {
    apps,
    // Older Keychain clients read the default at the top level.
    clientId: apps[0]?.clientId ?? null,
    savedAt: apps[0]?.savedAt ?? null,
    savedByEmail: apps[0]?.savedByEmail ?? null,
    connectedAgents: apps[0]?.connectedAgents ?? 0,
    optional,
    callbackUrl: optional ? gwsOauthRedirectUri() : null,
  };
}

export async function GET(_req: Request, { params }: Params): Promise<Response> {
  const { tenantId } = await params;
  const guard = await requireTenantMember(tenantId, "member");
  if (!guard.ok) return guard.response;
  if (guard.isEmbedViewer) return jsonError("forbidden", 403);
  return NextResponse.json({ status: await status(tenantId) }, { headers: NO_STORE_HEADERS });
}

export async function PUT(req: Request, { params }: Params): Promise<Response> {
  const { tenantId } = await params;
  const guard = await requireTenantMember(tenantId, "admin");
  if (!guard.ok) return guard.response;
  if (guard.isEmbedViewer) return jsonError("forbidden", 403);

  let body: {
    clientId?: unknown;
    clientSecret?: unknown;
    name?: unknown;
    mode?: unknown;
    replaceClientId?: unknown;
  };
  try {
    body = (await req.json()) as typeof body;
    if (!body || typeof body !== "object") return jsonError("invalid JSON body", 400);
  } catch {
    return jsonError("invalid JSON body", 400);
  }
  const clientId = typeof body.clientId === "string" ? body.clientId : "";
  const clientSecret = typeof body.clientSecret === "string" ? body.clientSecret : "";
  if (!clientId.trim() && !clientSecret.trim()) {
    return jsonError("clientId and clientSecret are required", 400);
  }

  if (body.mode !== undefined && body.mode !== "add" && body.mode !== "replace")
    return jsonError("Unknown Google Cloud project action", 400);
  const saved = await saveAgentComputerGoogleApp({
    tenantId,
    userId: guard.userId,
    clientId,
    clientSecret,
    name: typeof body.name === "string" ? body.name : undefined,
    mode: body.mode,
    replaceClientId: typeof body.replaceClientId === "string" ? body.replaceClientId : undefined,
  });
  if (!saved.ok) return jsonError(saved.error, saved.status);
  return NextResponse.json(
    { status: await status(tenantId), reconnectRequired: saved.reconnectRequired },
    { headers: NO_STORE_HEADERS },
  );
}

export async function PATCH(req: Request, { params }: Params): Promise<Response> {
  const { tenantId } = await params;
  const guard = await requireTenantMember(tenantId, "admin");
  if (!guard.ok) return guard.response;
  if (guard.isEmbedViewer) return jsonError("forbidden", 403);
  const body = await req.json().catch(() => null);
  if (typeof body?.clientId !== "string") return jsonError("Client ID is required.", 400);
  const result =
    body.action === "default"
      ? await setDefaultGoogleApp(tenantId, body.clientId)
      : body.action === "rename" && typeof body.name === "string" && body.name.trim()
        ? await renameGoogleApp(tenantId, body.clientId, body.name)
        : null;
  if (!result) return jsonError("Choose an app action and a name when renaming.", 400);
  if (!result.ok) return jsonError(result.error, result.status);
  return NextResponse.json({ status: await status(tenantId) }, { headers: NO_STORE_HEADERS });
}

export async function DELETE(req: Request, { params }: Params): Promise<Response> {
  const { tenantId } = await params;
  const guard = await requireTenantMember(tenantId, "admin");
  if (!guard.ok) return guard.response;
  if (guard.isEmbedViewer) return jsonError("forbidden", 403);
  const target = new URL(req.url).searchParams.get("clientId") ?? undefined;
  const removed = await stopUsingAgentComputerGoogleApp(tenantId, target);
  if (!removed.ok) return jsonError(removed.error, removed.status);
  const { reconnectRequired } = removed;
  return NextResponse.json({ status: await status(tenantId), reconnectRequired }, { headers: NO_STORE_HEADERS });
}
