import { NextResponse, type NextRequest } from "next/server";

import {
  fetchPublishedPage,
  publicationByPublicId,
  publicVideoContentType,
  publicVideoTargets,
} from "@/lib/api/public-pages";
import type { PublicVideoCandidate } from "@/lib/api/public-pages-helpers";
import { presignGet } from "@/lib/r2/client";
import { supabaseAdmin } from "@/lib/supabase/server";
import { applyUntrustedFileHeaders } from "@/lib/untrusted-file-headers";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

type Params = { params: Promise<{ publicId: string; objectId: string }> };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Not cached by anything shared, and not indexed. The CDN must not keep
 * serving a video after its Page is unpublished, so it holds nothing; a
 * viewer's own browser may reuse the parts it already fetched for a few
 * minutes, which is what makes skipping back cheap.
 */
const PUBLIC_VIDEO_HEADERS = {
  "Cache-Control": "private, max-age=300",
  "CDN-Cache-Control": "no-store",
  "Vercel-CDN-Cache-Control": "no-store",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
  "Referrer-Policy": "no-referrer",
  // Played on our own public page, not embedded by other sites.
  "Cross-Origin-Resource-Policy": "same-origin",
} as const;

const NOT_FOUND_HEADERS = { "Cache-Control": "no-store" } as const;

function notFound(): Response {
  return NextResponse.json({ error: "not found" }, { status: 404, headers: NOT_FOUND_HEADERS });
}

/**
 * The video behind a `video:` line of a published Page, for anyone with the
 * public link (docs/public-pages.md). Publishing the Page is what makes the
 * video public, and only while it stays on the Page:
 *
 *  - the publication must exist (unpublishing ends it at once),
 *  - the Page's CURRENT body must play this object (`publicVideoTargets`,
 *    recomputed per request, so taking the line out ends it too),
 *  - the object must be a ready video of the publication's own agent
 *    computer (`publicVideoContentType`): a `video:` line names a Drive file
 *    by id, and that alone must not be able to publish a document.
 *
 * Every answer but success is the same 404, so the route says nothing about
 * which Drive files exist.
 *
 * The bytes are streamed through this gate, never redirected to a signed
 * storage address: a redirect would keep working after the Page is
 * unpublished, for as long as its signature lasts. `Range` is passed on, as a
 * player needs it to seek and Safari needs it to play at all.
 */
export async function GET(request: NextRequest, { params }: Params): Promise<Response> {
  const { publicId, objectId: rawObjectId } = await params;
  const objectId = rawObjectId.toLowerCase();
  if (!UUID_RE.test(objectId)) return notFound();

  const publication = await publicationByPublicId(publicId);
  if (!publication) return notFound();

  const result = await fetchPublishedPage(publication);
  if (result.status === "asleep") {
    return NextResponse.json({ asleep: true }, { status: 503, headers: NOT_FOUND_HEADERS });
  }
  if (result.status !== "ok") return notFound();
  if (!publicVideoTargets(result.page.body).has(objectId)) return notFound();

  const { data: object, error } = await supabaseAdmin()
    .from("drive_objects")
    .select("tenant_id, kind, status, r2_key, trashed_at, filename, mime_type, onboarding_id")
    .eq("id", objectId)
    .eq("tenant_id", publication.tenant_id)
    .maybeSingle<PublicVideoCandidate>();
  if (error) {
    console.error("[public-video] object lookup failed", error.message);
    return NextResponse.json({ error: "temporarily unavailable" }, { status: 503, headers: NOT_FOUND_HEADERS });
  }
  const contentType = publicVideoContentType(object, publication.tenant_id);
  if (!object?.r2_key || !contentType) return notFound();

  const url = await presignGet(object.r2_key, { expiresIn: 5 * 60, responseContentType: contentType });
  const range = request.headers.get("range") ?? undefined;
  const upstream = await fetch(url, range ? { headers: { range } } : undefined);
  if (upstream.status === 416) {
    // Past the end of the file: the player asked for more than there is.
    const unsatisfiable = new Headers(NOT_FOUND_HEADERS);
    const contentRange = upstream.headers.get("content-range");
    if (contentRange) unsatisfiable.set("content-range", contentRange);
    return new Response(null, { status: 416, headers: unsatisfiable });
  }
  if (!upstream.ok || !upstream.body) {
    console.error("[public-video] storage read failed", upstream.status);
    return NextResponse.json({ error: "temporarily unavailable" }, { status: 502, headers: NOT_FOUND_HEADERS });
  }

  const headers = new Headers(PUBLIC_VIDEO_HEADERS);
  headers.set("content-type", contentType);
  // No filename: the name a file has in someone's Drive is not part of the Page.
  headers.set("content-disposition", "inline");
  // A link opened straight in a tab lands in an opaque origin, like every
  // other file served from here.
  applyUntrustedFileHeaders(headers, contentType);
  for (const name of ["content-length", "content-range", "accept-ranges"]) {
    const value = upstream.headers.get(name);
    if (value) headers.set(name, value);
  }
  // 206 for a part, 200 for the whole file.
  return new Response(upstream.body, { status: upstream.status, headers });
}
