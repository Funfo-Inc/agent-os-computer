"use client";

import * as React from "react";
import { Combobox } from "@base-ui/react/combobox";
import { Check, ChevronDown, Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/** "America/New_York" reads as "America/New York". */
export const timeZoneLabel = (zone: string) => zone.replaceAll("_", " ");

/** Every zone the browser knows, plus UTC, the browser's own zone and the current value. */
export function timeZoneOptions(current: string, browserZone: string, known: readonly string[]): string[] {
  return [...new Set(["UTC", browserZone, current, ...known])].filter(Boolean).sort();
}

/**
 * The app's own time zone picker, in place of the browser's select: a button
 * that opens a list you can search by typing ("tokyo", "new york").
 */
export function TimeZoneSelect({ value, onValueChange, disabled, labelledBy, className }: {
  value: string;
  onValueChange: (zone: string) => void;
  disabled?: boolean;
  /** Id of the visible "Time zone" label. */
  labelledBy?: string;
  className?: string;
}) {
  const t = useT();
  // Intl.supportedValuesOf differs between the server and the browser, so the
  // full list is only read after mount.
  const [zones, setZones] = React.useState<string[]>([value]);
  React.useEffect(() => {
    const browserZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const known = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [];
    setZones(timeZoneOptions(value, browserZone, known));
  }, [value]);

  return (
    <Combobox.Root items={zones} value={value} disabled={disabled} itemToStringLabel={timeZoneLabel} autoHighlight
      onValueChange={(zone) => { if (typeof zone === "string" && zone) onValueChange(zone); }}>
      <Combobox.Trigger aria-labelledby={labelledBy} render={
        <Button type="button" variant="outline" disabled={disabled}
          className={cn("h-9 w-full justify-between gap-4 font-normal", className)} />
      }>
        <span className="truncate"><Combobox.Value>{(zone: string | null) => timeZoneLabel(zone ?? value)}</Combobox.Value></span>
        <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
      </Combobox.Trigger>
      <Combobox.Portal>
        <Combobox.Positioner align="start" sideOffset={4} className="isolate z-50 outline-none">
          <Combobox.Popup aria-label={t("Time zone")}
            className="w-(--anchor-width) min-w-56 max-w-[calc(100vw-2rem)] origin-(--transform-origin) overflow-hidden rounded-lg bg-popover text-popover-foreground shadow-md ring-1 ring-foreground/10 duration-100 outline-none data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95">
            <div className="flex items-center gap-2 border-b px-3">
              <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <Combobox.Input placeholder={t("Search time zones")}
                className="h-9 w-full min-w-0 bg-transparent text-sm outline-none placeholder:text-muted-foreground" />
            </div>
            <Combobox.Empty className="px-3 py-2 text-sm text-muted-foreground empty:hidden">{t("No matching time zone.")}</Combobox.Empty>
            <Combobox.List className="max-h-[min(18rem,calc(var(--available-height)-3rem))] overflow-y-auto overscroll-contain p-1 empty:hidden">
              {(zone: string) => (
                <Combobox.Item key={zone} value={zone}
                  className="relative flex cursor-default items-center rounded-md py-1.5 pr-8 pl-2 text-sm outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground">
                  <span className="truncate">{timeZoneLabel(zone)}</span>
                  <Combobox.ItemIndicator className="pointer-events-none absolute right-2 flex items-center">
                    <Check className="size-4" />
                  </Combobox.ItemIndicator>
                </Combobox.Item>
              )}
            </Combobox.List>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  );
}
