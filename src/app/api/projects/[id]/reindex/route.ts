import { type NextRequest } from "next/server";

import { proxyToRuntime, resolveProjectAccess } from "@/lib/api/projects";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

export async function POST(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const resolved = await resolveProjectAccess(id, "manage");
  if (!resolved.ok) return resolved.response;
  return proxyToRuntime(resolved.access.tenantId, `/v1/projects/${id}/reindex`, { method: "POST" });
}
