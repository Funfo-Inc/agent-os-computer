import { NextResponse, type NextRequest } from "next/server";

import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";
import { listSpecialistRecipes } from "@/lib/specialists/recipes";

/**
 * POST /api/runtime/specialists/recipes
 *
 * Runtime-only: every pre-built specialist's configuration as data — tools,
 * skills, connection lanes, MCP servers, the integration it needs installed
 * (src/lib/specialists/recipes.ts). `self_capabilities` shows them to an agent
 * configuring itself and `self_update` can apply one; the Agent Manager reads
 * them through `tool_catalog_list`. The catalog ships with the control plane,
 * so the runtime asks here rather than carrying its own copy.
 *
 * Body: { tenantId: string }
 * 200:  { recipes: SpecialistRecipe[] }
 */

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: NextRequest): Promise<Response> {
  const body = (await request.json().catch(() => null)) as { tenantId?: unknown } | null;
  const tenantId = typeof body?.tenantId === "string" ? body.tenantId : "";
  if (!UUID_RE.test(tenantId)) {
    return NextResponse.json({ error: "tenantId required" }, { status: 400, headers: NO_STORE });
  }
  if (!(await isRuntimeRequestAuthorized(request, tenantId))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }
  return NextResponse.json({ recipes: listSpecialistRecipes() }, { headers: NO_STORE });
}
