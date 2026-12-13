"use client";

import { PanelRightClose, PanelRightOpen } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useT } from "@/lib/i18n";

/** Paired actions for moving the same conversation between page and panel. */
export function DiscussionPanelButton({ open = false, onClick, disabled }: {
  open?: boolean;
  onClick: () => void;
  disabled?: boolean;
}) {
  const t = useT();
  const Icon = open ? PanelRightClose : PanelRightOpen;
  const label = open ? t("Back to page") : t("Open chat");
  const button = (
    <button type="button" onClick={onClick} disabled={disabled}
      onPointerDown={(event) => event.stopPropagation()}
      aria-label={label}
      aria-expanded={open}
      className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50 [@media(pointer:coarse)]:size-11">
      <Icon aria-hidden className="size-4 shrink-0" />
    </button>
  );
  return (
    <Tooltip>
      <TooltipTrigger render={button} />
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  );
}
