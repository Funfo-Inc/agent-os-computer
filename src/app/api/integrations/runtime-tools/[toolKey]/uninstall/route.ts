import { NextResponse } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import {
  getRuntimeTool,
  runtimeToolSupportsUninstall,
  uninstallRuntimeTool,
  type RuntimeToolKey,
} from "@/lib/api/runtime-tools";
import { getActiveRuntimeToolInstall } from "@/lib/api/runtime-tool-installs";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
// Uninstall is fast relative to install (no downloads): `apt-get remove`,
// `rm` of a binary, an editor PATCH to archive the agent. Keep a generous
// envelope for a cold agent computer warmup plus the exec round-trips.
export const maxDuration = 120;

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * POST /api/integrations/runtime-tools/[toolKey]/uninstall
 *
 * Reverses a runtime tool install for the current workspace's agent computer:
 * removes the installed package/binary + skills, runs any runtime-side
 * cleanup (e.g. archiving the auto-created Lark agent), and drops the
 * persistent egress hosts the install added.
 *
 * Unlike the install route this is a plain JSON request/response — uninstall
 * is quick enough that the SSE stage stream + durable install row machinery
 * isn't worth the complexity. Returns `{ ok, alreadyUninstalled }`.
 */
export async function POST(
  _request: Request,
  { params }: { params: Promise<{ toolKey: string }> },
) {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }
  // Same gate as the install route: tearing down a shared tool (and, for
  // Lark, archiving its managed agent) is a workspace-wide change.
  if (tenant.role !== "owner" && tenant.role !== "admin") {
    return NextResponse.json(
      { error: "only an agent computer owner or admin can uninstall CLI tools" },
      { status: 403, headers: NO_STORE },
    );
  }

  const { toolKey } = await params;
  const tool = getRuntimeTool(toolKey);
  if (!tool) {
    return NextResponse.json(
      { error: `unknown runtime tool: ${toolKey}` },
      { status: 404, headers: NO_STORE },
    );
  }
  if (!runtimeToolSupportsUninstall(tool)) {
    return NextResponse.json(
      { error: `runtime tool "${toolKey}" cannot be uninstalled` },
      { status: 409, headers: NO_STORE },
    );
  }

  // Don't race a concurrent install of the same tool — that would have the
  // install and uninstall fighting over the same binary + network policy.
  try {
    const active = await getActiveRuntimeToolInstall(
      tenant.tenantId,
      toolKey as RuntimeToolKey,
    );
    if (active) {
      return NextResponse.json(
        {
          error: "an install is currently in progress for this tool",
          installing: {
            id: active.id,
            stage: active.stage,
            startedAt: active.startedAt,
            startedBy: active.startedBy,
          },
        },
        { status: 409, headers: NO_STORE },
      );
    }
  } catch (err) {
    // Best-effort guard — if the lookup itself fails we'd rather attempt the
    // uninstall than block the user on a flaky Supabase read.
    console.warn(
      `[runtime-tools/uninstall] ${tenant.tenantId} ${toolKey} active-install check failed`,
      err,
    );
  }

  try {
    const result = await uninstallRuntimeTool(
      tenant.tenantId,
      toolKey as RuntimeToolKey,
      { tenantId: tenant.tenantId },
    );
    return NextResponse.json(
      { ok: true, alreadyUninstalled: result.alreadyUninstalled, key: toolKey },
      { headers: NO_STORE },
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(
      `[runtime-tools/uninstall] ${tenant.tenantId} ${toolKey} failed`,
      err,
    );
    return NextResponse.json(
      { ok: false, error: message, key: toolKey },
      { status: 500, headers: NO_STORE },
    );
  }
}
