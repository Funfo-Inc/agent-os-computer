/**
 * Light or dark for the app.
 *
 * Each person picks System, Light or Dark (Settings → Account, or the account
 * menu). The choice is kept on the device, in localStorage, so a phone and a
 * laptop can differ, and the script below can read it before the first paint.
 * System follows the device's own setting and is what nobody has chosen yet.
 *
 * Dark is the Tailwind `.dark` class on <html> (`@custom-variant dark` in
 * globals.css). Two things set it: `themeScript()`, inlined in the root layout's
 * <head> so a dark page never paints light first, and `ThemeProvider`, which
 * keeps it right afterwards (a new choice, the device switching, another tab,
 * client navigation onto a page that stays light).
 *
 * Pages made for people outside the app stay light whatever the visitor chose:
 * the landing page, the legal pages, a partner's embed, a published page and a
 * shared file. They have a design of their own, and some are someone else's.
 */

export const THEME_PREFERENCES = ["system", "light", "dark"] as const;
export type ThemePreference = (typeof THEME_PREFERENCES)[number];

/** What a device that never chose has. */
export const DEFAULT_THEME_PREFERENCE: ThemePreference = "system";

/** The localStorage key the choice lives under, per device. */
export const THEME_STORAGE_KEY = "agent-os:theme";

/** 5% steps. Keep every stop a browser may already have stored (90, 100, 115, 130). */
export const FONT_SIZES = [90, 95, 100, 105, 110, 115, 120, 125, 130] as const;
export type FontSize = (typeof FONT_SIZES)[number];
export const DEFAULT_FONT_SIZE: FontSize = 100;
export const FONT_SIZE_STORAGE_KEY = "agent-os:font-size";
const FONT_SCALE_PROPERTY = "--agent-os-font-scale";

export function parseFontSize(raw: string | null): FontSize {
  return FONT_SIZES.find((size) => size === Number(raw)) ?? DEFAULT_FONT_SIZE;
}

export function applyFontSizeToDocument(size: FontSize, pathname: string, root = document.documentElement) {
  if (isLightOnlyPath(pathname) || size === DEFAULT_FONT_SIZE) {
    root.style.removeProperty(FONT_SCALE_PROPERTY);
  } else {
    root.style.setProperty(FONT_SCALE_PROPERTY, String(size / 100));
  }
}

export const DARK_SCHEME_QUERY = "(prefers-color-scheme: dark)";

export function parseThemePreference(raw: unknown): ThemePreference {
  return raw === "light" || raw === "dark" || raw === "system" ? raw : DEFAULT_THEME_PREFERENCE;
}

/**
 * The pages that stay light besides the landing page (`/`): `/privacy`,
 * `/terms`, a partner embed (`/embed/…`), a published page or the fixture
 * pages (`/p/…`, the fixtures switch themselves), and shared files and TikTok
 * post links (`/app/files/…`, `/app/tiktok/…`). `/app` itself enters the app.
 * The inline script tests the same source.
 */
const LIGHT_ONLY_PATH = /^\/(?:privacy|terms|embed|p|app\/files|app\/tiktok)(?:\/|$)/;

export function isLightOnlyPath(pathname: string): boolean {
  return pathname === "/" || LIGHT_ONLY_PATH.test(pathname);
}

/** Whether a page shows dark, from the choice and the device's own setting. */
export function resolvesDark(preference: ThemePreference, systemDark: boolean, pathname: string): boolean {
  if (isLightOnlyPath(pathname)) return false;
  return preference === "dark" || (preference === "system" && systemDark);
}

/**
 * Puts <html> in the scheme: the `dark` class and `color-scheme`, which turns
 * the browser's own parts (scrollbars, form controls, the canvas behind the
 * page) dark too.
 */
export function applyThemeToDocument(dark: boolean, root: HTMLElement = document.documentElement): void {
  root.classList.toggle("dark", dark);
  root.style.colorScheme = dark ? "dark" : "light";
}

/**
 * The script the root layout puts in <head>. It runs before the body is
 * parsed, so the first paint is already in the right scheme. It repeats
 * `resolvesDark` in plain ES5, since it is inlined as text, and fails quietly:
 * with localStorage blocked the device's own setting decides.
 */
export function themeScript(): string {
  const json = JSON.stringify;
  return [
    "(function(){try{",
    "var p=location.pathname;",
    `var fixed=p==="/"||new RegExp(${json(LIGHT_ONLY_PATH.source)}).test(p);`,
    "var r=document.documentElement;",
    `if(!fixed){try{var s=Number(localStorage.getItem(${json(FONT_SIZE_STORAGE_KEY)}));`,
    `if(s!==${DEFAULT_FONT_SIZE}&&${json(FONT_SIZES)}.indexOf(s)>=0)r.style.setProperty(${json(FONT_SCALE_PROPERTY)},String(s/100))}catch(e){}}`,
    `var c=null;try{c=localStorage.getItem(${json(THEME_STORAGE_KEY)})}catch(e){}`,
    `if(c!=="light"&&c!=="dark"&&c!=="system")c=${json(DEFAULT_THEME_PREFERENCE)};`,
    `var d=!fixed&&(c==="dark"||(c==="system"&&window.matchMedia(${json(DARK_SCHEME_QUERY)}).matches));`,
    "if(d)r.classList.add(\"dark\");r.style.colorScheme=d?\"dark\":\"light\"",
    "}catch(e){}})();",
  ].join("");
}
