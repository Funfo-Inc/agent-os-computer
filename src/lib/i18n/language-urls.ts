import { SUPPORTED_LOCALES, type Locale } from "./locales";

/**
 * The public pages (the landing page, /privacy, /terms) come in three
 * languages: `?lang=` pins one, and the bare URL picks one per visitor and
 * names the pinned URL as its canonical. Search engines should index the
 * pinned URLs only, so they are what the sitemap lists and what every
 * language link points at.
 *
 * x-default is the English URL, not the bare one. Google crawls from the US
 * with no language set, so the bare URL serves it the English page and
 * declares `?lang=en` canonical: naming the bare URL as x-default, or listing
 * it in the sitemap, told Google two things about one page, and Search
 * Console reported the language pages as duplicates (2026-11-26).
 */
export const X_DEFAULT_LOCALE: Locale = "en";

/** `/privacy?lang=ja`, `/?lang=en`. */
export function languageHref(path: string, locale: Locale): string {
  return `${path}?lang=${locale}`;
}

export type LanguageAlternates = Record<Locale | "x-default", string>;

/**
 * The language links a page declares, the same from every language of it and
 * from its sitemap entries, because search engines ignore language links that
 * don't agree both ways. Paths stay relative: page metadata resolves them
 * against `metadataBase`, the sitemap against `SITE_URL`.
 */
export function languageAlternates(path: string): LanguageAlternates {
  const links = Object.fromEntries(
    SUPPORTED_LOCALES.map((locale) => [locale, languageHref(path, locale)]),
  ) as Record<Locale, string>;
  return { ...links, "x-default": languageHref(path, X_DEFAULT_LOCALE) };
}
