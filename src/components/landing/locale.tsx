"use client";

import * as React from "react";

import type { Locale } from "@/lib/i18n/locales";

import { LANDING_COPY } from "./copy";
import { LANDING_LOCALE_COOKIE } from "./negotiate-locale";

type Slots = Record<string, React.ReactNode>;

type LandingLocaleValue = {
  locale: Locale;
  setLocale: (locale: Locale) => void;
  /** English in, the locale's sentence out; the English itself when a locale has no entry. */
  t: (en: string) => string;
  /** Same, with `{slot}` placeholders filled by React nodes — a bold word, a name. */
  tx: (en: string, slots: Slots) => React.ReactNode;
};

const LandingLocaleContext = React.createContext<LandingLocaleValue | null>(null);

/** Server-safe: the same lookup `t` does, for metadata and tests. */
export function landingTranslate(locale: Locale, en: string): string {
  if (locale === "en") return en;
  return LANDING_COPY[locale][en] ?? en;
}

function fillSlots(template: string, slots: Slots): React.ReactNode {
  // Odd indexes are the slot names captured by the group.
  const parts = template.split(/\{(\w+)\}/g);
  if (parts.length === 1) return template;
  return parts.map((part, i) =>
    i % 2 === 1 ? (
      <React.Fragment key={i}>{slots[part] ?? `{${part}}`}</React.Fragment>
    ) : (
      part
    ),
  );
}

/**
 * The landing page's own locale, separate from the app's `LocaleProvider`
 * (src/lib/i18n/context.tsx) on purpose: that provider translates the DOM of
 * signed-in surfaces with the app dictionary, and the landing page's strings
 * live in their own table. The first render already carries the negotiated
 * locale (the page resolves it on the server — see negotiate-locale.ts), so
 * crawlers and the no-JS case read the right language; the dropdown in the
 * nav switches it in place and records the choice in `?lang=` and a cookie.
 */
export function LandingLocaleProvider({
  initialLocale,
  children,
}: {
  initialLocale: Locale;
  children: React.ReactNode;
}) {
  const [locale, setLocaleState] = React.useState<Locale>(initialLocale);

  React.useEffect(() => {
    // The root LocaleProvider writes `<html lang>` in its own mount effect,
    // and a parent's effect runs after its children's — so on the first mount
    // it would overwrite this one with the product default. A macrotask lands
    // after that flush; on later locale changes nothing else writes it.
    const id = window.setTimeout(() => {
      document.documentElement.lang = locale;
    }, 0);
    return () => window.clearTimeout(id);
  }, [locale]);

  const setLocale = React.useCallback((next: Locale) => {
    setLocaleState(next);
    // Remember the explicit choice on future visits, without changing the
    // signed-in account's workspace language.
    try {
      const secure = window.location.protocol === "https:" ? "; Secure" : "";
      document.cookie = `${LANDING_LOCALE_COOKIE}=${next}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
    } catch {
      // Cookie restrictions must not prevent choosing a language.
    }
    // Every explicit choice travels with the link, including Japanese: dropping
    // ?lang=ja would let an English browser override it on the next visit.
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("lang", next);
      window.history.replaceState(window.history.state, "", url);
    } catch {
      // A sandboxed frame without history access still switches the text.
    }
  }, []);

  const value = React.useMemo<LandingLocaleValue>(
    () => ({
      locale,
      setLocale,
      t: (en) => landingTranslate(locale, en),
      tx: (en, slots) => fillSlots(landingTranslate(locale, en), slots),
    }),
    [locale, setLocale],
  );

  return (
    <LandingLocaleContext.Provider value={value}>{children}</LandingLocaleContext.Provider>
  );
}

export function useLandingLocale(): LandingLocaleValue {
  const value = React.useContext(LandingLocaleContext);
  if (!value) {
    throw new Error("useLandingLocale must be used inside LandingLocaleProvider");
  }
  return value;
}

export function useLandingT(): LandingLocaleValue["t"] {
  return useLandingLocale().t;
}
