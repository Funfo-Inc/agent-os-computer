import { NextResponse, type NextRequest } from "next/server";

import { serverEnv } from "@/env";
import { resolveAuthedUser } from "@/lib/api/current-tenant";
import { channelMediaKey, verifyChannelMedia } from "@/lib/r2/channel-media";
import { getObject, presignGet } from "@/lib/r2/client";
import { supabaseAdmin } from "@/lib/supabase/server";
import { applyUntrustedFileHeaders, isInlineMedia } from "@/lib/untrusted-file-headers";

/**
 * GET /api/channel-media/[tenantId]/[period]/[file]
 *
 * Serves a channel-media object the runtime offloaded to R2 (see
 * `POST /api/runtime/channel-media`). Two modes, decided by the query string:
 *
 * - No query: a signed-in member of the owning workspace, 302 → fresh
 *   short-lived presigned R2 URL — the browser-screenshots model. This is
 *   what the durable links noted into message text resolve through.
 * - `?exp&sig`: HMAC capability URL (minted only by the control plane at
 *   upload time). The bytes are STREAMED, not redirected, because the
 *   consumers are external fetchers we don't control — LINE clients loading
 *   `originalContentUrl` — and a cookie-less 200 with the right content-type
 *   is the only shape guaranteed to work for all of them.
 */

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
// Public mode streams up to ~20MB (the inbound channel cap) to slow clients.
export const maxDuration = 60;

const NO_STORE = { "Cache-Control": "no-store" } as const;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PERIOD_RE = /^\d{4}-\d{2}$/;
const FILE_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[a-z0-9]{2,5}$/i;

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ path: string[] }> },
): Promise<Response> {
  const { path } = await params;
  const [tenantId, period, file] = path ?? [];
  if (!UUID_RE.test(tenantId ?? "") || !PERIOD_RE.test(period ?? "") || !FILE_RE.test(file ?? "")) {
    return NextResponse.json({ error: "not found" }, { status: 404, headers: NO_STORE });
  }
  const key = channelMediaKey(tenantId!, period!, file!);

  const query = request.nextUrl.searchParams;
  const sig = query.get("sig");
  const exp = Number.parseInt(query.get("exp") ?? "", 10);
  if (sig !== null) {
    const secret = serverEnv().attachmentProxySecret;
    if (!secret || !Number.isFinite(exp)) {
      return NextResponse.json({ error: "forbidden" }, { status: 403, headers: NO_STORE });
    }
    const verdict = verifyChannelMedia(
      { tenantId: tenantId!, period: period!, file: file!, exp },
      sig,
      secret,
    );
    if (!verdict.ok) {
      const status = verdict.reason === "expired" ? 410 : 403;
      return NextResponse.json({ error: verdict.reason }, { status, headers: NO_STORE });
    }
    const object = await getObject(key).catch(() => null);
    if (!object) {
      return NextResponse.json({ error: "not found" }, { status: 404, headers: NO_STORE });
    }
    const contentType = object.headers.get("content-type") ?? "application/octet-stream";
    const headers = new Headers({
      // The object is immutable and the URL is a capability — cacheable.
      "Cache-Control": "public, max-age=3600, immutable",
      "Content-Type": contentType,
    });
    // The runtime picks the stored type (any well-formed MIME, `text/html`
    // included) and this response comes from our origin with no session
    // needed, so a crafted file must never render as a live page here: media
    // opens inline, everything else downloads, and both are sandboxed.
    if (!isInlineMedia(contentType)) {
      headers.set("Content-Disposition", `attachment; filename="${file}"`);
    }
    applyUntrustedFileHeaders(headers, contentType);
    const length = object.headers.get("content-length");
    if (length) headers.set("Content-Length", length);
    return new Response(object.body, { status: 200, headers });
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

  const url = await presignGet(key, { expiresIn: 300 });
  return NextResponse.redirect(url, {
    status: 302,
    headers: { "Cache-Control": "private, max-age=60" },
  });
}
