import { isSupportedLocale, normalizeLocale, type Locale } from "@/lib/i18n/locales";

import { postLoginPath } from "./redirect";

// Bump for any change to either legal document, including translations.
// Git retains the matching text; the suffix distinguishes same-day revisions.
export const LEGAL_VERSION = "2026-12-04.1";

export type LegalAcceptance = {
  version: string;
  locale: Locale;
  accepted_at: string;
};

export type AgreementUser = {
  id: string;
  app_metadata?: Record<string, unknown>;
};

export function hasCurrentLegalAgreement(user: AgreementUser): boolean {
  const value = user.app_metadata?.legal_acceptance;
  if (!value || typeof value !== "object") return false;
  const receipt = value as Partial<LegalAcceptance>;
  return receipt.version === LEGAL_VERSION
    && isSupportedLocale(receipt.locale)
    && typeof receipt.accepted_at === "string"
    && Number.isFinite(Date.parse(receipt.accepted_at));
}

export function agreementReturnPath(next: unknown): string {
  const path = postLoginPath(next);
  let pathname: string;
  try {
    pathname = decodeURIComponent(new URL(path, "https://agent-os.invalid").pathname);
  } catch {
    return "/app";
  }
  // An accepted user must not bounce between the agreement and login pages.
  return pathname === "/auth/agreement" || pathname.startsWith("/auth/agreement/")
    || pathname === "/login" || pathname.startsWith("/login/") ? "/app" : path;
}

export function legalAgreementPath(next: unknown): string {
  return `/auth/agreement?${new URLSearchParams({ next: agreementReturnPath(next) })}`;
}

export type AgreementResult = "accepted" | "unauthenticated" | "invalid" | "stale" | "failed";

/** The adapter verifies the session; neither identity nor time comes from the form. */
export async function recordLegalAgreement(form: FormData, dependencies: {
  getUser: () => Promise<AgreementUser | null>;
  save: (userId: string, receipt: LegalAcceptance) => Promise<void>;
  now: () => Date;
}): Promise<AgreementResult> {
  const user = await dependencies.getUser();
  if (!user) return "unauthenticated";
  const locale = form.get("locale");
  if (form.get("accepted") !== "yes" || !isSupportedLocale(locale)) return "invalid";
  if (form.get("version") !== LEGAL_VERSION) return "stale";
  // Retrying a successful submission must not change its acceptance time.
  if (hasCurrentLegalAgreement(user)) return "accepted";
  try {
    await dependencies.save(user.id, {
      version: LEGAL_VERSION,
      locale,
      accepted_at: dependencies.now().toISOString(),
    });
    return "accepted";
  } catch {
    return "failed";
  }
}

/** Where the browser goes after submitting the agreement form. */
export function agreementResultPath(result: AgreementResult, next: unknown, locale: unknown): string {
  const target = agreementReturnPath(next);
  if (result === "accepted") return target;
  if (result === "unauthenticated") return `/login?${new URLSearchParams({ next: legalAgreementPath(target) })}`;
  return `${legalAgreementPath(target)}&${new URLSearchParams({ error: result, lang: normalizeLocale(locale) })}`;
}

/**
 * The agreement form is a plain POST, so it checks what a server action
 * checked for it: another site can't submit it. A browser always sends
 * `Origin` on a form POST; only a client that sends none is let through, and
 * the session cookie is SameSite=Lax, so a cross-site POST carries no session.
 */
export function isSameOriginPost(origin: string | null, expectedOrigin: string): boolean {
  return origin === null || origin === expectedOrigin;
}
