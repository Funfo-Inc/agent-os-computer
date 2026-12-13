"use client";

import * as React from "react";
import { X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useT } from "@/lib/i18n";
import type { ToolDisplayCopy } from "@/lib/tools/display-copy";

/** Hover/focus for a quick explanation; click/Enter/tap to keep it open. */
export function ToolDetails({ tool, trigger }: {
  tool: ToolDisplayCopy & { id: string };
  trigger: React.ReactElement;
}) {
  const t = useT();
  const [open, setOpen] = React.useState(false);
  const titleId = React.useId();
  const descriptionId = React.useId();

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip disabled={open}>
        <TooltipTrigger delay={300} render={<PopoverTrigger render={trigger} />} />
        <TooltipContent className="block max-w-[min(22rem,calc(100vw-2rem))] p-3 text-left leading-relaxed">
          <span className="mb-1 block font-medium">{tool.label}</span>
          <span className="block">{tool.description}</span>
          <code className="mt-2 block break-all text-[10px] opacity-70" translate="no">{tool.id}</code>
        </TooltipContent>
      </Tooltip>
      <PopoverContent
        align="start"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        className="max-h-[min(28rem,70vh)] w-[min(24rem,calc(100vw-2rem))] overflow-y-auto p-4"
      >
        <div className="flex items-start justify-between gap-3">
          <h3 id={titleId} className="min-w-0 break-words text-sm font-medium">{tool.label}</h3>
          <Button variant="ghost" size="icon-xs" aria-label={t("Close")} onClick={() => setOpen(false)}>
            <X className="size-3.5" />
          </Button>
        </div>
        <p id={descriptionId} className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed text-muted-foreground">
          {tool.description}
        </p>
        <div className="mt-4 border-t pt-3 text-xs text-muted-foreground">
          <span>{t("Tool ID")}</span>
          <code className="mt-1 block break-all text-[11px]" translate="no">{tool.id}</code>
        </div>
      </PopoverContent>
    </Popover>
  );
}
