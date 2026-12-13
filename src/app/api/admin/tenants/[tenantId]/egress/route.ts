import { NextResponse } from "next/server";

import {
  NO_STORE_HEADERS,
  jsonError,
  requireTenantRuntime,
} from "@/lib/api/tenant-route-guard";
import { inspectRuntimeNetwork, loadTenantRuntime } from "@/lib/runtime/client";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const maxDuration = 30;

/**
 * GET /api/admin/tenants/[tenantId]/egress
 *
 * Egress is not editable from Agent OS on the managed runtime — the platform has no
 * per-service egress filtering (see docs/runtime-sandbox-security.md). Return
 * inspection metadata only so callers can explain that networking is
 * provider-managed; `rules` is always empty.
 */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ tenantId: string }> },
) {
  const { tenantId } = await params;
  const guard = await requireTenantRuntime(tenantId, "member");
  if (!guard.ok) return guard.response;

  try {
    const record = await loadTenantRuntime(tenantId);
    const network = await inspectRuntimeNetwork(record);
    return NextResponse.json(
      {
        provider: record.provider,
        managed: true,
        rules: [],
        ...network,
      },
      { headers: NO_STORE_HEADERS },
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return jsonError(message, 502);
  }
}

/**
 * PUT /api/admin/tenants/[tenantId]/egress
 * Body: { rules: [{ action: 'allow'|'deny', domain: string }] }
 *
 * Not supported: the managed runtime can't enforce a per-service egress
 * allowlist (network-layer control requires a BYOC deployment). Returns 410.
 */
export async function PUT(
  _req: Request,
  { params }: { params: Promise<{ tenantId: string }> },
) {
  const { tenantId } = await params;
  // Editing egress can break the runtime (e.g. block api.anthropic.com),
  // so require admin.
  const guard = await requireTenantRuntime(tenantId, "admin");
  if (!guard.ok) return guard.response;

  return NextResponse.json(
    {
      error:
        "Egress filtering isn't configurable on the managed runtime; a genuinely-enforced allowlist requires a dedicated (BYOC) deployment.",
    },
    { status: 410, headers: NO_STORE_HEADERS },
  );
}
