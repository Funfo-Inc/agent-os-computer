import { dictionaryFor } from "@/lib/i18n/dictionary";
import { normalizeLocale, type Locale } from "@/lib/i18n/locales";

type InterpolationValue = string | number | null | undefined;

/**
 * Server-safe translation. Mirrors the client `t` from the locale context but
 * works without React, so background jobs and API routes can localize text
 * (for example the kickoff prompt for task-ticket runs) using a user's stored
 * locale. Unknown keys fall back to the key itself, just like the client.
 */
export function translate(
  locale: Locale | string | null | undefined,
  key: string,
  values?: Record<string, InterpolationValue>,
): string {
  const template = dictionaryFor(normalizeLocale(locale))[key] ?? key;
  if (!values) return template;
  return template.replace(/\{(\w+)\}/g, (match, token) => {
    const value = values[token];
    return value === null || value === undefined ? match : String(value);
  });
}
