import { NextResponse, type NextRequest } from "next/server";

import { NO_STORE, proxyToRuntime, resolveProjectAccess } from "@/lib/api/projects";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

type Params = { params: Promise<{ id: string; table: string }> };

/** One database Table's definition (title + fields). */
export async function GET(_request: NextRequest, { params }: Params) {
  const { id, table } = await params;
  const resolved = await resolveProjectAccess(id, "read");
  if (!resolved.ok) return resolved.response;
  return proxyToRuntime(
    resolved.access.tenantId,
    `/v1/projects/${id}/tables/${encodeURIComponent(table)}`,
  );
}

/** Update title / fields; `renames` migrate cell keys on every row. */
export async function PATCH(request: NextRequest, { params }: Params) {
  const { id, table } = await params;
  const resolved = await resolveProjectAccess(id, "write");
  if (!resolved.ok) return resolved.response;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "invalid JSON body" }, { status: 400, headers: NO_STORE });
  }
  return proxyToRuntime(
    resolved.access.tenantId,
    `/v1/projects/${id}/tables/${encodeURIComponent(table)}`,
    { method: "PATCH", body },
  );
}

/** Delete a database Table and all its rows (contributor+). */
export async function DELETE(_request: NextRequest, { params }: Params) {
  const { id, table } = await params;
  const resolved = await resolveProjectAccess(id, "write");
  if (!resolved.ok) return resolved.response;
  return proxyToRuntime(
    resolved.access.tenantId,
    `/v1/projects/${id}/tables/${encodeURIComponent(table)}`,
    { method: "DELETE" },
  );
}
