"use client";

import type { ComponentType, SVGProps } from "react";
import { ChevronDown, X } from "lucide-react";

import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export type ComposerPromptPreview = {
  /** Full starter prompt carried with the user's text on send. */
  prompt: string;
  title: string;
  summary: string;
  icon?: ComponentType<SVGProps<SVGSVGElement>>;
  /** Summary blocks keep the agent's full instructions out of the composer. */
  display?: "summary" | "expandable";
};

/** The starter is a removable pin; the text input below always stays editable. */
export function ComposerPromptCard({ preview, expanded, onToggle, onRemove }: {
  preview: ComposerPromptPreview;
  expanded: boolean;
  onToggle: () => void;
  onRemove: () => void;
}) {
  const t = useT();
  const Icon = preview.icon;
  const summaryOnly = preview.display === "summary";
  return (
    <div className="flex min-w-0 flex-col gap-1.5 px-2 pt-2 pb-1">
      <div className={cn(
        "flex min-w-0 gap-1",
        summaryOnly ? "items-start rounded-lg border border-border/60 bg-muted/40 p-2.5" : "items-center",
      )}>
        {summaryOnly ? (
          <div className="flex min-w-0 flex-1 gap-2">
            {Icon && <Icon aria-hidden className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />}
            <div className="min-w-0 space-y-1">
              <p className="text-xs font-medium">{preview.title}</p>
              <p className="text-xs leading-relaxed text-muted-foreground">{preview.summary}</p>
            </div>
          </div>
        ) : <button
          type="button"
          onClick={onToggle}
          aria-expanded={expanded}
          aria-label={expanded ? t("Collapse prompt") : t("Show prompt")}
          title={preview.summary}
          className="inline-flex min-w-0 items-center gap-1.5 rounded-md border border-border/60 bg-muted/50 px-2 py-1 text-xs font-medium transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          {Icon && <Icon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />}
          <span className="truncate">{preview.title}</span>
          <ChevronDown aria-hidden className={cn("size-3 shrink-0 text-muted-foreground transition-transform", expanded && "rotate-180")} />
        </button>}
        <button
          type="button"
          onClick={onRemove}
          aria-label={t("Remove prompt")}
          title={t("Remove prompt")}
          className="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          <X aria-hidden className="size-3.5" />
        </button>
      </div>
      {!summaryOnly && expanded && <div className="max-h-28 overflow-y-auto border-l-2 border-border pl-2 text-xs leading-relaxed whitespace-pre-wrap text-muted-foreground">{preview.prompt}</div>}
    </div>
  );
}
