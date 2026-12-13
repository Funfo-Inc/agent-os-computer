export const SUPPORTED_LOCALES = ["en", "ja", "zh-CN"] as const;

export type Locale = (typeof SUPPORTED_LOCALES)[number];

export const DEFAULT_LOCALE: Locale = "ja";

export const LOCALE_LABELS: Record<Locale, string> = {
  en: "English",
  ja: "日本語",
  "zh-CN": "简体中文",
};

export function normalizeLocale(value: unknown): Locale {
  if (typeof value !== "string") return DEFAULT_LOCALE;
  const normalized = value.trim();
  if (normalized === "zh" || normalized.toLowerCase() === "zh-cn") return "zh-CN";
  return SUPPORTED_LOCALES.includes(normalized as Locale)
    ? (normalized as Locale)
    : DEFAULT_LOCALE;
}

export function isSupportedLocale(value: unknown): value is Locale {
  return normalizeLocale(value) === value;
}
