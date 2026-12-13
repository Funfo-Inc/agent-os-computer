import { NextResponse } from "next/server";

import { NO_STORE_HEADERS, jsonError, requireTenantRuntime } from "@/lib/api/tenant-route-guard";
import {
  SharedKeyAccessError,
  changeSharedKeyAccess,
  loadSharedKeyAccess,
} from "@/lib/connections/shared-key-access";
import { RuntimeHttpError } from "@/lib/runtime/client";

/**
 * Keychain → Shared: who may use each shared key.
 *
 *   GET -> every key's rule and its list of agents. Owners and admins see all
 *          agents; a member sees only their own.
 *   PUT -> {action: "set-who", key, who, keep?} (owner/admin), or
 *          {action: "set-agent", key, agent, state}: approved / none
 *          (owner/admin), asked / cancel (the agent's owner).
 *
 * Roles are checked in `changeSharedKeyAccess`. Embed viewers hold a real member
 * row but are external visitors, so they get nothing here.
 */

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 60;

type Params = { params: Promise<{ tenantId: string }> };

function errorResponse(err: unknown): Response {
  if (err instanceof SharedKeyAccessError) return jsonError(err.message, err.status);
  if (err instanceof RuntimeHttpError && err.status === 503) {
    return jsonError("The agent computer is asleep — wake it to view or change this.", 503);
  }
  return jsonError(err instanceof Error ? err.message : String(err), 502);
}

export async function GET(_req: Request, { params }: Params) {
  const { tenantId } = await params;
  const guard = await requireTenantRuntime(tenantId, "member");
  if (!guard.ok) return guard.response;
  if (guard.isEmbedViewer) return jsonError("forbidden", 403);
  try {
    const payload = await loadSharedKeyAccess({ tenantId, userId: guard.userId, role: guard.role });
    return NextResponse.json(payload, { headers: NO_STORE_HEADERS });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function PUT(req: Request, { params }: Params) {
  const { tenantId } = await params;
  const guard = await requireTenantRuntime(tenantId, "member");
  if (!guard.ok) return guard.response;
  if (guard.isEmbedViewer) return jsonError("forbidden", 403);
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return jsonError("invalid JSON body", 400);
  try {
    await changeSharedKeyAccess({ tenantId, userId: guard.userId, role: guard.role, body });
    const payload = await loadSharedKeyAccess({ tenantId, userId: guard.userId, role: guard.role });
    return NextResponse.json(payload, { headers: NO_STORE_HEADERS });
  } catch (err) {
    return errorResponse(err);
  }
}
