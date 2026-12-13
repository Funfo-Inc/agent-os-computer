import { NextResponse } from "next/server";

import { loadCleanupLabels, loadDriveOriginals } from "@/lib/api/runtime-storage-drive";
import {
  STORAGE_INSPECT_SCRIPT,
  buildCleanupItems,
  cleanupPathKind,
  parseStorageInspect,
  type StorageInspectResult,
} from "@/lib/api/runtime-storage-inspect";
import { requireTenantRuntime } from "@/lib/api/tenant-route-guard";
import { runtimeExec } from "@/lib/runtime/client";

export type { CleanupKind, StorageCleanupItem, StorageInspectResult } from "@/lib/api/runtime-storage-inspect";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * Inspect what fills the runtime volume so the cleanup dialog can offer what
 * is safe to remove. Runs read-only `du`/`find` over `MASTRA_ROOT` via
 * `runtimeExec` (same transport as the storage/measure route). This may wake a
 * cold runtime.
 *
 * Only things that can be fetched again are listed (see
 * `runtime-storage-inspect.ts`): copies of chat attachments Drive still holds,
 * and downloads an agent's commands made. Whole chat folders and files an
 * agent made are never offered: they may exist nowhere else. The traces DB is
 * offered separately via the cleanup route's `resetObservability` flag.
 */
export async function POST(
  _request: Request,
  { params }: { params: Promise<{ tenantId: string }> },
) {
  const { tenantId } = await params;
  // Admins only, like the cleanup route this feeds. The scan walks every
  // agent's and every member's folder for up to 150 seconds, which is not
  // something a member (or an embed visitor, who is one) should start.
  const guard = await requireTenantRuntime(tenantId, "admin");
  if (!guard.ok) return guard.response;

  try {
    const { stdout } = await runtimeExec(tenantId, STORAGE_INSPECT_SCRIPT, { timeoutSeconds: 150 });
    const scan = parseStorageInspect(stdout);
    const shapes = scan.records.map((record) => cleanupPathKind(record.path)).filter((s) => s !== null);
    const [originals, labels] = await Promise.all([
      loadDriveOriginals(
        tenantId,
        shapes.flatMap((s) => (s.driveObjectId ? [s.driveObjectId] : [])),
      ),
      loadCleanupLabels({
        tenantId,
        userId: guard.userId,
        role: guard.role,
        agentSlugs: shapes.map((s) => s.chat.agentSlug),
        chatSegments: shapes.map((s) => s.chat.chatSegment),
      }),
    ]);
    const result: StorageInspectResult = {
      ok: true,
      totalBytes: scan.totalBytes,
      events: scan.events,
      observability: scan.observability,
      items: buildCleanupItems(scan.records, { originals, ...labels }),
    };
    return NextResponse.json(result, { headers: NO_STORE });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 502, headers: NO_STORE },
    );
  }
}
