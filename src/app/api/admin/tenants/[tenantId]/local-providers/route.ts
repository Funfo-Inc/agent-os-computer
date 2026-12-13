import { NextResponse } from "next/server";

import { NO_STORE_HEADERS, jsonError, requireTenantMember } from "@/lib/api/tenant-route-guard";
import { isLocalEdition } from "@/lib/local-edition";
import { localProviders } from "@/lib/local/providers";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

/**
 * Local edition only: Codex and Claude Code as they are set up on this
 * machine, for Settings → Providers. Whether each is installed, its version
 * and location, and who is signed in.
 *
 * Owners and admins only, because the answer names the accounts signed in on
 * the machine. Answers 404 anywhere but a local edition.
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
    return NextResponse.json(await localProviders(), { headers: NO_STORE_HEADERS });
  } catch (err) {
    return jsonError(err instanceof Error ? err.message : String(err), 502);
  }
}
