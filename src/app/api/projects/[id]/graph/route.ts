import { type NextRequest } from "next/server";

import { proxyToRuntime, resolveProjectAccess } from "@/lib/api/projects";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

/** The project's knowledge graph (nodes + edges) for the graph view.
 * `?rows=1` includes table-Row nodes and their row→table edges. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const resolved = await resolveProjectAccess(id, "read");
  if (!resolved.ok) return resolved.response;

  const rows = request.nextUrl.searchParams.get("rows");
  const suffix = rows === "1" || rows === "true" ? "?rows=1" : "";
  return proxyToRuntime(resolved.access.tenantId, `/v1/projects/${id}/graph${suffix}`);
}
