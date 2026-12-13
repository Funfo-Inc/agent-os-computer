import type { MetadataRoute } from "next";

import { SITE_URL } from "@/lib/branding";

/**
 * Signed links a model provider fetches a chat file from: the pictures and
 * PDFs of web chat and of chat-app messages (`/api/attachments/<id>?…sig=`,
 * `src/lib/r2/attachment-proxy.ts`). Claude's API reads robots.txt before it
 * fetches one and refuses a disallowed path, failing the whole turn ("This
 * URL is disallowed by the website's robots.txt file"), so this path stays
 * open even though the rest of `/api/` is closed. Each link only works with
 * its signature, and the route answers `X-Robots-Tag: noindex` so a link that
 * leaks never lands in a search index.
 *
 * Checked with real Claude calls on 2026-11-17 against a copy of this file:
 * the fetcher (user agent `Claude-User`) reads robots.txt on every request,
 * loaded a picture and a PDF from `/api/attachments/` through the route's 302
 * and its `X-Robots-Tag`, refused the same files under another `/api/` path,
 * and went on to the storage host the 302 points at (whose robots.txt answers
 * 400, which counts as no rules).
 */
const MODEL_FETCHED_PATHS = ["/api/attachments/"] as const;

/**
 * The landing page and published pages are the crawlable surface; everything
 * else answers with a redirect to sign-in anyway, and the API has nothing to
 * index. Crawlers apply the longest matching line (RFC 9309), so the
 * `/api/attachments/` Allow outranks the `/api/` Disallow. Claude's fetcher
 * does too: it refused an attachment link while `Allow: /` came first.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: ["/", "/p/", ...MODEL_FETCHED_PATHS, "/api/tiktok/media/"],
        disallow: ["/api/", "/auth/", "/embed/"],
      },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
