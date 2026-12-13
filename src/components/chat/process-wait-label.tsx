"use client";

import { WaitingIcon } from "@/components/icons/emblems";
import { useT } from "@/lib/i18n";
import { codingCliPickerForAgent } from "@/lib/models/coding-cli-options";
import { cn } from "@/lib/utils";

/** The tooltip identifies which tool or command is still running. */
export function ProcessWaitLabel({ toolNames, className }: {
  toolNames?: readonly string[] | null;
  className?: string;
}) {
  const t = useT();
  const picker = codingCliPickerForAgent({ tool_names: toolNames });
  const detail = picker
    ? t("{tool} is working in the background", { tool: picker.name })
    : t("A command is running in the background");
  return (
    <span
      title={detail}
      aria-label={detail}
      className={cn("inline-flex min-w-0 max-w-full items-center gap-1 text-[11px] text-muted-foreground", className)}
    >
      <WaitingIcon aria-hidden="true" className="size-3! shrink-0" />
      <span className="truncate">{t("Working in the background")}</span>
    </span>
  );
}
