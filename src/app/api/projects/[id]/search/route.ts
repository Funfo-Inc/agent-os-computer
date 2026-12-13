import { type NextRequest } from "next/server";

import { proxyToRuntime, resolveProjectAccess } from "@/lib/api/projects";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const resolved = await resolveProjectAccess(id, "read");
  if (!resolved.ok) return resolved.response;

  const url = new URL(request.url);
  const qs = new URLSearchParams({ details: "1", limit: "40" });
  qs.set("q", url.searchParams.get("q") ?? url.searchParams.get("query") ?? "");
  const kind = url.searchParams.get("kind");
  if (kind && ["All", "Pages", "Tables", "Apps"].includes(kind)) qs.set("kind", kind);
  const limit = url.searchParams.get("limit");
  if (limit) qs.set("limit", limit);

  return proxyToRuntime(resolved.access.tenantId, `/v1/projects/${id}/search?${qs.toString()}`);
}
