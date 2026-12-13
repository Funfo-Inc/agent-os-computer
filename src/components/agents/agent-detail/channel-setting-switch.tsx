"use client";

import { cn } from "@/lib/utils";

/**
 * The on/off switch of a connected channel's setting (the commands switch, LINE
 * groups). Labelled by the setting's title, which the caller renders.
 */
export function ChannelSettingSwitch({
  checked,
  labelledBy,
  disabled,
  onToggle,
}: {
  checked: boolean;
  /** Id of the element naming the setting. */
  labelledBy: string;
  disabled?: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-labelledby={labelledBy}
      disabled={disabled}
      onClick={onToggle}
      className={cn(
        "flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--button-primary-start)] focus-visible:ring-offset-2 disabled:opacity-50",
        !checked && "bg-muted-foreground/30",
      )}
      style={checked ? { background: "var(--button-primary-background)" } : undefined}
    >
      <span
        className={cn(
          "size-4 rounded-full bg-[var(--button-primary-foreground)] shadow-sm transition-transform",
          checked ? "translate-x-4" : "translate-x-0",
        )}
      />
    </button>
  );
}
