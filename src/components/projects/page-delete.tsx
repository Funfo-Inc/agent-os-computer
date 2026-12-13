"use client";

import { Download, MoreHorizontal, Trash2 } from "lucide-react";
import * as React from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuCheckboxItem,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import type { PageVisibility } from "./page-format";

/**
 * Deleting a page, wherever a page is shown: on its card in the Pages listing,
 * and in the header of the page itself. Shared so the two say the same thing
 * and warn about the same consequence — the listing used to be the only place
 * that could delete, which meant opening a page was a dead end for it.
 *
 * Both pieces are presentational: the caller owns `useDeletePage` and decides
 * what happens after (the listing stays put, the page navigates away).
 */

/** Confirm-and-delete for a page — deleting breaks links from other pages, so
 * it is a real dialog rather than a two-click chip. */
export function DeletePageDialog({
  label,
  open,
  onOpenChange,
  onDelete,
  deleting,
}: {
  label: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDelete: () => void;
  deleting: boolean;
}): React.ReactElement {
  const t = useT();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("Delete {name}?", { name: label })}</DialogTitle>
        </DialogHeader>
        <p className="px-5 py-3 text-sm text-muted-foreground">
          {t("This permanently deletes the page. Links to it from other pages will break.")}
        </p>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t("Cancel")}
          </Button>
          <Button variant="destructive" onClick={onDelete} disabled={deleting}>
            {deleting ? t("Deleting…") : t("Delete page")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The ⋯ menu on a page card/row, and in the open page's own header. On a card
 * it is rendered above the click overlay, so it keeps its own pointer events. */
export function PageMenu({
  className,
  onDelete,
  onExportPdf,
  onDownloadHtml,
  exporting = null,
  visibility,
  pin,
}: {
  className?: string;
  onDelete?: () => void;
  onExportPdf?: () => void;
  onDownloadHtml?: () => void;
  exporting?: "pdf" | "html" | null;
  /** Page display settings are offered only by hosts with a loaded, writable page. */
  visibility?: {
    value: PageVisibility;
    saving: boolean;
    onChange: (setting: keyof PageVisibility, checked: boolean) => void;
  };
  /** Whether agents get this page on every turn. `locked` for the intro, which always is. */
  pin?: {
    checked: boolean;
    locked: boolean;
    onChange: (checked: boolean) => void;
  };
}): React.ReactElement {
  const t = useT();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={cn(
          "rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
          className,
        )}
        aria-label={t("Page actions")}
      >
        <MoreHorizontal className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60 max-w-[calc(100vw-2rem)]">
        {(visibility || pin) && <>
          {visibility && <DropdownMenuCheckboxItem checked={visibility.value.metadata} disabled={visibility.saving || Boolean(exporting)}
            onCheckedChange={(checked) => visibility.onChange("metadata", checked)}>
            {t("Show metadata")}
          </DropdownMenuCheckboxItem>}
          {pin && (
            <DropdownMenuCheckboxItem
              checked={pin.checked}
              disabled={pin.locked || visibility?.saving || Boolean(exporting)}
              title={pin.locked ? t("The project's intro is always pinned.") : t("Agents on this project get this page's text on every turn in its discussions.")}
              onCheckedChange={(checked) => pin.onChange(checked)}
            >
              {t("Pin for agents")}
            </DropdownMenuCheckboxItem>
          )}
          {(onExportPdf || onDownloadHtml || onDelete) && <DropdownMenuSeparator />}
        </>}
        {onDownloadHtml && <DropdownMenuItem disabled={Boolean(exporting) || visibility?.saving} onClick={onDownloadHtml}><Download className="size-4" />{exporting === "html" ? t("Preparing HTML…") : t("Download HTML")}</DropdownMenuItem>}
        {onExportPdf && <DropdownMenuItem disabled={Boolean(exporting) || visibility?.saving} onClick={onExportPdf}><Download className="size-4" />{exporting === "pdf" ? t("Preparing PDF…") : t("Export PDF")}</DropdownMenuItem>}
        {onDelete && onExportPdf && <DropdownMenuSeparator />}
        {onDelete && <DropdownMenuItem variant="destructive" disabled={visibility?.saving} onClick={onDelete}>
          <Trash2 className="size-4" />
          {t("Delete page")}
        </DropdownMenuItem>}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
