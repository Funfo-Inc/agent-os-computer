"use client";

import * as React from "react";
import { usePathname } from "next/navigation";

import {
  readStoredFontSize,
  readStoredPreference,
  useFontSizePreference,
  useSystemDark,
  useThemePreference,
} from "@/hooks/use-theme-preference";
import {
  DARK_SCHEME_QUERY,
  applyFontSizeToDocument,
  applyThemeToDocument,
  isLightOnlyPath,
  resolvesDark,
} from "@/lib/theme";

/**
 * Keeps <html> in the right scheme after the first paint (`themeScript` in the
 * root layout handles that one): a new choice, the device switching between
 * light and dark, a choice made in another tab, and client navigation onto a
 * page that stays light. Renders nothing.
 */
export function ThemeSync() {
  const [preference] = useThemePreference();
  const [fontSize] = useFontSizePreference();
  const systemDark = useSystemDark(DARK_SCHEME_QUERY);
  const pathname = usePathname() ?? "/";
  const lastPathname = React.useRef<string | null>(null);

  React.useEffect(() => {
    applyFontSizeToDocument(readStoredFontSize(), pathname);
  }, [fontSize, pathname]);

  React.useEffect(() => {
    const previous = lastPathname.current;
    lastPathname.current = pathname;
    // A page that stays light was set light before it painted, and the
    // fixture pages under /p/ switch dark on and off themselves. Touch one
    // only when arriving from the app, which may have left the page dark.
    if (isLightOnlyPath(pathname) && (previous === null || isLightOnlyPath(previous))) return;
    // Read the choice and the device now rather than trusting the render:
    // during hydration both hooks report their server values (System, not
    // dark), and acting on those would flip the page for a frame.
    const dark = resolvesDark(readStoredPreference(), window.matchMedia(DARK_SCHEME_QUERY).matches, pathname);
    const root = document.documentElement;
    if (root.classList.contains("dark") === dark && root.style.colorScheme) return;
    withoutTransitions(() => applyThemeToDocument(dark, root));
  }, [preference, systemDark, pathname]);

  return null;
}

/**
 * Switches in one step. Without this every `transition-colors` element would
 * fade on its own clock and the page would ripple from light to dark.
 */
function withoutTransitions(change: () => void) {
  const style = document.createElement("style");
  style.textContent = "*,*::before,*::after{transition:none!important}";
  document.head.appendChild(style);
  change();
  // Make the browser apply the new colours while transitions are off.
  void window.getComputedStyle(document.body).backgroundColor;
  requestAnimationFrame(() => requestAnimationFrame(() => style.remove()));
}
