import { NextResponse, type NextRequest } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import {
  parseRuntimeSkillList,
  reconcileWorkspaceSkills,
  stampWorkspaceSkill,
} from "@/lib/api/workspace-skills";
import { RuntimeHttpError, tenantRuntimeApi } from "@/lib/runtime/client";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

export async function GET() {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }

  try {
    const body = await tenantRuntimeApi<{ skills?: unknown }>(
      tenant.tenantId,
      "/admin/skills",
    );
    // Heal the workspace_skills index against the runtime list (truth) and
    // serve the provenance metadata alongside — one round-trip for the
    // library page. Reconciliation never fails the read.
    const meta = await reconcileWorkspaceSkills(
      tenant.tenantId,
      parseRuntimeSkillList(body.skills),
    );
    return NextResponse.json({ ...body, meta }, { headers: NO_STORE });
  } catch (err) {
    if (err instanceof RuntimeHttpError && err.status === 404) {
      return NextResponse.json(
        { skills: [], runtimeOutdated: true },
        { headers: NO_STORE },
      );
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 502, headers: NO_STORE },
    );
  }
}

export async function POST(request: NextRequest) {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }
  if (!["owner", "admin"].includes(tenant.role)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403, headers: NO_STORE });
  }

  const body = await request.json().catch(() => null);
  try {
    const result = await tenantRuntimeApi<{ skill?: unknown }>(
      tenant.tenantId,
      "/admin/skills",
      {
        method: "POST",
        body: JSON.stringify(body),
      },
    );
    const [skill] = parseRuntimeSkillList([result.skill]);
    if (skill) {
      await stampWorkspaceSkill(tenant.tenantId, skill, {
        source: "upload",
        createdByUserId: tenant.userId,
      });
    }
    return NextResponse.json(result, { status: 201, headers: NO_STORE });
  } catch (err) {
    if (err instanceof RuntimeHttpError && err.status === 404) {
      return NextResponse.json(
        {
          error:
            "Shared skill library is not available yet. Redeploy the agent runtime to enable it.",
          runtimeOutdated: true,
        },
        { status: 501, headers: NO_STORE },
      );
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 502, headers: NO_STORE },
    );
  }
}
