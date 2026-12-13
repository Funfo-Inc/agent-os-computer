import { DEFAULT_LOCALE, type Locale } from "@/lib/i18n/locales";

/** Persist only an explicit landing-page choice, independently of account settings. */
export const LANDING_LOCALE_COOKIE = "agent-os.landing_locale";

/** Map browser language tags to the three translations the product ships. */
export function localeForLanguageTag(tag: string): Locale | null {
  const primary = tag.trim().toLowerCase().split("-")[0];
  switch (primary) {
    case "ja":
      return "ja";
    case "en":
      return "en";
    case "zh":
      return "zh-CN";
    default:
      return null;
  }
}

export function localeFromQuery(value: string | string[] | undefined): Locale | null {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw) return null;
  return localeForLanguageTag(raw);
}

export function localeFromAcceptLanguage(header: string | null | undefined): Locale | null {
  if (!header) return null;
  const ranked = header
    .split(",")
    .map((part, index) => {
      const [tag = "", ...params] = part.trim().split(";");
      let q = 1;
      for (const param of params) {
        const match = /^\s*q\s*=\s*([0-9.]+)\s*$/.exec(param);
        if (match) q = Number(match[1]);
      }
      return { tag: tag.trim(), q: Number.isFinite(q) ? q : 0, index };
    })
    .filter((entry) => entry.tag && entry.tag !== "*" && entry.q > 0 && entry.q <= 1)
    .sort((a, b) => b.q - a.q || a.index - b.index);
  for (const entry of ranked) {
    const locale = localeForLanguageTag(entry.tag);
    if (locale) return locale;
  }
  return null;
}

/** Country is a fallback hint only; it never overrides a language preference. */
export function localeFromCountry(country: string | null | undefined): Locale | null {
  const code = country?.trim().toUpperCase();
  if (!code || !/^[A-Z]{2}$/.test(code)) return null;
  if (code === "JP") return "ja";
  if (code === "CN") return "zh-CN";
  return "en";
}

/** Explicit link → saved choice → account → browser → country → product default. */
export function negotiateLandingLocale(
  query: string | string[] | undefined,
  acceptLanguage: string | null | undefined,
  preferences: {
    savedLocale?: string;
    accountLocale?: unknown;
    country?: string | null;
  } = {},
): Locale {
  const account = typeof preferences.accountLocale === "string"
    ? localeForLanguageTag(preferences.accountLocale)
    : null;
  return localeFromQuery(query)
    ?? localeFromQuery(preferences.savedLocale)
    ?? account
    ?? localeFromAcceptLanguage(acceptLanguage)
    ?? localeFromCountry(preferences.country)
    ?? DEFAULT_LOCALE;
}
