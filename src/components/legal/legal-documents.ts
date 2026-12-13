import type { Metadata } from "next";

import { PRODUCT_NAME, SITE_URL } from "@/lib/branding";
import type { Locale } from "@/lib/i18n/locales";
import { languageAlternates, languageHref } from "@/lib/i18n/language-urls";

import { LEGAL_FACTS, LEGAL_PATHS, type LegalDocument, type LegalDocumentKind } from "./legal-copy";
import { PRIVACY_POLICY } from "./privacy-copy";
import { TERMS_OF_SERVICE } from "./terms-copy";

export const LEGAL_DOCUMENTS: Record<LegalDocumentKind, Record<Locale, LegalDocument>> = {
  privacy: PRIVACY_POLICY,
  terms: TERMS_OF_SERVICE,
};

/** The values `{slot}` marks in legal copy are filled with. */
export function legalSlots(locale: Locale): Record<string, string> {
  return {
    email: LEGAL_FACTS.contactEmail,
    address: LEGAL_FACTS.address[locale],
    representative: LEGAL_FACTS.representative[locale],
    effectiveDate: LEGAL_FACTS.effectiveDate[locale],
  };
}

/** `/privacy?lang=ja` and friends: the same shape the landing page uses. */
export function legalHref(kind: LegalDocumentKind, locale: Locale): string {
  return languageHref(LEGAL_PATHS[kind], locale);
}

const OG_LOCALE: Record<Locale, string> = { en: "en_US", ja: "ja_JP", "zh-CN": "zh_CN" };

/**
 * Metadata for a legal page in the negotiated language. The alternates match
 * the sitemap's (src/app/sitemap.ts); search engines ignore language links
 * that don't agree in both places. `openGraph` replaces the layout's rather
 * than merging, hence the site name and image repeated here.
 */
export function legalMetadata(kind: LegalDocumentKind, locale: Locale): Metadata {
  const doc = LEGAL_DOCUMENTS[kind][locale];
  const path = LEGAL_PATHS[kind];
  return {
    metadataBase: new URL(SITE_URL),
    title: doc.title,
    description: doc.description,
    alternates: {
      canonical: legalHref(kind, locale),
      languages: languageAlternates(path),
    },
    openGraph: {
      type: "website",
      url: legalHref(kind, locale),
      siteName: PRODUCT_NAME,
      title: doc.title,
      description: doc.description,
      locale: OG_LOCALE[locale],
      images: [{ url: "/images/agent-os-mark.png", alt: PRODUCT_NAME }],
    },
  };
}
