"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useT } from "@/lib/i18n/context";

import { paginationItems } from "./date-range";

/** Numbered pager: ‹ 1 … 10 11 12 … 24 ›, 0-based `page`. */
export function AuditPagination({
  page,
  pageCount,
  disabled,
  onPageChange,
}: {
  page: number;
  pageCount: number;
  disabled?: boolean;
  onPageChange: (page: number) => void;
}) {
  const t = useT();
  if (pageCount <= 1) return null;
  return (
    <nav aria-label={t("Pagination")} className="flex items-center gap-1">
      <Button
        size="icon"
        variant="ghost"
        className="size-7"
        disabled={disabled || page === 0}
        onClick={() => onPageChange(page - 1)}
        aria-label={t("Previous page")}
      >
        <ChevronLeft className="size-4" />
      </Button>
      {paginationItems(page, pageCount).map((item, index) =>
        item === "gap" ? (
          <span key={`gap-${index}`} className="w-6 text-center text-muted-foreground" aria-hidden>
            …
          </span>
        ) : (
          <Button
            key={item}
            size="sm"
            variant={item === page ? "outline" : "ghost"}
            className="h-7 min-w-7 px-1.5 text-xs tabular-nums"
            disabled={disabled && item !== page}
            aria-current={item === page ? "page" : undefined}
            aria-label={t("Page {n}", { n: item + 1 })}
            onClick={() => item !== page && onPageChange(item)}
          >
            {item + 1}
          </Button>
        ),
      )}
      <Button
        size="icon"
        variant="ghost"
        className="size-7"
        disabled={disabled || page >= pageCount - 1}
        onClick={() => onPageChange(page + 1)}
        aria-label={t("Next page")}
      >
        <ChevronRight className="size-4" />
      </Button>
    </nav>
  );
}
