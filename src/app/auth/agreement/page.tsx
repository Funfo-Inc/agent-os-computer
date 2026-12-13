import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";

import { LANDING_LOCALE_COOKIE, negotiateLandingLocale } from "@/components/landing/negotiate-locale";
import { AGREEMENT_COPY } from "@/components/legal/agreement-copy";
import { LEGAL_FACTS } from "@/components/legal/legal-copy";
import { Button } from "@/components/ui/button";
import { agreementReturnPath, hasCurrentLegalAgreement, legalAgreementPath, LEGAL_VERSION } from "@/lib/auth/legal-agreement";
import { LOCALE_LABELS, SUPPORTED_LOCALES } from "@/lib/i18n/locales";
import { supabaseServer } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function AgreementPage({ searchParams }: {
  searchParams: Promise<{ next?: string; lang?: string; error?: string }>;
}) {
  const [params, requestHeaders, cookieStore, sb] = await Promise.all([
    searchParams, headers(), cookies(), supabaseServer(),
  ]);
  const next = agreementReturnPath(params.next);
  const { data: { user }, error } = await sb.auth.getUser();
  if (error || !user) redirect(`/login?${new URLSearchParams({ next: legalAgreementPath(next) })}`);
  if (hasCurrentLegalAgreement(user)) redirect(next);
  const locale = negotiateLandingLocale(params.lang, requestHeaders.get("accept-language"), {
    savedLocale: user.user_metadata?.locale ?? cookieStore.get(LANDING_LOCALE_COOKIE)?.value,
    country: requestHeaders.get("x-vercel-ip-country"),
  });
  const copy = AGREEMENT_COPY[locale];
  const errorMessage = params.error === "invalid" ? copy.invalid
    : params.error === "stale" ? copy.stale : params.error === "failed" ? copy.failed : null;

  return (
    <main lang={locale} className="flex min-h-svh items-center justify-center bg-background p-6 text-foreground">
      <section className="w-full max-w-lg space-y-6 rounded-2xl border p-6 shadow-sm" aria-labelledby="agreement-title">
        <nav className="flex flex-wrap gap-4 text-sm" aria-label={copy.language}>
          {SUPPORTED_LOCALES.map((language) => (
            <a key={language} href={`${legalAgreementPath(next)}&lang=${language}`} lang={language}
              aria-current={language === locale ? "page" : undefined}
              className={language === locale ? "font-semibold" : "text-muted-foreground underline underline-offset-4"}>
              {LOCALE_LABELS[language]}
            </a>
          ))}
        </nav>
        <header className="space-y-3">
          <p className="text-sm font-medium">Agent OS</p>
          <h1 id="agreement-title" className="text-2xl font-semibold tracking-tight">{copy.title}</h1>
          <p className="text-sm leading-relaxed text-muted-foreground">{copy.description}</p>
        </header>
        <div className="space-y-2 rounded-lg border bg-muted/30 p-4 text-sm">
          <p className="text-muted-foreground">{LEGAL_FACTS.effectiveDate[locale]}</p>
          <a href={`/terms?lang=${locale}`} target="_blank" rel="noopener noreferrer" className="block underline underline-offset-4">{copy.terms}</a>
          <a href={`/privacy?lang=${locale}`} target="_blank" rel="noopener noreferrer" className="block underline underline-offset-4">{copy.privacy}</a>
        </div>
        {/* Plain POSTs to fixed addresses, not server actions: see accept/route.ts. */}
        <form action="/auth/agreement/accept" method="post" className="space-y-4">
          <input type="hidden" name="next" value={next} />
          <input type="hidden" name="version" value={LEGAL_VERSION} />
          <input type="hidden" name="locale" value={locale} />
          <label className="flex items-start gap-3 text-sm leading-relaxed">
            <input type="checkbox" name="accepted" value="yes" required className="mt-1 h-4 w-4 shrink-0 accent-primary" />
            <span>{copy.acceptance}</span>
          </label>
          {errorMessage ? <p role="alert" className="text-sm text-destructive">{errorMessage}</p> : null}
          <Button type="submit" className="w-full">{copy.continue}</Button>
          <Button type="submit" formAction="/auth/agreement/decline" formNoValidate variant="ghost" className="w-full">{copy.decline}</Button>
        </form>
      </section>
    </main>
  );
}
