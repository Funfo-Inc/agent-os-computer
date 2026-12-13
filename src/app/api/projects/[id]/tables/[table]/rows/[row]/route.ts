import { NextResponse, type NextRequest } from "next/server";

import { NO_STORE, proxyToRuntime, resolveProjectAccess } from "@/lib/api/projects";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

type Params = { params: Promise<{ id: string; table: string; row: string }> };

/** Cell-level row patch (contributor+). */
export async function PATCH(request: NextRequest, { params }: Params) {
  const { id, table, row } = await params;
  const resolved = await resolveProjectAccess(id, "write");
  if (!resolved.ok) return resolved.response;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "invalid JSON body" }, { status: 400, headers: NO_STORE });
  }
  // `actor` becomes the row's last editor (§4.4), stamped from the session.
  return proxyToRuntime(
    resolved.access.tenantId,
    `/v1/projects/${id}/tables/${encodeURIComponent(table)}/rows/${encodeURIComponent(row)}`,
    { method: "PATCH", body: { ...body, actor: resolved.access.actor } },
  );
}

/** Delete a row (contributor+). */
export async function DELETE(_request: NextRequest, { params }: Params) {
  const { id, table, row } = await params;
  const resolved = await resolveProjectAccess(id, "write");
  if (!resolved.ok) return resolved.response;
  return proxyToRuntime(
    resolved.access.tenantId,
    `/v1/projects/${id}/tables/${encodeURIComponent(table)}/rows/${encodeURIComponent(row)}`,
    { method: "DELETE" },
  );
}
