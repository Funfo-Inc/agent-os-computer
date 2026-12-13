"use client";

import * as React from "react";
import { Check, Monitor, Moon, Sun, type LucideIcon } from "lucide-react";

import {
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/components/ui/dropdown-menu";
import { useThemePreference } from "@/hooks/use-theme-preference";
import { useT } from "@/lib/i18n";
import { THEME_PREFERENCES, parseThemePreference, type ThemePreference } from "@/lib/theme";
import { cn } from "@/lib/utils";

/** English i18n keys and icons, in the order the choices are shown. */
const THEME_OPTIONS: Record<ThemePreference, { label: string; icon: LucideIcon }> = {
  system: { label: "System", icon: Monitor },
  light: { label: "Light", icon: Sun },
  dark: { label: "Dark", icon: Moon },
};

/** Settings → Account: three buttons, as the language picker beside it. */
export function ThemeSegmentedControl({ id }: { id?: string }) {
  const t = useT();
  const [preference, setPreference] = useThemePreference();
  return (
    <div
      id={id}
      role="radiogroup"
      aria-label={t("Theme")}
      className="grid grid-cols-3 gap-1 rounded-lg border border-input bg-muted/30 p-1 text-sm shadow-xs"
    >
      {THEME_PREFERENCES.map((option) => {
        const active = option === preference;
        const { label, icon: Icon } = THEME_OPTIONS[option];
        return (
          <button
            key={option}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => setPreference(option)}
            className={cn(
              "flex h-9 items-center justify-center gap-1.5 rounded-md px-2 text-sm font-medium outline-none transition-colors",
              "focus-visible:ring-3 focus-visible:ring-ring/40",
              active
                ? "bg-background text-foreground shadow-xs ring-1 ring-border"
                : "text-muted-foreground hover:bg-background/60 hover:text-foreground",
            )}
          >
            <Icon className="size-3.5 shrink-0" aria-hidden />
            <span className="truncate">{t(label)}</span>
            {active ? <Check className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden /> : null}
          </button>
        );
      })}
    </div>
  );
}

/** The account menu's Theme item, which opens the three choices beside it. */
export function ThemeMenuSub() {
  const t = useT();
  const [preference, setPreference] = useThemePreference();
  const CurrentIcon = THEME_OPTIONS[preference].icon;
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <CurrentIcon className="mr-2 size-4" aria-hidden />
        {t("Theme")}
        <span className="ml-auto pl-3 text-xs text-muted-foreground">{t(THEME_OPTIONS[preference].label)}</span>
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="min-w-36">
        <DropdownMenuRadioGroup value={preference} onValueChange={(value) => setPreference(parseThemePreference(value))}>
          {THEME_PREFERENCES.map((option) => {
            const { label, icon: Icon } = THEME_OPTIONS[option];
            return (
              <DropdownMenuRadioItem key={option} value={option} closeOnClick>
                <Icon className="mr-1 size-4" aria-hidden />
                {t(label)}
              </DropdownMenuRadioItem>
            );
          })}
        </DropdownMenuRadioGroup>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}
