"use client";

import { AtSign, CalendarClock, Ellipsis, SquareSlash } from "lucide-react";
import { useRef } from "react";

import { SkillsIcon } from "@/components/icons/emblems";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useT } from "@/lib/i18n";

/** Secondary shortcuts collapse by composer width, including narrow desktop panes. */
export function ComposerMoreMenu({
  onCommand,
  onMention,
  onSkill,
  onSchedule,
  disabled,
}: {
  onCommand: () => void;
  onMention?: () => void;
  onSkill?: () => void;
  onSchedule?: () => void;
  disabled?: boolean;
}) {
  const t = useT();
  const selectedAction = useRef(false);
  const select = (action: () => void) => {
    selectedAction.current = true;
    action();
  };
  return (
    <DropdownMenu onOpenChange={(open) => { if (open) selectedAction.current = false; }}>
      <DropdownMenuTrigger
        render={
          <button
            type="button"
            aria-label={t("More")}
            title={t("More")}
            disabled={disabled}
            className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-40 @min-[480px]/composer:hidden"
          >
            <Ellipsis className="size-5" aria-hidden="true" />
          </button>
        }
      />
      {/* Each action focuses the editor (or opens the schedule dialog). */}
      <DropdownMenuContent side="top" align="start" className="w-56" finalFocus={() => !selectedAction.current}>
        <DropdownMenuItem className="min-h-11 gap-3 px-3" onClick={() => select(onCommand)}>
          <SquareSlash className="size-4" aria-hidden="true" />
          {t("Commands")}
        </DropdownMenuItem>
        {onMention ? (
          <DropdownMenuItem className="min-h-11 gap-3 px-3" onClick={() => select(onMention)}>
            <AtSign className="size-4" aria-hidden="true" />
            {t("Mention an agent")}
          </DropdownMenuItem>
        ) : null}
        {onSkill ? (
          <DropdownMenuItem className="min-h-11 gap-3 px-3" onClick={() => select(onSkill)}>
            <SkillsIcon className="size-4" aria-hidden="true" />
            {t("Use a skill")}
          </DropdownMenuItem>
        ) : null}
        {onSchedule ? (
          <DropdownMenuItem className="min-h-11 gap-3 px-3" onClick={() => select(onSchedule)}>
            <CalendarClock className="size-4" aria-hidden="true" />
            {t("Schedule a task")}
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
