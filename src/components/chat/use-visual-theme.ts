"use client";

import * as React from "react";
import { useIsDarkTheme } from "@/hooks/use-dark-theme";

/** Offer the app's action palette to opaque HTML frames without a DOM bridge. */
export function useVisualThemeCss() {
  const dark = useIsDarkTheme();
  // Callers wait for these tokens before mounting a frame, avoiding a second
  // srcDoc navigation while its first document is still loading.
  const [css, setCss] = React.useState<string>();
  React.useEffect(() => {
    const theme = getComputedStyle(document.documentElement);
    const tokens = ["--button-primary-background", "--button-primary-foreground", "--button-primary-start", "--button-primary-end"];
    const values = tokens.flatMap((token) => {
      const value = theme.getPropertyValue(token).trim();
      return value ? [`${token}:${value}`] : [];
    });
    setCss(`:root{${values.join(";")}}`);
  }, [dark]);
  return css;
}
