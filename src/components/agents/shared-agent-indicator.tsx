"use client";

import { Users } from "lucide-react";

import { useT } from "@/lib/i18n";

/** One sharing marker for agent lists, with optional context in the tooltip. */
export function SharedAgentIndicator({ description }: { description?: string }) {
  const t = useT();
  const label = t("Shared agent");

  return (
    <span
      role="img"
      aria-label={label}
      title={description ? `${label} · ${description}` : label}
      className="inline-flex shrink-0 items-center text-muted-foreground/70"
    >
      <Users aria-hidden="true" className="size-3.5!" />
    </span>
  );
}
