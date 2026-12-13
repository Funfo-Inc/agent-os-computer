import { NextResponse } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { RuntimeHttpError, tenantRuntimeApi } from "@/lib/runtime/client";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

// Mirrors `SKILL_ID_PATTERN` in apps/mastra-runtime/src/skill-editor.ts.
const SKILL_ID_PATTERN = /^[a-z][a-z0-9_-]{0,63}$/;
const VERSION_ID_PATTERN = /^[A-Za-z0-9._:-]{1,191}$/;

/**
 * Point the skill's `activeVersionId` back at an earlier snapshot, proxied
 * from the runtime's `/admin/skills/:skillId/restore`. The runtime also
 * re-materializes the skill for every agent that has it attached. Gated to
 * owner/admin like skill create/delete.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ skillId: string }> },
) {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }
  if (!["owner", "admin"].includes(tenant.role)) {
    return NextResponse.json(
      { error: "forbidden" },
      { status: 403, headers: NO_STORE },
    );
  }

  const { skillId } = await params;
  if (!skillId || !SKILL_ID_PATTERN.test(skillId)) {
    return NextResponse.json(
      { error: "invalid skill id" },
      { status: 400, headers: NO_STORE },
    );
  }
  const body = (await request.json().catch(() => ({}))) as { versionId?: unknown };
  const versionId = typeof body.versionId === "string" ? body.versionId : "";
  if (!versionId || !VERSION_ID_PATTERN.test(versionId)) {
    return NextResponse.json(
      { error: "versionId is required" },
      { status: 400, headers: NO_STORE },
    );
  }

  try {
    const result = await tenantRuntimeApi<{
      ok?: boolean;
      skill?: unknown;
      propagatedToAgents?: string[];
    }>(tenant.tenantId, `/admin/skills/${encodeURIComponent(skillId)}/restore`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ versionId }),
    });
    return NextResponse.json(result, { headers: NO_STORE });
  } catch (err) {
    if (err instanceof RuntimeHttpError && err.status === 404) {
      return NextResponse.json(
        { error: "version restore is not available on this runtime yet" },
        { status: 404, headers: NO_STORE },
      );
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 502, headers: NO_STORE },
    );
  }
}
