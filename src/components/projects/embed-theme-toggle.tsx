"use client";

import * as React from "react";
import { Moon } from "lucide-react";

import { useIsDarkTheme } from "@/hooks/use-dark-theme";
import { useT } from "@/lib/i18n";
import type { EmbedScheme } from "@/lib/projects/embed-theme";
import { cn } from "@/lib/utils";

/** The app's own scheme — the Tailwind `.dark` class on `<html>` — read on the
 * first client render, so an embed asks for its document once, in the right
 * scheme, instead of loading light and reloading dark. */
export function useAppScheme(): EmbedScheme {
  return useIsDarkTheme() ? "dark" : "light";
}

/** What an embed on a fixed sheet follows: paper is always white. */
export const PAPER_SCHEME: EmbedScheme = "light";

/**
 * An embed's scheme: the one someone chose (`?theme=` on its line), else the
 * page's. A writer's toggle is written into the page for everyone (`onChange`);
 * a reader's changes only their view, like dragging the card's height.
 */
export function useEmbedScheme(
  stored: EmbedScheme | null,
  pageScheme: EmbedScheme,
  onChange?: (scheme: EmbedScheme) => void,
) {
  const [local, setLocal] = React.useState<EmbedScheme | null>(null);
  // The page re-read with a (possibly new) stored scheme: it wins over the
  // toggle that led to it.
  const lastStored = React.useRef(stored);
  React.useEffect(() => {
    if (lastStored.current === stored) return;
    lastStored.current = stored;
    setLocal(null);
  }, [stored]);
  const scheme = local ?? stored ?? pageScheme;
  const toggle = React.useCallback(() => {
    const next: EmbedScheme = scheme === "dark" ? "light" : "dark";
    setLocal(next);
    onChange?.(next);
  }, [scheme, onChange]);
  return { scheme, toggle };
}

export type EmbedSchemeControl = ReturnType<typeof useEmbedScheme>;

/** The embed toolbar's dark-mode switch. */
export function EmbedThemeToggle({ control }: { control: EmbedSchemeControl }): React.ReactElement {
  const t = useT();
  const dark = control.scheme === "dark";
  return (
    <button
      type="button"
      aria-pressed={dark}
      onClick={control.toggle}
      className={cn(
        "flex items-center gap-1 rounded px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground",
        dark && "bg-muted text-foreground",
      )}
    >
      <Moon className={cn("size-3.5", dark && "fill-current")} />
      {t("Dark mode")}
    </button>
  );
}
