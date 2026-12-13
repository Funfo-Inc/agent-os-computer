import { NextResponse, type NextRequest } from "next/server";

import { resolveAuthedUser } from "@/lib/api/current-tenant";
import { presignGet } from "@/lib/r2/client";
import { supabaseAdmin } from "@/lib/supabase/server";
import { applyUntrustedFileHeaders } from "@/lib/untrusted-file-headers";

/**
 * GET /api/browser-screenshots/[tenantId]/[period]/[file]
 *
 * Serves a picture or clip the runtime offloaded to R2 (see
 * `POST /api/runtime/browser-screenshots`): a `browser_screenshot` PNG, a
 * `browser_record` webm clip, a `gpt_image_generate` result (png / jpeg /
 * webp / svg / gif), or a `video_generate` / `video_edit` mp4 or gif. The path stored in
 * the tool result is stable
 * forever; this route authenticates the viewer and 302s to a fresh
 * short-lived presigned R2 URL, so old threads keep rendering without any
 * long-lived signature persisted anywhere.
 *
 * Auth: any signed-in member of the owning workspace. Captures can show
 * signed-in pages, so this is membership-gated rather than public; the
 * random uuid in the path keeps URLs unguessable within a workspace. (We
 * don't bind to the thread owner: threads can be shared, and the control
 * plane doesn't know thread ACLs — membership + capability-URL is the
 * balance chosen here.)
 *
 * `?bytes=1` streams a PNG, JPEG or WebP through this route instead of
 * redirecting. Drawing on a picture in chat needs to read its pixels, and a
 * canvas may only read an image that came from this origin. Only those three
 * formats: an SVG served from here could run script with the viewer's session.
 */

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 10;

const NO_STORE = { "Cache-Control": "no-store" } as const;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PERIOD_RE = /^\d{4}-\d{2}$/;
const FILE_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpeg|webp|webm|mp4|gif|svg)$/i;

/** Formats `?bytes=1` may serve from this origin: pixels only, no script. */
const SAME_ORIGIN_BYTES_EXT = new Set(["png", "jpeg", "webp"]);

const CONTENT_TYPE_BY_EXT: Record<string, string> = {
  png: "image/png",
  jpeg: "image/jpeg",
  webp: "image/webp",
  webm: "video/webm",
  mp4: "video/mp4",
  gif: "image/gif",
  // Safe to serve: the 302 below sends the viewer to the storage host, never
  // our origin, so an SVG's scripts can't reach this app's session.
  svg: "image/svg+xml",
};

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ path: string[] }> },
): Promise<Response> {
  const { path } = await params;
  const [tenantId, period, file] = path ?? [];
  if (!UUID_RE.test(tenantId ?? "") || !PERIOD_RE.test(period ?? "") || !FILE_RE.test(file ?? "")) {
    return NextResponse.json({ error: "not found" }, { status: 404, headers: NO_STORE });
  }

  const authed = await resolveAuthedUser();
  if (!authed) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401, headers: NO_STORE });
  }
  const { data: membership, error } = await supabaseAdmin()
    .from("tenant_members")
    .select("tenant_id")
    .eq("tenant_id", tenantId)
    .eq("user_id", authed.user.id)
    .maybeSingle();
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
  }
  if (!membership) {
    return NextResponse.json({ error: "forbidden" }, { status: 403, headers: NO_STORE });
  }

  const extension = file.toLowerCase().split(".").pop() ?? "";
  const contentType = CONTENT_TYPE_BY_EXT[extension] ?? "image/png";
  const url = await presignGet(`browser-screenshots/${tenantId}/${period}/${file}`, {
    expiresIn: 300,
    responseContentType: contentType,
  });
  if (request.nextUrl.searchParams.get("bytes") === "1" && SAME_ORIGIN_BYTES_EXT.has(extension)) {
    const upstream = await fetch(url);
    if (!upstream.ok || !upstream.body) {
      return NextResponse.json(
        { error: `storage fetch failed: ${upstream.status}` },
        { status: 502, headers: NO_STORE },
      );
    }
    const headers = new Headers({ "content-type": contentType, "cache-control": "private, max-age=60" });
    const contentLength = upstream.headers.get("content-length");
    if (contentLength) headers.set("content-length", contentLength);
    applyUntrustedFileHeaders(headers, contentType);
    return new Response(upstream.body, { status: 200, headers });
  }
  // Private, shorter than the signature: repeat renders within a minute reuse
  // the redirect; after that a fresh signature is minted.
  return NextResponse.redirect(url, {
    status: 302,
    headers: { "Cache-Control": "private, max-age=60" },
  });
}
