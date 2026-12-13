"use client";

import { useT } from "@/lib/i18n";

export function LoginPageCopy() {
  const t = useT();

  return (
    <>
      <h1 className="text-lg font-semibold tracking-tight">
        {t("Sign in to Agent OS")}
      </h1>
      <p className="text-sm text-balance text-muted-foreground">
        {t("Enter your email and we'll send you a sign-in code.")}
      </p>
    </>
  );
}

/**
 * The legal pages, under the sign-in card: Google's OAuth review checks that
 * they are reachable from where people sign in. No `?lang=`, so each page
 * negotiates its own language from the browser (src/app/privacy/page.tsx).
 */
export function LoginLegalLinks() {
  const t = useT();

  return (
    <nav className="flex justify-center gap-4 text-xs text-muted-foreground">
      <a href="/privacy" className="transition-colors hover:text-foreground">
        {t("Privacy Policy")}
      </a>
      <a href="/terms" className="transition-colors hover:text-foreground">
        {t("Terms of Service")}
      </a>
    </nav>
  );
}
