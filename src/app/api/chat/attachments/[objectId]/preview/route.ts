import { NextResponse, type NextRequest } from "next/server";

import { attachmentPreviewReason } from "@/lib/chat/attachment-preview-access";
import { presignGet } from "@/lib/r2/client";
import { applyUntrustedFileHeaders } from "@/lib/untrusted-file-headers";
import { supabaseAdmin, supabaseServer } from "@/lib/supabase/server";
import type { DriveObjectRow } from "@/lib/supabase/types";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type Params = {
  params: Promise<{ objectId: string }>;
};

/**
 * Inline preview URL for chat attachments.
 *
 * Drive object ids are globally unique UUIDs, so we look them up directly
 * and then check that the caller is a member of the object's tenant. This
 * lets the preview work even when the active-workspace cookie points at
 * a different workspace than the one that hosts the conversation (multi-
 * workspace users hitting an `/acme-hq/...` URL while their cookie still
 * remembers `w-personal`).
 *
 * Membership is not enough to open a file. The caller must also have a reason
 * to see this one: it is theirs, or it is shown somewhere they can see
 * (`attachment-preview-rules.ts` lists the reasons). Every refusal is the same
 * 404, so the route says nothing about which files exist.
 *
 * The response redirects to a short-lived R2 presigned URL **without**
 * forcing `Content-Disposition: attachment`, so browsers render PDFs and
 * images inline (the modal hosts this URL in an iframe/img).
 *
 * A `Range` request is passed on and answered with the part asked for. A
 * video player needs that: it reads a file in pieces, cannot seek in one it
 * was sent whole, and Safari will not play one at all. A Project Page plays
 * its `video:` embeds from here (page-video-player.tsx).
 */
export async function GET(request: NextRequest, { params }: Params): Promise<Response> {
  const sb = await supabaseServer();
  const {
    data: { user },
  } = await sb.auth.getUser();
  if (!user) {
    return NextResponse.json(
      { error: "unauthenticated" },
      { status: 401, headers: NO_STORE },
    );
  }

  const { objectId } = await params;
  if (!UUID_RE.test(objectId)) {
    return NextResponse.json(
      { error: "invalid objectId" },
      { status: 400, headers: NO_STORE },
    );
  }

  const admin = supabaseAdmin();
  const { data: object, error } = await admin
    .from("drive_objects")
    .select("id, tenant_id, kind, status, r2_key, trashed_at, filename, mime_type, owner_user_id, owner_agent_id, origin, onboarding_id")
    .eq("id", objectId)
    .maybeSingle<
      Pick<
        DriveObjectRow,
        | "id"
        | "tenant_id"
        | "kind"
        | "status"
        | "r2_key"
        | "trashed_at"
        | "filename"
        | "mime_type"
        | "owner_user_id"
        | "owner_agent_id"
        | "origin"
        | "onboarding_id"
      >
    >();
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
  }
  if (!object || object.kind !== "file" || object.status !== "ready" || object.trashed_at ||
    (object.onboarding_id && object.owner_user_id !== user.id)) {
    return NextResponse.json(
      { error: "attachment not found" },
      { status: 404, headers: NO_STORE },
    );
  }
  if (!object.r2_key) {
    return NextResponse.json(
      { error: "attachment storage key missing" },
      { status: 409, headers: NO_STORE },
    );
  }

  const { data: membership, error: membershipError } = await admin
    .from("tenant_members")
    .select("tenant_id, role")
    .eq("user_id", user.id)
    .eq("tenant_id", object.tenant_id)
    .maybeSingle<{ tenant_id: string; role: string | null }>();
  if (membershipError) {
    return NextResponse.json(
      { error: membershipError.message },
      { status: 500, headers: NO_STORE },
    );
  }
  if (!membership) {
    return NextResponse.json(
      { error: "attachment not found" },
      { status: 404, headers: NO_STORE },
    );
  }

  const reason = await attachmentPreviewReason(
    admin,
    {
      tenantId: object.tenant_id,
      userId: user.id,
      role: membership.role === "owner" || membership.role === "admin" ? membership.role : "member",
    },
    {
      id: object.id,
      ownerUserId: object.owner_user_id,
      ownerAgentId: object.owner_agent_id,
      origin: object.origin,
      mimeType: object.mime_type,
      onboarding: Boolean(object.onboarding_id),
    },
  );
  if (!reason) {
    return NextResponse.json(
      { error: "attachment not found" },
      { status: 404, headers: NO_STORE },
    );
  }

  const url = await presignGet(object.r2_key, {
    expiresIn: 5 * 60,
    inlineFilename: object.filename,
    // Force the response Content-Type so PDFs/images render inline even if
    // the stored object's content-type was generic. Without this, some
    // browsers refuse to render PDFs delivered from cross-origin signed
    // URLs inside an iframe.
    responseContentType: object.mime_type ?? "application/octet-stream",
  });

  // Stream the bytes through our route instead of returning a 302 to R2.
  // Browsers (Chrome especially) sometimes refuse to render PDFs inside an
  // iframe when the iframe's `src` performs a cross-origin redirect — the
  // PDF opens fine in a new tab but the iframe stays blank. Keeping the
  // iframe's response same-origin sidesteps the redirect/cross-origin
  // heuristics in the browser's PDF viewer.
  const range = request.headers.get("range") ?? undefined;
  const upstream = await fetch(url, range ? { headers: { range } } : undefined);
  if (upstream.status === 416) {
    // Past the end of the file: the player asked for more than there is.
    const unsatisfiable = new Headers(NO_STORE);
    const contentRange = upstream.headers.get("content-range");
    if (contentRange) unsatisfiable.set("content-range", contentRange);
    return new Response(null, { status: 416, headers: unsatisfiable });
  }
  if (!upstream.ok || !upstream.body) {
    return NextResponse.json(
      { error: `r2 fetch failed: ${upstream.status}` },
      { status: 502, headers: NO_STORE },
    );
  }

  const headers = new Headers();
  headers.set("content-type", object.mime_type ?? "application/octet-stream");
  // RFC 5987 filename* keeps non-ASCII filenames intact across browsers,
  // while the plain filename= fallback uses a sanitized ASCII form.
  const asciiFilename = (object.filename ?? "file").replace(/[^\x20-\x7e]+/g, "_");
  const encodedFilename = encodeURIComponent(object.filename ?? "file");
  headers.set(
    "content-disposition",
    `inline; filename="${asciiFilename.replace(/"/g, "")}"; filename*=UTF-8''${encodedFilename}`,
  );
  for (const name of ["content-length", "content-range", "accept-ranges"]) {
    const value = upstream.headers.get(name);
    if (value) headers.set(name, value);
  }
  headers.set("cache-control", "private, max-age=60");
  // Same-origin on purpose (see above), so an uploaded HTML or SVG file must
  // land in an opaque origin rather than run with the viewer's session.
  applyUntrustedFileHeaders(headers, object.mime_type);
  // 206 for a part, 200 for the whole file.
  return new Response(upstream.body, { status: upstream.status, headers });
}
