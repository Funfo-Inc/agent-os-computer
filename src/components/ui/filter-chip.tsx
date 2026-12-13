import * as React from "react";

import { cn } from "@/lib/utils";

/**
 * One choice in a row of list filters ("All 147", "My agents 28"): a quiet
 * pill, tinted when it is the one in effect. The Organization view's tabs
 * share it, so its lists are filtered with the same control.
 */
export function FilterChip({
  active,
  count,
  icon,
  className,
  children,
  ...props
}: Omit<React.ComponentProps<"button">, "type"> & {
  active: boolean;
  /** How many rows the choice holds, shown after the label. */
  count?: number;
  icon?: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        active
          ? "border-foreground/20 bg-foreground/10 text-foreground"
          : "border-transparent text-muted-foreground hover:bg-muted hover:text-foreground",
        className,
      )}
      {...props}
    >
      {icon}
      {children}
      {typeof count === "number" ? (
        <span className="text-[10px] tabular-nums text-muted-foreground/70">{count}</span>
      ) : null}
    </button>
  );
}
