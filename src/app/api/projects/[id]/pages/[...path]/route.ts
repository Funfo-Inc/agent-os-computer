import { NextResponse, type NextRequest } from "next/server";

import { encodeRuntimePath, NO_STORE, proxyToRuntime, resolveProjectAccess } from "@/lib/api/projects";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

type Params = { params: Promise<{ id: string; path: string[] }> };

export async function GET(_request: NextRequest, { params }: Params) {
  const { id, path } = await params;
  const resolved = await resolveProjectAccess(id, "read");
  if (!resolved.ok) return resolved.response;
  return proxyToRuntime(
    resolved.access.tenantId,
    `/v1/projects/${id}/pages/${encodeRuntimePath(path)}`,
  );
}

export async function PUT(request: NextRequest, { params }: Params) {
  const { id, path } = await params;
  const resolved = await resolveProjectAccess(id, "write");
  if (!resolved.ok) return resolved.response;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "invalid JSON body" }, { status: 400, headers: NO_STORE });
  }

  // The runtime stamps the activity feed with `actor`; the control plane owns the
  // acting user's identity, so the client cannot spoof it.
  return proxyToRuntime(resolved.access.tenantId, `/v1/projects/${id}/pages/${encodeRuntimePath(path)}`, {
    method: "PUT",
    body: {
      frontmatter: body.frontmatter,
      body: body.body,
      expected_hash: body.expected_hash,
      actor: resolved.access.actor,
    },
  });
}

export async function DELETE(_request: NextRequest, { params }: Params) {
  const { id, path } = await params;
  const resolved = await resolveProjectAccess(id, "write");
  if (!resolved.ok) return resolved.response;
  return proxyToRuntime(resolved.access.tenantId, `/v1/projects/${id}/pages/${encodeRuntimePath(path)}`, {
    method: "DELETE",
    body: { actor: resolved.access.actor },
  });
}
