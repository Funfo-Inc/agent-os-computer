import { NextResponse } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { RuntimeHttpError, tenantRuntimeApi } from "@/lib/runtime/client";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

// Mirrors `SKILL_ID_PATTERN` in apps/mastra-runtime/src/skill-editor.ts.
const SKILL_ID_PATTERN = /^[a-z][a-z0-9_-]{0,63}$/;

/**
 * Version history of one tenant-shared skill, proxied from the runtime's
 * `/admin/skills/:skillId/versions` (every `skill_upsert` snapshots into
 * `skill_versions`; entries carry versionId/versionNumber/createdAt/
 * changeMessage/isActive, newest first).
 */
export async function GET(
  _: Request,
  { params }: { params: Promise<{ skillId: string }> },
) {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }

  const { skillId } = await params;
  if (!skillId || !SKILL_ID_PATTERN.test(skillId)) {
    return NextResponse.json(
      { error: "invalid skill id" },
      { status: 400, headers: NO_STORE },
    );
  }

  try {
    const body = await tenantRuntimeApi<{ versions?: unknown[] }>(
      tenant.tenantId,
      `/admin/skills/${encodeURIComponent(skillId)}/versions`,
    );
    return NextResponse.json(body, { headers: NO_STORE });
  } catch (err) {
    if (err instanceof RuntimeHttpError && err.status === 404) {
      // An unknown skill returns `{versions: []}` from the runtime, so a 404
      // here means the ROUTE itself is missing — a pre-versions image.
      return NextResponse.json(
        { versions: [], runtimeOutdated: true },
        { headers: NO_STORE },
      );
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 502, headers: NO_STORE },
    );
  }
}
