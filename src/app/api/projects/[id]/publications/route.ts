import { NextResponse, type NextRequest } from "next/server";

import { NO_STORE, resolveProjectAccess } from "@/lib/api/projects";
import {
  fetchPublishedPage,
  isPublishablePagePath,
  newPublicId,
  type PagePublication,
} from "@/lib/api/public-pages";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

/**
 * Publish state for a Project's Pages (docs/public-pages.md). Reading the list
 * needs project read (the read view shows the "public" badge); publishing and
 * unpublishing need project MANAGE — exposing content to the whole internet is
 * an access-scope change, like membership, not a content edit.
 */

const publicationColumns = "id, tenant_id, project_id, path, public_id, created_by, created_at";

export async function GET(_request: NextRequest, { params }: Params) {
  const { id } = await params;
  const resolved = await resolveProjectAccess(id, "read");
  if (!resolved.ok) return resolved.response;

  const { data, error } = await supabaseAdmin()
    .from("project_page_publications")
    .select(publicationColumns)
    .eq("tenant_id", resolved.access.tenantId)
    .eq("project_id", id)
    .order("created_at", { ascending: true });
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
  }
  return NextResponse.json({ publications: data ?? [] }, { headers: NO_STORE });
}

export async function POST(request: NextRequest, { params }: Params) {
  const { id } = await params;
  const resolved = await resolveProjectAccess(id, "manage");
  if (!resolved.ok) return resolved.response;

  let body: { path?: unknown };
  try {
    body = (await request.json()) as { path?: unknown };
  } catch {
    return NextResponse.json({ error: "invalid JSON body" }, { status: 400, headers: NO_STORE });
  }
  const path = typeof body.path === "string" ? body.path : "";
  if (!isPublishablePagePath(path)) {
    return NextResponse.json({ error: "not a publishable page path" }, { status: 400, headers: NO_STORE });
  }

  const admin = supabaseAdmin();

  // Idempotent: republishing an already-published page returns the existing
  // link instead of minting a new one (regenerate = unpublish, then publish).
  const { data: existing, error: existingError } = await admin
    .from("project_page_publications")
    .select(publicationColumns)
    .eq("tenant_id", resolved.access.tenantId)
    .eq("project_id", id)
    .eq("path", path)
    .maybeSingle();
  if (existingError) {
    return NextResponse.json({ error: existingError.message }, { status: 500, headers: NO_STORE });
  }
  if (existing) {
    return NextResponse.json({ publication: existing as PagePublication }, { headers: NO_STORE });
  }

  // The page must exist before a link to it does — publishing a typo'd path
  // would otherwise mint a live-looking URL that 404s forever.
  const check = await fetchPublishedPage({
    tenant_id: resolved.access.tenantId,
    project_id: id,
    path,
  });
  if (check.status === "missing") {
    return NextResponse.json({ error: "page not found" }, { status: 404, headers: NO_STORE });
  }
  if (check.status !== "ok") {
    return NextResponse.json(
      { error: check.status === "asleep" ? "agent computer runtime is waking, retry shortly" : "runtime unavailable" },
      { status: 503, headers: NO_STORE },
    );
  }

  const { data, error } = await admin
    .from("project_page_publications")
    .insert({
      tenant_id: resolved.access.tenantId,
      project_id: id,
      path,
      public_id: newPublicId(),
      created_by: resolved.access.userId,
    })
    .select(publicationColumns)
    .single();
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
  }
  return NextResponse.json({ publication: data as PagePublication }, { headers: NO_STORE });
}

export async function DELETE(request: NextRequest, { params }: Params) {
  const { id } = await params;
  const resolved = await resolveProjectAccess(id, "manage");
  if (!resolved.ok) return resolved.response;

  let body: { path?: unknown };
  try {
    body = (await request.json()) as { path?: unknown };
  } catch {
    return NextResponse.json({ error: "invalid JSON body" }, { status: 400, headers: NO_STORE });
  }
  if (typeof body.path !== "string" || !body.path) {
    return NextResponse.json({ error: "path required" }, { status: 400, headers: NO_STORE });
  }

  const { error } = await supabaseAdmin()
    .from("project_page_publications")
    .delete()
    .eq("tenant_id", resolved.access.tenantId)
    .eq("project_id", id)
    .eq("path", body.path);
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
  }
  return NextResponse.json({ deleted: true }, { headers: NO_STORE });
}
