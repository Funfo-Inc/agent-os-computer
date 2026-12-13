import { NextResponse, type NextRequest } from "next/server";

import {
  encodeRuntimePath,
  NO_STORE,
  proxyRuntimeBytes,
  proxyToRuntime,
  resolveProjectAccess,
} from "@/lib/api/projects";
import { mimeForExtension } from "@/lib/api/workspace-file-read";
import { EMBED_CENTER_PARAM, embedCenterScript, injectAfterDoctype } from "@/lib/projects/embed-centering";
import { EMBED_THEME_PARAM, embedThemeScript, parseEmbedScheme } from "@/lib/projects/embed-theme";
import { projectAppSearchScript } from "@/lib/projects/search-dom";
import { htmlPageBridge } from "@/lib/projects/html-page-bridge";
import { widgetSnapshotScript } from "@/lib/projects/widget-snapshot";
import { PROJECT_ASSET_CSP } from "@/lib/html-sandbox";
import { isProjectAssetPath, MAX_PROJECT_ASSET_BYTES } from "@/lib/projects/project-assets";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

type Params = { params: Promise<{ id: string; path: string[] }> };

/**
 * Serve one static file out of a Project's OKF bundle — the bytes behind a
 * Page's `[Label](html:<path>)` embed (docs/architecture/projects.md §4.3).
 * Read access to the Project is the only gate: an asset is visible to exactly
 * the people who can already read every Page in the bundle.
 *
 * Security — this hands agent-authored HTML back from OUR origin, so the
 * response carries a CSP `sandbox` directive. That drops the document into an
 * opaque origin whether it is framed by the page view or opened straight in a
 * tab: scripts still run (charts, sortable tables, inline handlers), but they
 * cannot read control-plane cookies, reach same-origin APIs, or touch the
 * parent DOM. The iframe in `project-html-embed.tsx` sets the same tokens on
 * its `sandbox` attribute; the two intersect, and this header is what covers
 * the direct-navigation case the attribute cannot.
 *
 * The one thing the opaque origin costs a report is same-origin `fetch` of a
 * sibling file — `<script src>`, `<link>`, and `<img>` for relative paths all
 * still load. Self-contained reports (what agents emit) are unaffected.
 *
 * The same header also pins every resource the document may load to this
 * origin and forbids outbound connections entirely, so a report that receives
 * live Table data over the page view's bridge has nowhere to send it. See
 * `PROJECT_ASSET_CSP` for the channel-by-channel reasoning.
 */

export async function GET(request: NextRequest, { params }: Params) {
  const { id, path } = await params;
  const resolved = await resolveProjectAccess(id, "read");
  if (!resolved.ok) return resolved.response;

  // What the framing surface asks for: the standalone viewer's find bridge,
  // and a page embed's vertical centering and scheme (`embed-centering.ts`,
  // `embed-theme.ts`).
  const search = request.nextUrl.searchParams;
  const scheme = parseEmbedScheme(search.get(EMBED_THEME_PARAM));
  const injected = /\.html?$/i.test(path.join("/"))
    ? (search.get("page_sheet") === "1" ? htmlPageBridge() : "") +
      (search.get("find_bridge") === "1" ? projectAppSearchScript() : "") +
      (search.get("snapshot_bridge") === "1" ? widgetSnapshotScript() : "") +
      (search.get(EMBED_CENTER_PARAM) === "1" ? embedCenterScript() : "") +
      (scheme ? embedThemeScript(scheme, search.get("toolbar") === "outside") : "")
    : "";

  return proxyRuntimeBytes(
    resolved.access.tenantId,
    `/v1/projects/${id}/assets/${encodeRuntimePath(path)}`,
    {
      "Content-Type": mimeForExtension(path.join("/")),
      "Content-Disposition": "inline",
      "Content-Security-Policy": PROJECT_ASSET_CSP,
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    },
    // Embedded reports reload with every page-view remount, and the document
    // itself is the slow part: `no-store` made each one repeat the whole
    // control-plane → runtime trip (~0.3–1 s warm, seconds on a cold path or a
    // provider-edge hiccup) while the frame sat blank. The shell of a report
    // rarely changes — a live dashboard's data rides the postMessage bridge,
    // not the file — so let the browser keep it briefly. `private` keeps shared
    // caches out (access is per-reader); five minutes bounds how stale an
    // agent-rewritten report can look, and the ETag turns the revalidation
    // after expiry into a 304.
    { request, cacheControl: "private, max-age=300" },
    injected ? (bytes) => injectAfterDoctype(bytes, injected) : undefined,
  );
}

/**
 * Upload (create or overwrite) one asset — the Assets tab's upload.
 * Contributor+ like every Project write.
 * The extension and size gates mirror the runtime's: rejecting here saves the
 * runtime hop (and, for size, the buffering) — the runtime still re-checks
 * both, so this is an optimization, not the enforcement.
 */
export async function PUT(request: NextRequest, { params }: Params) {
  const { id, path } = await params;
  const resolved = await resolveProjectAccess(id, "write");
  if (!resolved.ok) return resolved.response;

  const relPath = path.join("/");
  if (!isProjectAssetPath(relPath)) {
    return NextResponse.json({ error: "unsupported type" }, { status: 400, headers: NO_STORE });
  }
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > MAX_PROJECT_ASSET_BYTES) {
    return NextResponse.json({ error: "too large" }, { status: 413, headers: NO_STORE });
  }
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength > MAX_PROJECT_ASSET_BYTES) {
    return NextResponse.json({ error: "too large" }, { status: 413, headers: NO_STORE });
  }

  // The body is the file, so the uploader travels as a header — the runtime
  // records it, which is what puts a name on the asset in the listing. The
  // control plane owns that identity; the client never supplies it.
  return proxyToRuntime(
    resolved.access.tenantId,
    `/v1/projects/${id}/assets/${encodeRuntimePath(path)}`,
    { method: "PUT", rawBody: bytes, headers: { "X-Funfo-Actor": resolved.access.actor } },
  );
}

/** Delete one asset — contributor+, the only cure for an orphaned report. */
export async function DELETE(_request: NextRequest, { params }: Params) {
  const { id, path } = await params;
  const resolved = await resolveProjectAccess(id, "write");
  if (!resolved.ok) return resolved.response;
  return proxyToRuntime(
    resolved.access.tenantId,
    `/v1/projects/${id}/assets/${encodeRuntimePath(path)}`,
    { method: "DELETE", body: { actor: resolved.access.actor } },
  );
}

