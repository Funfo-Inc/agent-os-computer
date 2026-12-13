import { NextResponse, type NextRequest } from "next/server";

import {
  modelRenditionFilename,
  resolveModelSource,
  type ModelSourceResolution,
} from "@/lib/drive/model-rendition";
import { presignGet } from "@/lib/r2/client";
import { readAttachmentVariant, verifyAttachmentProxyUrl } from "@/lib/r2/attachment-proxy";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { DriveObjectRow } from "@/lib/supabase/types";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
// The first fetch of an oversized image renders its rendition inline
// (download, decode, resize, upload) before redirecting; every later fetch
// is a cache hit. Well under this even for a 60MB source, but the default
// window is too tight to decode a large photo safely.
export const maxDuration = 60;

/**
 * Every answer from this route. robots.txt lets crawlers reach this path so
 * Claude's API can fetch the file (`src/app/robots.ts`); a search engine that
 * finds a leaked link is told not to index it.
 */
const RESPONSE_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
  "X-Robots-Tag": "noindex, nofollow",
} as const;

/**
 * GET /api/attachments/[objectId]?u=<userId>&t=<tenantId>&exp=<unix>&sig=<hmac>[&variant=original]
 *
 * Public read endpoint used by upstream LLM providers (OpenAI's
 * server-side file downloader on `/v1/responses`, and Claude's API, which
 * checks robots.txt first — see `src/app/robots.ts`). Validates the
 * HMAC envelope minted by `signAttachmentProxyUrl()`, then 302s to a
 * freshly-presigned R2 URL with a short TTL.
 *
 * The whole point of this indirection is to keep the URL stamped into
 * Mastra's message history *stable* — even if the same message is
 * replayed days later, the redirect target is regenerated on the fly,
 * so the upstream provider never sees an expired signature.
 *
 * Which bytes the redirect points at depends on the (unsigned) `variant`:
 *   - default, the `model` variant: what a vision provider will accept. For
 *     an image over a provider's hard limits (OpenAI's 30,000-patch ceiling,
 *     Anthropic's 8000px side) that is a downscaled rendition in the same
 *     format, made on first fetch and cached in R2 (`drive/model-rendition.ts`);
 *     for everything else it is the original. Because history URLs carry no
 *     variant, this also un-wedges threads already replaying an oversized
 *     image.
 *   - `original`: the stored bytes, untouched — what the runtime stages into
 *     the agent workspace as the user's file.
 *
 * This endpoint is intentionally unauthenticated for the session
 * cookie: OpenAI's downloader can't carry one. Authentication comes
 * exclusively from the signed query params. We:
 *   - never expose tenant scope through the URL path (object id alone
 *     is opaque),
 *   - bind the signature to userId + tenantId + objectId + expiresAt
 *     so a leaked URL can't be reused to peek at another user's
 *     bucket,
 *   - keep the redirect R2 URL TTL short (5 minutes) — long enough for
 *     the provider to follow the redirect, short enough that mirroring
 *     the final URL doesn't help an attacker.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ objectId: string }> },
): Promise<Response> {
  const { objectId } = await params;
  if (!objectId) {
    return forbidden();
  }

  const verify = verifyAttachmentProxyUrl({
    objectId,
    searchParams: request.nextUrl.searchParams,
  });
  if (!verify.ok) {
    // Don't differentiate failure reasons in the response — that's
    // probing surface for an attacker. Server logs are the source of
    // truth for diagnosing why the upstream provider failed.
    console.warn("[attachments] verify failed", {
      objectId,
      reason: verify.reason,
    });
    return forbidden();
  }

  const { data, error } = await supabaseAdmin()
    .from("drive_objects")
    .select(
      "id, tenant_id, owner_user_id, kind, status, r2_key, filename, mime_type, trashed_at, etag, size_bytes",
    )
    .eq("id", objectId)
    .eq("tenant_id", verify.claims.tenantId)
    .maybeSingle<DriveObjectRow>();
  if (error) {
    console.error("[attachments] lookup failed", { objectId, error: error.message });
    return forbidden();
  }
  if (!data || data.owner_user_id !== verify.claims.userId) {
    return forbidden();
  }
  if (data.kind !== "file" || data.status !== "ready" || !data.r2_key || data.trashed_at) {
    return forbidden();
  }

  const source: ModelSourceResolution =
    readAttachmentVariant(request.nextUrl.searchParams) === "original"
      ? { key: data.r2_key, rendered: false }
      : await resolveModelSource({
          id: data.id,
          tenant_id: data.tenant_id,
          r2_key: data.r2_key,
          mime_type: data.mime_type,
          etag: data.etag,
          size_bytes: data.size_bytes,
        });

  let target: string;
  try {
    target = await presignGet(source.key, {
      // Short window. The provider follows the redirect immediately,
      // so a few minutes is plenty; we don't want stale URLs to leak
      // out of network captures or proxy logs.
      expiresIn: 5 * 60,
      downloadFilename: source.rendered
        ? modelRenditionFilename(data.filename, source.contentType)
        : data.filename,
    });
  } catch (err) {
    console.error("[attachments] presign failed", {
      objectId,
      message: err instanceof Error ? err.message : String(err),
    });
    return forbidden();
  }

  // 302 (not 307) so naive clients don't re-POST. The original request
  // is always a GET anyway, but explicit beats clever here.
  // Never let any layer cache the redirect: the target expires in 5 minutes
  // and we want to re-presign every hit.
  return NextResponse.redirect(target, { status: 302, headers: RESPONSE_HEADERS });
}

function forbidden(): Response {
  return new NextResponse("Forbidden", { status: 403, headers: RESPONSE_HEADERS });
}
