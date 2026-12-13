"use client";

import type { SendShortcut } from "@/lib/chat/send-shortcut";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/** Lives in the existing + popup so the send action keeps its full space. */
export function SendShortcutSetting({
  shortcut,
  onChange,
  modifierLabel,
}: {
  shortcut: SendShortcut;
  onChange: (shortcut: SendShortcut) => void;
  modifierLabel: string;
}) {
  const t = useT();
  return (
    <div
      role="group"
      aria-label={t("Send with")}
      className="flex min-w-0 items-center justify-between gap-2 px-2 py-1.5"
    >
      <span aria-hidden className="text-xs text-muted-foreground">{t("Send with")}</span>
      <div className="flex shrink-0 rounded-md bg-muted p-0.5">
        {([
          { value: "enter", label: "Enter" },
          { value: "mod-enter", label: modifierLabel },
        ] satisfies { value: SendShortcut; label: string }[]).map(({ value, label }) => (
          <button
            key={value}
            type="button"
            aria-pressed={shortcut === value}
            onClick={() => onChange(value)}
            className={cn(
              "cursor-pointer rounded px-2 py-1 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
              shortcut === value
                ? "bg-background text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}
