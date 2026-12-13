import { NextResponse, type NextRequest } from "next/server";

import { encodeRuntimePath, NO_STORE, proxyRuntimeBytes } from "@/lib/api/projects";
import {
  fetchPublishedPage,
  publicAssetTargets,
  publicationByPublicId,
} from "@/lib/api/public-pages";
import { mimeForExtension } from "@/lib/api/workspace-file-read";
import { PROJECT_ASSET_CSP } from "@/lib/html-sandbox";
import { EMBED_CENTER_PARAM, embedCenterScript, injectAfterDoctype } from "@/lib/projects/embed-centering";
import { EMBED_THEME_PARAM, embedThemeScript, parseEmbedScheme } from "@/lib/projects/embed-theme";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

type Params = { params: Promise<{ publicId: string; path: string[] }> };

/**
 * The anonymous twin of `/api/projects/[id]/assets/[...path]`, scoped down
 * hard (docs/public-pages.md): it serves ONLY the exact `html:` embed targets
 * of the published page's current body — never the bundle's whole assets tree.
 * The allowlist is recomputed from the body on every request, so editing the
 * page or unpublishing it immediately changes what this URL can reach.
 *
 * The bytes carry the same `PROJECT_ASSET_CSP` sandbox as the member route:
 * agent-authored HTML runs in an opaque origin with no network egress. A
 * consequence of the exact-target allowlist is that sibling files a report
 * `<script src>`s are NOT served publicly — published reports must be
 * self-contained, which is what agents emit anyway.
 */

export async function GET(request: NextRequest, { params }: Params) {
  const { publicId, path } = await params;
  const publication = await publicationByPublicId(publicId);
  if (!publication) {
    return NextResponse.json({ error: "not found" }, { status: 404, headers: NO_STORE });
  }
  const result = await fetchPublishedPage(publication);
  if (result.status === "asleep") {
    return NextResponse.json({ asleep: true }, { status: 503, headers: NO_STORE });
  }
  if (result.status !== "ok") {
    return NextResponse.json({ error: "not found" }, { status: 404, headers: NO_STORE });
  }

  const requested = path.join("/");
  if (!publicAssetTargets(result.page.body).has(requested)) {
    return NextResponse.json({ error: "not found" }, { status: 404, headers: NO_STORE });
  }

  const search = request.nextUrl.searchParams;
  const scheme = parseEmbedScheme(search.get(EMBED_THEME_PARAM));
  const injected = /\.html?$/i.test(requested)
    ? (search.get(EMBED_CENTER_PARAM) === "1" ? embedCenterScript() : "") +
      (scheme ? embedThemeScript(scheme) : "")
    : "";

  return proxyRuntimeBytes(
    publication.tenant_id,
    `/v1/projects/${publication.project_id}/assets/${encodeRuntimePath(path)}`,
    {
      "Content-Type": mimeForExtension(requested),
      "Content-Disposition": "inline",
      "Content-Security-Policy": PROJECT_ASSET_CSP,
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    },
    // Public and identical for every viewer — let shared caches (the CDN) hold
    // it briefly so repeat views don't re-run the runtime round-trip.
    { request, cacheControl: "public, max-age=300" },
    // The page's own embeds ask for vertical centering and a scheme, same as
    // a member view.
    injected ? (bytes) => injectAfterDoctype(bytes, injected) : undefined,
  );
}
