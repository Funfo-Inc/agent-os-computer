import { NextResponse } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { removeWorkspaceSkill } from "@/lib/api/workspace-skills";
import { RuntimeHttpError, tenantRuntimeApi } from "@/lib/runtime/client";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

// Mirrors `SKILL_ID_PATTERN` in apps/mastra-runtime/src/skill-editor.ts.
// Must accept the same ids the runtime accepts — including underscores,
// e.g. `tfs_invoice_zengin_workflow`. The previous regex only allowed
// hyphens, which 400'd every legacy on-disk skill that used snake_case.
const SKILL_ID_PATTERN = /^[a-z][a-z0-9_-]{0,63}$/;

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
    const body = await tenantRuntimeApi<{ skill?: unknown }>(
      tenant.tenantId,
      `/admin/skills/${encodeURIComponent(skillId)}`,
    );
    return NextResponse.json(body, { headers: NO_STORE });
  } catch (err) {
    if (err instanceof RuntimeHttpError && err.status === 404) {
      return NextResponse.json(
        { error: "skill not found" },
        { status: 404, headers: NO_STORE },
      );
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 502, headers: NO_STORE },
    );
  }
}

export async function DELETE(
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

  try {
    const body = await tenantRuntimeApi<{ ok?: boolean }>(
      tenant.tenantId,
      `/admin/skills/${encodeURIComponent(skillId)}`,
      { method: "DELETE" },
    );
    await removeWorkspaceSkill(tenant.tenantId, skillId);
    return NextResponse.json(body, { headers: NO_STORE });
  } catch (err) {
    if (err instanceof RuntimeHttpError && err.status === 404) {
      return NextResponse.json(
        { error: "skill not found" },
        { status: 404, headers: NO_STORE },
      );
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 502, headers: NO_STORE },
    );
  }
}
