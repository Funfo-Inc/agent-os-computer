import { NextResponse } from "next/server";

import { requireTenantRuntime } from "@/lib/api/tenant-route-guard";
import { loadTenantRuntime, probeRuntimeStatus, runtimeExec } from "@/lib/runtime/client";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * Measure the runtime volume's used bytes and cache it in `tenant_health`.
 *
 * The `du` runs via `runtimeExec`, which WAKES a scaled-to-zero runtime — so a
 * plain measure is an explicit user action (the "Measure" button). Pass
 * `{ onlyIfAwake: true }` to make it safe to call on page load: it first does a
 * passive status probe (never wakes the runtime) and, if the service is scaled
 * to zero (`instances === 0`, or unknown), returns the LAST cached value instead
 * of running the du. So the settings page can show the used volume automatically
 * when the runtime is already serving, without cold-starting every idle tenant.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ tenantId: string }> },
) {
  const { tenantId } = await params;
  const guard = await requireTenantRuntime(tenantId);
  if (!guard.ok) return guard.response;

  const body = (await request.json().catch(() => ({}))) as { onlyIfAwake?: boolean };
  // Anyone may refresh the figure while the agent computer is already awake
  // (Settings does it quietly on load). Waking it to measure costs running
  // time and provider calls, so that is for owners and admins, like the other
  // power controls. Before, any member, embed visitors included, could wake it.
  if (body.onlyIfAwake !== true && guard.role !== "owner" && guard.role !== "admin") {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  if (body.onlyIfAwake === true && !(await isRuntimeServing(tenantId))) {
    const { data } = await supabaseAdmin()
      .from("tenant_health")
      .select("storage_usage_bytes, last_checked_at")
      .eq("tenant_id", tenantId)
      .maybeSingle<{ storage_usage_bytes: number | null; last_checked_at: string | null }>();
    return NextResponse.json(
      {
        ok: true,
        measured: false,
        asleep: true,
        storageUsageBytes: data?.storage_usage_bytes ?? null,
        lastCheckedAt: data?.last_checked_at ?? null,
      },
      { headers: NO_STORE },
    );
  }

  try {
    const { stdout } = await runtimeExec(
      tenantId,
      [
        "set -euo pipefail",
        'DIR="${MASTRA_ROOT:-/home/mastra}"',
        "if [ ! -d \"$DIR\" ]; then echo 0; exit 0; fi",
        "if du -sb \"$DIR\" >/dev/null 2>&1; then",
        "  du -sb \"$DIR\" | awk '{print $1}'",
        "else",
        "  du -sk \"$DIR\" | awk '{print $1 * 1024}'",
        "fi",
      ].join("\n"),
    );
    const bytes = parseStorageBytes(stdout);
    const { error } = await supabaseAdmin()
      .from("tenant_health")
      .upsert({
        tenant_id: tenantId,
        storage_usage_bytes: bytes,
        last_checked_at: new Date().toISOString(),
      });
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
    }

    return NextResponse.json({ ok: true, measured: true, storageUsageBytes: bytes }, { headers: NO_STORE });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 502, headers: NO_STORE },
    );
  }
}

/**
 * Passive check: is the runtime currently serving (≥1 instance)? Reads provider
 * status only — never scales/wakes. Unknown instance count is treated as NOT
 * serving so `onlyIfAwake` never risks a cold start.
 */
async function isRuntimeServing(tenantId: string): Promise<boolean> {
  try {
    const record = await loadTenantRuntime(tenantId);
    const probe = await probeRuntimeStatus(record);
    return typeof probe.instances === "number" && probe.instances > 0;
  } catch {
    return false;
  }
}

function parseStorageBytes(stdout: string): number {
  const match = stdout.match(/\d+/);
  if (!match) throw new Error(`storage measurement did not return bytes: ${stdout.slice(0, 120)}`);
  const bytes = Number.parseInt(match[0], 10);
  if (!Number.isFinite(bytes) || bytes < 0) {
    throw new Error(`invalid storage byte count: ${match[0]}`);
  }
  return bytes;
}
