import type { Metadata } from "next";
import { cookies, headers } from "next/headers";

import { LANDING_LOCALE_COOKIE, negotiateLandingLocale } from "@/components/landing/negotiate-locale";
import { LegalDocumentPage } from "@/components/legal/legal-document";
import { legalMetadata } from "@/components/legal/legal-documents";
import type { Locale } from "@/lib/i18n/locales";

// Public (src/proxy.ts PUBLIC_PATHS). Copy: src/components/legal/privacy-copy.ts;
// what reviewers check and which anchors are pinned: docs/legal-pages.md.
export const dynamic = "force-dynamic";

type SearchParams = Promise<{ lang?: string | string[] }>;

/**
 * The landing page's negotiation (src/app/page.tsx) without the account read:
 * `?lang=` → the saved landing choice → the browser → the country → the
 * product default. Skipping the session keeps this page up even when sign-in
 * is not, which matters for a page reviewers and crawlers must always reach.
 */
async function privacyLocale(searchParams: SearchParams): Promise<Locale> {
  const [{ lang }, requestHeaders, cookieStore] = await Promise.all([searchParams, headers(), cookies()]);
  return negotiateLandingLocale(lang, requestHeaders.get("accept-language"), {
    savedLocale: cookieStore.get(LANDING_LOCALE_COOKIE)?.value,
    country: requestHeaders.get("x-vercel-ip-country"),
  });
}

export async function generateMetadata({ searchParams }: { searchParams: SearchParams }): Promise<Metadata> {
  return legalMetadata("privacy", await privacyLocale(searchParams));
}

export default async function PrivacyPage({ searchParams }: { searchParams: SearchParams }) {
  return <LegalDocumentPage kind="privacy" locale={await privacyLocale(searchParams)} />;
}
