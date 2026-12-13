import type { MetadataRoute } from "next";

import { LEGAL_PATHS, type LegalDocumentKind } from "@/components/legal/legal-copy";
import { SITE_URL } from "@/lib/branding";
import { SUPPORTED_LOCALES } from "@/lib/i18n/locales";
import { languageAlternates, languageHref } from "@/lib/i18n/language-urls";

type SitemapPage = Pick<MetadataRoute.Sitemap[number], "changeFrequency" | "priority"> & {
  path: string;
};

const PAGES: SitemapPage[] = [
  { path: "/", changeFrequency: "weekly", priority: 1 },
  ...(Object.keys(LEGAL_PATHS) as LegalDocumentKind[]).map((kind) => ({
    path: LEGAL_PATHS[kind],
    changeFrequency: "yearly" as const,
    priority: 0.3,
  })),
];

/**
 * Every language of every public page, each as its own entry: the `?lang=`
 * URLs are the ones search engines index, and the bare URL, which picks a
 * language per visitor and names one of them canonical, stays out
 * (src/lib/i18n/language-urls.ts). Each entry carries the same language links
 * its page declares (`src/app/page.tsx`, `legalMetadata` in
 * src/components/legal/legal-documents.ts), itself included.
 */
export default function sitemap(): MetadataRoute.Sitemap {
  return PAGES.flatMap(({ path, ...entry }) => {
    const languages = Object.fromEntries(
      Object.entries(languageAlternates(path)).map(([lang, href]) => [lang, `${SITE_URL}${href}`]),
    );
    return SUPPORTED_LOCALES.map((locale) => ({
      url: `${SITE_URL}${languageHref(path, locale)}`,
      ...entry,
      alternates: { languages },
    }));
  });
}
