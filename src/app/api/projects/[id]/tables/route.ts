import { NextResponse, type NextRequest } from "next/server";

import { NO_STORE, proxyToRuntime, resolveProjectAccess } from "@/lib/api/projects";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

/** List a Project's database Tables (SQLite-backed structured data). */
export async function GET(_request: NextRequest, { params }: Params) {
  const { id } = await params;
  const resolved = await resolveProjectAccess(id, "read");
  if (!resolved.ok) return resolved.response;
  return proxyToRuntime(resolved.access.tenantId, `/v1/projects/${id}/tables`);
}

/** Create a database Table (contributor+). */
export async function POST(request: NextRequest, { params }: Params) {
  const { id } = await params;
  const resolved = await resolveProjectAccess(id, "write");
  if (!resolved.ok) return resolved.response;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "invalid JSON body" }, { status: 400, headers: NO_STORE });
  }
  // `actor` is the acting user, stamped as the Table's creator — the control
  // plane owns that identity, so a client cannot claim someone else's.
  return proxyToRuntime(resolved.access.tenantId, `/v1/projects/${id}/tables`, {
    method: "POST",
    body: { ...body, actor: resolved.access.actor },
  });
}
