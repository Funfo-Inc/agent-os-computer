"use client";

import { AtSign } from "lucide-react";

import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/** Opens the editor’s caret menu with the current agent roster. */
export function AgentOsAgentMentionButton({
  onOpen,
  disabled,
  className,
}: {
  /** Insert "@" at the caret and open the mention menu. */
  onOpen: () => void;
  disabled?: boolean;
  className?: string;
}) {
  const t = useT();
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            data-testid="agent-os-agent-mention-button"
            data-slot="agent-os-agent-mention-button"
            disabled={disabled}
            aria-label={t("Mention an agent")}
            onClick={onOpen}
            className={cn(
              "agent-os-copilot-mention-button inline-flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-40",
              className,
            )}
          >
            <AtSign className="size-4" aria-hidden />
          </button>
        }
      />
      <TooltipContent side="top" sideOffset={6}>
        {t("Mention an agent")}
      </TooltipContent>
    </Tooltip>
  );
}
