"use client";

import * as React from "react";
import { Laptop, SquareArrowOutUpRight } from "lucide-react";

import {
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/**
 * "Your Macs" in the computer menu of Agent OS Cloud in a browser: the
 * person's Macs that can be used from other devices
 * (docs/plans/mac-remote-access.md, step 3). A Mac opens at its own address
 * in a new tab, where the Mac asks to approve a browser it doesn't know.
 *
 * Not drawn when there are none, or in the Mac app (its menu has This Mac).
 */

export type YourMac = { id: string; name: string; address: string; online: boolean };

/** Read when the menu opens; nothing until then. */
export function useYourMacs(enabled: boolean): YourMac[] {
  const [macs, setMacs] = React.useState<YourMac[]>([]);
  React.useEffect(() => {
    if (!enabled) return;
    let current = true;
    fetch("/api/me/macs", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((answer: { macs?: YourMac[] } | null) => {
        if (current && Array.isArray(answer?.macs)) setMacs(answer.macs.filter(isMac));
      })
      .catch(() => null);
    return () => { current = false; };
  }, [enabled]);
  return macs;
}

function isMac(value: unknown): value is YourMac {
  const mac = value as YourMac | null;
  return typeof mac?.id === "string" && typeof mac.name === "string" && typeof mac.online === "boolean"
    && typeof mac.address === "string" && /^https:\/\/mac-[a-z0-9]+\.[a-z0-9.-]+$/.test(mac.address);
}

export function YourMacsGroup({ macs, sectionLabel }: { macs: YourMac[]; sectionLabel: string }) {
  const t = useT();
  if (!macs.length) return null;
  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuGroup>
        <DropdownMenuLabel className={sectionLabel}>
          <Laptop className="size-3.5" />
          {t("Your Macs")}
        </DropdownMenuLabel>
        {macs.map((mac) => (
          <DropdownMenuItem
            key={mac.id}
            // An offline Mac's address answers nothing but an error page.
            disabled={!mac.online}
            onClick={() => window.open(mac.address, "_blank", "noopener,noreferrer")}
            title={mac.online ? undefined : t("The Mac is asleep, or Agent OS isn't open on it.")}
            className="flex items-center gap-2"
          >
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm">{mac.name}</div>
              <div className="flex min-w-0 items-center gap-1 text-[10px] text-muted-foreground">
                <span aria-hidden className={cn("size-1.5 rounded-full", mac.online ? "bg-emerald-500" : "bg-slate-400")} />
                {mac.online ? t("Online") : t("Offline")}
              </div>
            </div>
            {mac.online ? <SquareArrowOutUpRight aria-label={t("Opens in a new tab")} className="size-3.5 shrink-0 text-muted-foreground" /> : null}
          </DropdownMenuItem>
        ))}
      </DropdownMenuGroup>
    </>
  );
}
