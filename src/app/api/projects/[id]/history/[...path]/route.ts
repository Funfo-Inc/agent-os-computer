import { NextResponse, type NextRequest } from "next/server";

import { encodeRuntimePath, NO_STORE, proxyToRuntime, resolveProjectAccess } from "@/lib/api/projects";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

type Params = { params: Promise<{ id: string; path: string[] }> };

const REV_RE = /^[0-9a-f]{7,40}$/;

/**
 * A Page's version history (docs/project-page-history.md). One route, three
 * reads, all gated on read access — history shows nothing a reader can't
 * already see on the page, plus who wrote it:
 *
 *   GET …/history/<path>             the versions, newest first (?limit=&skip=)
 *   GET …/history/<path>?rev=<sha>   one version and the one before it
 *   GET …/history/<path>?blame=1     who last changed each line
 *
 * Degrade on a stale fleet: an agent computer older than the history routes
 * answers 404 to the list (which never 404s otherwise). That maps to an empty
 * list flagged `unsupported`, so the panel can say an update is pending
 * instead of showing an error.
 */
export async function GET(request: NextRequest, { params }: Params) {
  const { id, path } = await params;
  const resolved = await resolveProjectAccess(id, "read");
  if (!resolved.ok) return resolved.response;
  const tenantId = resolved.access.tenantId;
  const pagePath = encodeRuntimePath(path);
  const search = request.nextUrl.searchParams;

  const rev = search.get("rev");
  if (rev !== null) {
    if (!REV_RE.test(rev)) {
      return NextResponse.json({ error: "invalid rev" }, { status: 400, headers: NO_STORE });
    }
    return proxyToRuntime(tenantId, `/v1/projects/${id}/page-version/${rev}/${pagePath}`);
  }

  if (search.get("blame") === "1") {
    const response = await proxyToRuntime(tenantId, `/v1/projects/${id}/page-blame/${pagePath}`);
    if (response.status === 404) {
      return NextResponse.json(
        { path: path.join("/"), lines: [], versions: {}, unsupported: true },
        { headers: NO_STORE },
      );
    }
    return response;
  }

  const query = new URLSearchParams();
  for (const key of ["limit", "skip"]) {
    const value = search.get(key);
    if (value && /^\d+$/.test(value)) query.set(key, value);
  }
  const qs = query.toString() ? `?${query.toString()}` : "";
  const response = await proxyToRuntime(tenantId, `/v1/projects/${id}/page-history/${pagePath}${qs}`);
  if (response.status === 404) {
    return NextResponse.json(
      { path: path.join("/"), versions: [], unsupported: true },
      { headers: NO_STORE },
    );
  }
  return response;
}

/**
 * Restore a version: a new save carrying the old content, so it needs write
 * access like any edit, and carries the same LWW check (`expected_hash`) —
 * restoring over an edit you haven't seen is refused with 409.
 */
export async function POST(request: NextRequest, { params }: Params) {
  const { id, path } = await params;
  const resolved = await resolveProjectAccess(id, "write");
  if (!resolved.ok) return resolved.response;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "invalid JSON body" }, { status: 400, headers: NO_STORE });
  }
  if (typeof body.rev !== "string" || !REV_RE.test(body.rev)) {
    return NextResponse.json({ error: "invalid rev" }, { status: 400, headers: NO_STORE });
  }

  // The control plane owns the acting user's identity, so the client cannot
  // put a version in someone else's name.
  return proxyToRuntime(
    resolved.access.tenantId,
    `/v1/projects/${id}/page-restore/${encodeRuntimePath(path)}`,
    {
      method: "POST",
      body: { rev: body.rev, expected_hash: body.expected_hash, actor: resolved.access.actor },
    },
  );
}
