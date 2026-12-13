import { NextResponse } from "next/server";

import {
  parseRemovalReport,
  removalScriptLines,
  type KeptReason,
  type RemovalEntry,
} from "@/lib/api/runtime-storage-cleanup";
import { loadDriveOriginals } from "@/lib/api/runtime-storage-drive";
import { cleanupPathKind, originalStillInDrive } from "@/lib/api/runtime-storage-inspect";
import { jsonError, requireTenantRuntime } from "@/lib/api/tenant-route-guard";
import { restartTenantRuntime, runtimeExec } from "@/lib/runtime/client";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

type CleanupBody = {
  /** Bulk-safe categories. Only "background-run-events" is supported. */
  categories?: string[];
  /** Volume-relative paths from the inspect list's rows. */
  paths?: string[];
  /** Opt-in: reset the observability traces DB (restarts the runtime first). */
  resetObservability?: boolean;
};

/**
 * Reclaim runtime-volume space. Three independent levers, any combination:
 *  - `categories: ["background-run-events"]` deletes background-run event logs
 *    that haven't been written in the last 60 min (active runs are left alone).
 *  - `paths` removes things that can be fetched again, and nothing else: a
 *    copy of a chat attachment Drive still holds, or a download an agent's
 *    commands made (`node_modules`, npm's cache, a browser). A path of any
 *    other shape refuses the whole request; one that changed since the list
 *    was made (its chat was used in the last hour, its original left Drive, it
 *    became a link) is kept and counted in `kept`. See runtime-storage-inspect.ts.
 *  - `resetObservability` removes the traces DB and restarts the runtime so the
 *    held file handle is released and the space is actually reclaimed.
 *
 * Destructive, so it requires the `admin` role. Re-measures afterward and stamps
 * `tenant_health.storage_usage_bytes` so the UI reflects the reclaimed space.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ tenantId: string }> },
) {
  const { tenantId } = await params;
  const guard = await requireTenantRuntime(tenantId, "admin");
  if (!guard.ok) return guard.response;

  const body = (await request.json().catch(() => ({}))) as CleanupBody;
  const cleanEvents = Array.isArray(body.categories)
    ? body.categories.includes("background-run-events")
    : false;
  const resetObservability = body.resetObservability === true;

  const rawPaths = Array.isArray(body.paths) ? body.paths : [];
  const requested: { path: string; shape: NonNullable<ReturnType<typeof cleanupPathKind>> }[] = [];
  for (const p of rawPaths) {
    if (typeof p !== "string") continue;
    // The inspected path is an exact filename; trailing whitespace is significant.
    const shape = cleanupPathKind(p);
    if (!shape) {
      return jsonError(`refusing to delete ${p}: only copies and downloads that can be fetched again can be removed`, 400);
    }
    if (!requested.some((r) => r.path === p)) requested.push({ path: p, shape });
  }

  if (!cleanEvents && !resetObservability && requested.length === 0) {
    return jsonError("nothing selected to clean up", 400);
  }

  try {
    // A copy goes only while Drive still holds its original as it was; its
    // size there is what the agent computer checks the copy against.
    const originals = await loadDriveOriginals(
      tenantId,
      requested.flatMap((r) => (r.shape.driveObjectId ? [r.shape.driveObjectId] : [])),
    );
    const entries: RemovalEntry[] = [];
    const kept: { path: string; reason: KeptReason }[] = [];
    for (const { path, shape } of requested) {
      let expectedBytes: number | null = null;
      if (shape.kind === "attachment-copies") {
        const original = originals.get(shape.driveObjectId ?? "");
        const size = original?.size_bytes == null ? NaN : Number(original.size_bytes);
        if (
          !Number.isFinite(size) ||
          !originalStillInDrive(original, { name: shape.chat.rest[2], bytes: size })
        ) {
          kept.push({ path, reason: "original" });
          continue;
        }
        expectedBytes = size;
      }
      entries.push({ kind: shape.kind, path, chatFolder: shape.chat.chatFolder, expectedBytes });
    }

    const before = await measureTotal(tenantId);

    const script = buildCleanupScript({ cleanEvents, resetObservability, entries });
    const { stdout } = await runtimeExec(tenantId, script, { timeoutSeconds: 180 });
    const report = parseRemovalReport(stdout);
    kept.push(...report.kept);

    // Deleting the DuckDB only unlinks it while the runtime holds the handle;
    // restarting drops the handle so the inode (and its space) is reclaimed and
    // a fresh, empty traces DB is created on next boot.
    let restarted = false;
    if (resetObservability) {
      await restartTenantRuntime(tenantId);
      restarted = true;
    }

    const after = await measureTotal(tenantId).catch(() => null);
    if (after != null) {
      await supabaseAdmin()
        .from("tenant_health")
        .upsert({
          tenant_id: tenantId,
          storage_usage_bytes: after,
          last_checked_at: new Date().toISOString(),
        });
    }

    const freedBytes = after != null ? Math.max(0, before - after) : null;
    return NextResponse.json(
      {
        ok: true,
        beforeBytes: before,
        afterBytes: after,
        freedBytes,
        restarted,
        removedCount: report.removed.length,
        keptCount: kept.length,
      },
      { headers: NO_STORE },
    );
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 502, headers: NO_STORE },
    );
  }
}

function buildCleanupScript(opts: {
  cleanEvents: boolean;
  resetObservability: boolean;
  entries: RemovalEntry[];
}): string {
  const lines = [
    "set -uo pipefail",
    'ROOT="${MASTRA_ROOT:-/home/mastra}"',
  ];

  if (opts.cleanEvents) {
    lines.push(
      'EV="$ROOT/data/background-run-events"',
      '[ -d "$EV" ] && find "$EV" -type f -name "*.ndjson" -mmin +60 -delete 2>/dev/null || true',
    );
  }

  lines.push(...removalScriptLines(opts.entries));

  if (opts.resetObservability) {
    lines.push(
      'rm -f -- "$ROOT/data/observability.duckdb" "$ROOT/data/observability.duckdb.wal" 2>/dev/null || true',
    );
  }

  return lines.join("\n");
}

async function measureTotal(tenantId: string): Promise<number> {
  const { stdout } = await runtimeExec(
    tenantId,
    [
      "set -uo pipefail",
      'DIR="${MASTRA_ROOT:-/home/mastra}"',
      'if [ ! -d "$DIR" ]; then echo 0; exit 0; fi',
      'if du -sb "$DIR" >/dev/null 2>&1; then du -sb "$DIR" | awk "{print \\$1}"; else du -sk "$DIR" | awk "{print \\$1 * 1024}"; fi',
    ].join("\n"),
    { timeoutSeconds: 120 },
  );
  const match = stdout.match(/\d+/);
  return match ? Number.parseInt(match[0], 10) : 0;
}
