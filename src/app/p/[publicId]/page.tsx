import { cache } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { segmentBody } from "@/components/projects/page-embeds";
import {
  PublicPageView,
  type PublicPageSegment,
} from "@/components/projects/public-page-view";
import {
  fetchPublishedPage,
  fetchTableSnapshot,
  publicationByPublicId,
  publicationOwnerLocale,
} from "@/lib/api/public-pages";
import { PRODUCT_NAME, punchLine } from "@/lib/branding";
import { EMBED_CENTER_PARAM } from "@/lib/projects/embed-centering";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * The public face of a published Project Page (docs/public-pages.md): anyone
 * holding the unguessable `/p/<publicId>` URL can read it — no session, no
 * membership. Content is read live from the tenant runtime; the proxy layer
 * (src/proxy.ts) marks these responses CDN-cacheable so crawler and burst
 * traffic is absorbed at the edge instead of by the tenant's runtime box.
 *
 * Everything interactive about the member page view is deliberately absent
 * here — see `PublicPageView` for the render policy and
 * `src/lib/api/public-pages.ts` for what the server hands it.
 */

type Params = { params: Promise<{ publicId: string }> };

const loadPublication = cache(async (publicId: string) => {
  const publication = await publicationByPublicId(publicId);
  if (!publication) return null;
  return { publication, result: await fetchPublishedPage(publication) };
});

/**
 * The page's own prose, flattened for a share-card description: markdown runs
 * only (embeds say nothing about the content), furniture stripped, cut at a
 * preview-card length. Null when the page has no prose to speak of.
 */
function pageExcerpt(body: string): string | null {
  const prose = segmentBody(body)
    .map((segment) => (segment.kind === "markdown" ? segment.text : ""))
    .join("\n")
    .replace(/^\s*(?:```|~~~).*$[\s\S]*?^\s*(?:```|~~~).*$/gm, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^\s*(?:[-+*]|\d+\.)\s+/gm, "")
    .replace(/^\s*>\s?/gm, "")
    .replace(/[*_`~|]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!prose) return null;
  return prose.length <= 160 ? prose : `${prose.slice(0, 159).trimEnd()}…`;
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { publicId } = await params;
  const loaded = await loadPublication(publicId);
  const page = loaded?.result.status === "ok" ? loaded.result.page : null;
  const title = page?.title || "Shared page";
  // The preview should sell the page, not the product: the page's own first
  // words lead, and the product punch line stands in when there are none —
  // in the PUBLISHER's language, the only human locale an anonymous link has.
  const description =
    (page ? pageExcerpt(page.body) : null) ??
    punchLine(loaded ? await publicationOwnerLocale(loaded.publication) : undefined);
  return {
    title,
    description,
    // Capability URLs are shared, not discovered — stay out of search indexes
    // (an "allow indexing" toggle can lift this later, per publication).
    robots: { index: false, follow: false },
    openGraph: {
      title,
      description,
      siteName: PRODUCT_NAME,
      type: "article",
      images: [{ url: "/images/agent-os-mark.png", alt: PRODUCT_NAME }],
    },
    twitter: {
      card: "summary",
      title,
      description,
      images: ["/images/agent-os-mark.png"],
    },
  };
}

function UnavailablePage({ waking }: { waking: boolean }): React.ReactElement {
  // Static English on purpose: the anonymous reader has no locale preference
  // stored anywhere, and the states are transient.
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col items-start gap-2 px-8 pt-24">
      <h1 className="text-xl font-semibold">
        {waking ? "This page is waking up" : "This page is temporarily unavailable"}
      </h1>
      <p className="text-sm text-muted-foreground">
        {waking
          ? "The agent computer behind this page is starting. Refresh in a few seconds."
          : "Something went wrong loading this page. Try again in a moment."}
      </p>
    </div>
  );
}

export default async function PublicPage({ params }: Params): Promise<React.ReactElement> {
  const { publicId } = await params;
  const loaded = await loadPublication(publicId);
  if (!loaded) notFound();

  const { publication, result } = loaded;
  // A page deleted after publishing reads as gone, indistinguishable from a
  // link that never existed.
  if (result.status === "missing") notFound();
  if (result.status !== "ok") return <UnavailablePage waking={result.status === "asleep"} />;

  const { page } = result;
  // Everything this page may serve anonymously hangs off one prefix — `html:`
  // embed srcs built here, and the bundle images the view resolves. The route
  // behind it allowlists exactly the targets THIS body names.
  const assetBase = `/p/${encodeURIComponent(publicId)}/assets`;
  const segments: PublicPageSegment[] = await Promise.all(
    segmentBody(page.body).map(async (segment): Promise<PublicPageSegment> => {
      if (segment.kind === "markdown") return { kind: "markdown", text: segment.text };
      if (segment.kind === "html") {
        // Static snapshot policy: the frame gets the document only — the
        // `?table=` subscriptions a member view would feed are ignored here.
        const src = `${assetBase}/${segment.path
          .split("/")
          .map((s) => encodeURIComponent(s))
          .join("/")}?${EMBED_CENTER_PARAM}=1`;
        return { kind: "html", label: segment.label.trim() || segment.path, src, height: segment.height, theme: segment.theme };
      }
      if (segment.kind === "video") {
        // Publishing the Page publishes the videos it plays: the videos route
        // serves exactly the Drive objects THIS body names, while it names them.
        const poster = segment.poster
          ? `${assetBase}/${segment.poster.split("/").map((s) => encodeURIComponent(s)).join("/")}`
          : null;
        const src = `/p/${encodeURIComponent(publicId)}/videos/${encodeURIComponent(segment.objectId)}`;
        return { kind: "video", label: segment.label.trim(), src, poster };
      }
      return { kind: "table", snapshot: await fetchTableSnapshot(publication, segment.id) };
    }),
  );

  return (
    <PublicPageView
      title={page.title}
      type={page.type}
      frontmatter={page.frontmatter}
      segments={segments}
      assetBase={assetBase}
    />
  );
}
