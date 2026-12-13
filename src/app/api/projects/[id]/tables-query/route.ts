import { NextResponse, type NextRequest } from "next/server";

import { NO_STORE, proxyToRuntime, resolveProjectAccess } from "@/lib/api/projects";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

/** Read-only SQL over a Project's Tables DB (`tables` / `rows`, cells JSON) —
 * the SQL-editor surface. Read access suffices: the runtime rejects anything
 * but SELECT/WITH (`assertReadOnlySql`) and caps result rows. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const resolved = await resolveProjectAccess(id, "read");
  if (!resolved.ok) return resolved.response;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "invalid JSON body" }, { status: 400, headers: NO_STORE });
  }

  return proxyToRuntime(resolved.access.tenantId, `/v1/projects/${id}/tables-query`, {
    method: "POST",
    body: { sql: body.sql, limit: body.limit },
  });
}
