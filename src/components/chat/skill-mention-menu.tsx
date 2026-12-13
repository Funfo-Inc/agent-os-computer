"use client";

import { SkillsIcon } from "@/components/icons/emblems";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/** Opens the editor's caret menu with the skills of the agent in this chat. */
export function AgentOsSkillMentionButton({
  onOpen,
  disabled,
  className,
}: {
  /** Insert "$" at the caret and open the skill menu. */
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
            data-testid="agent-os-skill-mention-button"
            data-slot="agent-os-skill-mention-button"
            disabled={disabled}
            aria-label={t("Use a skill")}
            onClick={onOpen}
            className={cn(
              "agent-os-copilot-skill-button inline-flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-40",
              className,
            )}
          >
            <SkillsIcon className="size-4" aria-hidden />
          </button>
        }
      />
      <TooltipContent side="top" sideOffset={6}>
        {t("Use a skill")}
      </TooltipContent>
    </Tooltip>
  );
}
