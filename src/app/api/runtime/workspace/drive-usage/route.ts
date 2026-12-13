import { NextResponse, type NextRequest } from "next/server";

import { authorizeRuntimeActingUser } from "@/lib/api/runtime-agent-auth";
import { loadCloudStorage } from "@/lib/storage/cloud-usage";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * POST /api/runtime/workspace/drive-usage
 *
 * Runtime-only callback: the Drive slice of the admin-only `volume_report`
 * tool. Drive object metadata lives in the control plane, so the runtime asks
 * here — the same total cloud usage and allowance as the Settings meter,
 * including archived logs, traces and other stored files. Read-only;
 * acting user must be a workspace owner/admin, mirroring that page.
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const authorized = await authorizeRuntimeActingUser(request, body);
  if (!authorized.ok) return authorized.response;
  const { actor } = authorized;
  if (actor.tenantRole !== "owner" && actor.tenantRole !== "admin") {
    return NextResponse.json(
      { error: "volume_report is available to agent computer owners/admins only" },
      { status: 403, headers: NO_STORE },
    );
  }

  const usage = await loadCloudStorage(actor.tenantId);
  if (usage.usedBytes === null) {
    return NextResponse.json({ error: usage.error }, { status: 503, headers: NO_STORE });
  }
  const { usedBytes, capGb, breakdown, measuredAt } = usage;
  return NextResponse.json(
    {
      usedBytes,
      capGb,
      capBytes: capGb != null ? capGb * 1024 ** 3 : null,
      breakdown,
      measuredAt,
      note: "Total cloud storage, including Drive files, log backups, archived traces, and other cloud files.",
    },
    { headers: NO_STORE },
  );
}
