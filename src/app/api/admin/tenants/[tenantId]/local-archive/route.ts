import { NextResponse } from "next/server";

import { NO_STORE_HEADERS, jsonError, requireTenantMember } from "@/lib/api/tenant-route-guard";
import { isLocalEdition } from "@/lib/local-edition";
import { localArchiveUsage } from "@/lib/local/archive-trim";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

/**
 * Local edition only: how much disk the archived traces and run logs use
 * against their size limit, for Settings → Data retention. Owners and admins,
 * like the rest of that page. Answers 404 anywhere but a local edition.
 */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ tenantId: string }> },
) {
  if (!isLocalEdition()) return jsonError("not found", 404);
  const { tenantId } = await params;
  const guard = await requireTenantMember(tenantId, "admin");
  if (!guard.ok) return guard.response;
  try {
    return NextResponse.json(await localArchiveUsage(tenantId), { headers: NO_STORE_HEADERS });
  } catch (err) {
    return jsonError(err instanceof Error ? err.message : String(err), 500);
  }
}
