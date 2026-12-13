import { NextResponse, type NextRequest } from "next/server";

import { NO_STORE, proxyToRuntime, resolveProjectAccess } from "@/lib/api/projects";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

/**
 * List a Project's assets (docs/architecture/projects.md §4.3) — the rows the
 * Assets tab renders. Read access is the only gate, same as the byte route:
 * an asset is visible to exactly the people who can already read every Page.
 *
 * Degrade on a stale fleet: a runtime image predating the list route answers
 * 404. That is not an error the reader can act on — it means the workspace
 * update hasn't rolled out yet — so it maps to an empty list and the tab shows
 * its empty state until the image converges.
 */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const resolved = await resolveProjectAccess(id, "read");
  if (!resolved.ok) return resolved.response;

  const response = await proxyToRuntime(resolved.access.tenantId, `/v1/projects/${id}/assets`);
  if (response.status === 404) {
    return NextResponse.json(
      { project_id: id, assets: [], truncated: false },
      { headers: NO_STORE },
    );
  }
  return response;
}
