import { NextResponse } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { RuntimeHttpError, tenantRuntimeApi } from "@/lib/runtime/client";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

// Mirrors `SKILL_ID_PATTERN` in apps/mastra-runtime/src/skill-editor.ts.
const SKILL_ID_PATTERN = /^[a-z][a-z0-9_-]{0,63}$/;
// Storage version ids (uuid-ish) — loose shape guard, the runtime validates.
const VERSION_ID_PATTERN = /^[A-Za-z0-9._:-]{1,191}$/;

/**
 * One skill-version snapshot (full SKILL.md instructions included), proxied
 * from the runtime's `/admin/skills/:skillId/versions/:versionId`.
 */
export async function GET(
  _: Request,
  { params }: { params: Promise<{ skillId: string; versionId: string }> },
) {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }

  const { skillId, versionId } = await params;
  if (!skillId || !SKILL_ID_PATTERN.test(skillId)) {
    return NextResponse.json(
      { error: "invalid skill id" },
      { status: 400, headers: NO_STORE },
    );
  }
  if (!versionId || !VERSION_ID_PATTERN.test(versionId)) {
    return NextResponse.json(
      { error: "invalid version id" },
      { status: 400, headers: NO_STORE },
    );
  }

  try {
    const body = await tenantRuntimeApi<{ version?: unknown }>(
      tenant.tenantId,
      `/admin/skills/${encodeURIComponent(skillId)}/versions/${encodeURIComponent(versionId)}`,
    );
    return NextResponse.json(body, { headers: NO_STORE });
  } catch (err) {
    if (err instanceof RuntimeHttpError && err.status === 404) {
      return NextResponse.json(
        { error: "version not found" },
        { status: 404, headers: NO_STORE },
      );
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 502, headers: NO_STORE },
    );
  }
}
