import { NextResponse, type NextRequest } from "next/server";

import { tenantRuntimeFetch } from "@/lib/runtime/client";
import { loadTiktokPostForm } from "@/lib/tiktok/post-forms";
import { videoContentType } from "@/lib/tiktok/video-content-type";
import { applyUntrustedFileHeaders } from "@/lib/untrusted-file-headers";

export const dynamic = "force-dynamic";

/**
 * The video a TikTok posting form previews, streamed from the agent computer.
 *
 * The bytes and the headers come from the agent computer, which is where
 * agents run, so this route does not pass its `Content-Type` through as it
 * arrives. It did, and that made this a page on the app's own origin whose
 * content an agent computer chose: answering `text/html` here would have run
 * script as whoever opened the link, with their session. Only a video type is
 * passed on; anything else is sent as a download. Every answer also carries
 * `nosniff` and the sandbox CSP that all untrusted files get.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const loaded = await loadTiktokPostForm((await params).id);
  if (!loaded.ok) {
    return NextResponse.json({ error: "Posting form unavailable" }, { status: loaded.status });
  }
  const { response } = await tenantRuntimeFetch(loaded.form.tenant_id, "/admin/tiktok/post-form/video", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      agentSlug: loaded.agentSlug, workspaceScope: loaded.workspaceScope,
      input: loaded.form.input,
      videoSha256: loaded.form.video_sha256,
      range: request.headers.get("range"),
    }),
  });

  const headers = new Headers({ "Cache-Control": "private, no-store" });
  for (const key of ["content-length", "content-range", "accept-ranges"]) {
    const value = response.headers.get(key);
    if (value) headers.set(key, value);
  }
  const contentType = videoContentType(response.headers.get("content-type"));
  if (contentType) {
    headers.set("content-type", contentType);
  } else {
    headers.set("content-type", "application/octet-stream");
    headers.set("content-disposition", "attachment");
  }
  applyUntrustedFileHeaders(headers, contentType ?? "application/octet-stream");
  return new Response(response.body, { status: response.status, headers });
}
