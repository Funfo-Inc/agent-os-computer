"use client";

import * as React from "react";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { PAGE_FORMATS, readPageFormat, withPageFormat, type PageFormat } from "./page-format";
import { ProjectWriteConflict, usePageSave } from "./project-hooks";
import type { ProjectPage } from "./types";

export function PageFormatDialog({ page, onClose, refetch }: {
  page: ProjectPage;
  onClose: () => void;
  refetch: () => Promise<ProjectPage | null>;
}) {
  const t = useT();
  const [format, setFormat] = React.useState<PageFormat>(() => {
    const stored = readPageFormat(page.frontmatter);
    // Existing landscape documents keep rendering as saved. The picker now
    // offers portrait when their owner explicitly applies a new format.
    return stored === "a4-landscape" ? "a4" : stored;
  });
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const { save } = usePageSave(page.project_id, page.path);
  async function apply() {
    setSaving(true);
    setError(null);
    try {
      await save({ frontmatter: withPageFormat(page.frontmatter, format), body: page.body, expectedHash: page.hash });
      onClose();
    } catch (error) {
      if (error instanceof ProjectWriteConflict) {
        await refetch();
        setError(t("This page changed. Review the latest version, then apply the format again."));
      } else {
        setError(t("Could not save the page format. Try again."));
      }
    } finally {
      setSaving(false);
    }
  }
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !saving) onClose(); }}>
      <DialogContent className="max-h-[90dvh] max-w-[560px] grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden">
        <DialogHeader>
          <DialogTitle>{t("Page format")}</DialogTitle>
          <DialogDescription className="mt-1 text-sm">{t("Choose a shape for this page and its PDF export.")}</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 overflow-y-auto px-5 pb-5 pt-4">
          <div className="grid grid-cols-2 gap-3" role="group" aria-label={t("Page format")}>
            {PAGE_FORMATS.filter((preset) => preset.id !== "a4-landscape").map((preset) => (
              <button key={preset.id} type="button" aria-pressed={format === preset.id} disabled={saving}
                onClick={() => setFormat(preset.id)}
                className={cn("relative flex flex-col items-start gap-3 rounded-xl border p-4 text-left transition-colors focus-visible:outline-2 focus-visible:outline-primary", format === preset.id ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50")}>
                {format === preset.id && <Check className="absolute right-3 top-3 size-4 text-primary" />}
                <span className="flex h-14 items-center" aria-hidden="true">
                  <span className={cn("flex flex-col gap-1.5 rounded-[3px] border border-current p-2 text-muted-foreground/60 shadow-xs", preset.id === "continuous" ? "h-14 w-10 border-b-dashed" : "")}
                    style={preset.width ? { height: 56, aspectRatio: `${preset.width}/${preset.height}` } : undefined}>
                    <span className="mt-1 h-0.5 w-3/4 bg-current" /><span className="h-0.5 w-full bg-current" /><span className="h-0.5 w-2/3 bg-current" />
                  </span>
                </span>
                <span><span className="block text-sm font-medium">{t(preset.label)}</span><span className="mt-0.5 block text-xs text-muted-foreground">{t(preset.detail)}</span></span>
              </button>
            ))}
          </div>
          <p className="mt-4 text-xs leading-relaxed text-muted-foreground">{t("Long content continues onto additional pages. Edit as usual, then return to the page to check the layout.")}</p>
          <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{t("Embedded dashboards export their visible area. Tables become readable snapshots.")}</p>
          <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{t("Choose Save as PDF in the print dialog.")}</p>
          {error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="ghost" disabled={saving} onClick={onClose}>{t("Cancel")}</Button>
          <Button disabled={saving} onClick={() => void apply()}>{saving ? t("Saving…") : t("Apply format")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
