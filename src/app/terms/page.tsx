import type { Metadata } from "next";
import { cookies, headers } from "next/headers";

import { LANDING_LOCALE_COOKIE, negotiateLandingLocale } from "@/components/landing/negotiate-locale";
import { LegalDocumentPage } from "@/components/legal/legal-document";
import { legalMetadata } from "@/components/legal/legal-documents";
import type { Locale } from "@/lib/i18n/locales";

// Public (src/proxy.ts PUBLIC_PATHS). Copy: src/components/legal/terms-copy.ts;
// what reviewers check: docs/legal-pages.md.
export const dynamic = "force-dynamic";

type SearchParams = Promise<{ lang?: string | string[] }>;

/** Same negotiation as /privacy (see src/app/privacy/page.tsx). */
async function termsLocale(searchParams: SearchParams): Promise<Locale> {
  const [{ lang }, requestHeaders, cookieStore] = await Promise.all([searchParams, headers(), cookies()]);
  return negotiateLandingLocale(lang, requestHeaders.get("accept-language"), {
    savedLocale: cookieStore.get(LANDING_LOCALE_COOKIE)?.value,
    country: requestHeaders.get("x-vercel-ip-country"),
  });
}

export async function generateMetadata({ searchParams }: { searchParams: SearchParams }): Promise<Metadata> {
  return legalMetadata("terms", await termsLocale(searchParams));
}

export default async function TermsPage({ searchParams }: { searchParams: SearchParams }) {
  return <LegalDocumentPage kind="terms" locale={await termsLocale(searchParams)} />;
}
