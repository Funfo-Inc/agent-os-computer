"use client";

import { X } from "lucide-react";
import { ComposerReferenceLabel } from "./composer-reference-label";
import { useT } from "@/lib/i18n";

export type ComposerTemplate = {
  /** Slash-command id — shown verbatim on the chip (never localized). */
  id: string;
  /** The canned prompt revealed on request from the detail popover. */
  body: string;
  description?: string;
};

export function ComposerTemplateChip({
  template,
  onRemove,
}: {
  template: ComposerTemplate;
  onRemove: () => void;
}) {
  const t = useT();
  return (
    <div
      className="flex min-w-0 items-center gap-1 px-3 pt-3 pb-0.5"
      data-testid="agent-os-composer-template-chip"
    >
      <ComposerReferenceLabel
        key={template.id}
        kind="command"
        id={template.id}
        label={template.id}
        description={template.description}
        body={template.body}
      />
      <button
        type="button"
        aria-label={t("Remove the command")}
        title={t("Remove the command")}
        onClick={onRemove}
        className="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        <X aria-hidden className="size-3" />
      </button>
    </div>
  );
}
