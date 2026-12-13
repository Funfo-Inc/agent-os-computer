"use client";

import { SquareSlash } from "lucide-react";

import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/** Opens the editor’s command and file menu at the current caret. */

export type AgentOsSlashCommand = {
  /**
   * Stable id that doubles as the command's name: rendered verbatim after
   * the `/` in the menu and never localized (command names read like CLI
   * verbs across locales; only the description translates).
   */
  id: string;
  /**
   * Localized description next to the command name in the picker, and in
   * the selected command's detail popover.
   */
  description: string;
  /** Insert the command's predefined prompt into the composer (never sends). */
  run?: () => void;
  /**
   * Text that picking the command writes into the draft at the caret, in place
   * of `run`: Claude Code's own commands go out as typed (`/deep-research `).
   */
  insertText?: string;
  /** What the command takes after its name ("[target]"), shown beside it. */
  argumentHint?: string | null;
  /**
   * Where the command comes from, when it is not one of Agent OS's own: the
   * menu says so on its row, and lists it after Agent OS's commands.
   */
  source?: "claude-code";
  /**
   * Offered only when the `/` starts the message: a Claude Code command is
   * one only at the very start, as in Claude Code itself.
   */
  atStartOnly?: boolean;
};

export function AgentOsSlashCommandButton({
  onOpen,
  disabled,
  className,
}: {
  /** Insert "/" at the caret and open the editor’s slash menu. */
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
            data-testid="agent-os-slash-command-button"
            data-slot="agent-os-slash-command-button"
            disabled={disabled}
            aria-label={t("Commands")}
            onClick={onOpen}
            className={cn(
              "agent-os-copilot-slash-button inline-flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-40",
              className,
            )}
          >
            <SquareSlash className="size-4" aria-hidden />
          </button>
        }
      />
      <TooltipContent side="top" sideOffset={6}>
        {t("Commands")}
      </TooltipContent>
    </Tooltip>
  );
}
