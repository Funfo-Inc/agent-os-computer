import type { Locale } from "@/lib/i18n/locales";

/**
 * The plain rules behind the welcome screen's two boxes: what to show when
 * macOS gives nothing, which of the app's languages a macOS language maps to,
 * and the address made from the Mac's name. No I/O here, so the tests run them
 * directly; `host-identity.ts` does the reading.
 */

/** What the Mac says about itself, as read. Any value may be missing or empty. */
export type RawHostIdentity = {
  computerName?: unknown;
  fullName?: unknown;
  shortName?: unknown;
  language?: unknown;
};

export type HostIdentity = {
  /** The Mac's name, e.g. "Wei's MacBook Pro". "My Mac" when macOS gives none. */
  computerName: string;
  /** The person's name: their full name, else their short name, else empty (the box must then be filled). */
  personName: string;
  /** The macOS account's short name, e.g. "wei". May be empty. */
  shortName: string;
  locale: Locale;
};

export const FALLBACK_COMPUTER_NAME = "My Mac";
export const FALLBACK_SLUG = "mac";
/** The same limits the account and agent computer forms use. */
export const PERSON_NAME_MAX = 48;
export const COMPUTER_NAME_MAX = 64;

function clean(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value.replace(/\s+/g, " ").trim().slice(0, max).trim();
}

/** `en`, `ja` or `zh-CN` for a macOS language such as "ja-JP" or "zh-Hans-CN"; `en` for anything else. */
export function localeFromHostLanguage(language: unknown): Locale {
  const tag = typeof language === "string" ? language.trim().toLowerCase().replace(/_/g, "-") : "";
  if (tag === "ja" || tag.startsWith("ja-")) return "ja";
  if (tag === "zh" || tag.startsWith("zh-")) return "zh-CN";
  return "en";
}

/**
 * The first language in what `defaults read -g AppleLanguages` prints:
 *
 *   (
 *       "en-JP",
 *       "ja-JP"
 *   )
 */
export function firstAppleLanguage(output: string): string {
  return /[A-Za-z]{2,3}(?:[-_][A-Za-z0-9]+)*/.exec(output)?.[0] ?? "";
}

export function resolveHostIdentity(raw: RawHostIdentity | null | undefined): HostIdentity {
  const shortName = clean(raw?.shortName, PERSON_NAME_MAX);
  return {
    computerName: clean(raw?.computerName, COMPUTER_NAME_MAX) || FALLBACK_COMPUTER_NAME,
    personName: clean(raw?.fullName, PERSON_NAME_MAX) || shortName,
    shortName,
    locale: localeFromHostLanguage(raw?.language),
  };
}

/** Tidy a name a person typed. Empty when nothing is left. */
export function cleanPersonName(value: unknown): string {
  return clean(value, PERSON_NAME_MAX);
}

/** Tidy a Mac name a person typed, with "My Mac" when nothing is left. */
export function cleanComputerName(value: unknown): string {
  return clean(value, COMPUTER_NAME_MAX) || FALLBACK_COMPUTER_NAME;
}

/**
 * The agent computer's address (the slug in the URL), made from its name once
 * and never changed afterwards: "Wei's MacBook Pro" gives `weis-macbook-pro`.
 * A name with nothing usable in it ("書斎のMac" keeps `mac`; "書斎" keeps
 * nothing) gives `mac`, and so does one that `isTaken` says is another page's
 * address (`app`, `settings`, ...).
 */
export function slugFromComputerName(name: string, isTaken: (slug: string) => boolean = () => false): string {
  const slug = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/['\u2018\u2019`]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24)
    .replace(/-+$/g, "");
  if (slug.length < 2 || isTaken(slug)) return FALLBACK_SLUG;
  return slug;
}
