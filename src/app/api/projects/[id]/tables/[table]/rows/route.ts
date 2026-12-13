import { NextResponse, type NextRequest } from "next/server";

import { NO_STORE, proxyToRuntime, resolveProjectAccess } from "@/lib/api/projects";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

type Params = { params: Promise<{ id: string; table: string }> };

/** A database Table's rows, paginated. */
export async function GET(request: NextRequest, { params }: Params) {
  const { id, table } = await params;
  const resolved = await resolveProjectAccess(id, "read");
  if (!resolved.ok) return resolved.response;

  const url = new URL(request.url);
  const qs = new URLSearchParams();
  const limit = url.searchParams.get("limit");
  const offset = url.searchParams.get("offset");
  const anchor = url.searchParams.get("anchor");
  if (anchor) qs.set("anchor", anchor);
  if (limit) qs.set("limit", limit);
  if (offset) qs.set("offset", offset);
  const suffix = qs.toString() ? `?${qs.toString()}` : "";

  return proxyToRuntime(
    resolved.access.tenantId,
    `/v1/projects/${id}/tables/${encodeURIComponent(table)}/rows${suffix}`,
  );
}

/** Add a row (contributor+). */
export async function POST(request: NextRequest, { params }: Params) {
  const { id, table } = await params;
  const resolved = await resolveProjectAccess(id, "write");
  if (!resolved.ok) return resolved.response;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "invalid JSON body" }, { status: 400, headers: NO_STORE });
  }
  // `actor` is the acting user, stamped on the row as its author (§4.4) — the
  // control plane owns that identity, so a client cannot claim someone else's.
  return proxyToRuntime(
    resolved.access.tenantId,
    `/v1/projects/${id}/tables/${encodeURIComponent(table)}/rows`,
    { method: "POST", body: { ...body, actor: resolved.access.actor } },
  );
}
