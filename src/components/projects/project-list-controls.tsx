"use client";

import * as React from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { ArrowDownUp, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";

import { updateShellUrl, urlWithParams } from "@/components/shell/navigation";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

import {
  clampPage,
  formatListSort,
  LIST_PAGE_SIZE,
  pageCount,
  pageRange,
  parseListPage,
  parseListSort,
  type ListSort,
} from "./list-order";

/**
 * The sort menu and the pager shared by the Pages, Tables and Apps overviews
 * (the ordering itself is `list-order.ts`).
 *
 * Both pieces of state ride in the query string — `?sort=updated-desc&p=3` —
 * for the same reason grid-vs-list does (projects-ui.md §2.1): it is view
 * state, not identity. It also means opening a page from the third screenful
 * and hitting Back returns to the third screenful, which React state inside
 * the overview could not do.
 */
export function useListControls(defaultSort: ListSort): {
  sort: ListSort;
  setSort: (next: ListSort) => void;
  page: number;
  setPage: (next: number) => void;
} {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const sort = parseListSort(searchParams?.get("sort"), defaultSort);
  const page = parseListPage(searchParams?.get("p"));

  const write = React.useCallback(
    (mutate: (params: URLSearchParams) => void) => {
      const params = new URLSearchParams(searchParams?.toString() ?? "");
      mutate(params);
      updateShellUrl(urlWithParams(pathname ?? "", params));
    },
    [pathname, searchParams],
  );

  // Depends on the two primitives rather than the object so an inline
  // `{ key: "name", dir: "asc" }` at the call site doesn't rebuild this every
  // render.
  const { key: defaultKey, dir: defaultDir } = defaultSort;
  const setSort = React.useCallback(
    (next: ListSort) =>
      write((params) => {
        // The surface's own default stays out of the URL, same as `?view=grid`.
        if (next.key === defaultKey && next.dir === defaultDir) params.delete("sort");
        else params.set("sort", formatListSort(next));
        // Re-ordering makes the page number meaningless: page 3 now holds
        // different rows than the ones the reader was looking at.
        params.delete("p");
      }),
    [write, defaultKey, defaultDir],
  );

  const setPage = React.useCallback(
    (next: number) =>
      write((params) => {
        if (next <= 1) params.delete("p");
        else params.set("p", String(next));
      }),
    [write],
  );

  return { sort, setSort, page, setPage };
}

/** The six orderings every overview offers, newest-ish ones first. */
function sortOptions(t: ReturnType<typeof useT>): { sort: ListSort; label: string }[] {
  return [
    { sort: { key: "name", dir: "asc" }, label: t("Name (A–Z)") },
    { sort: { key: "name", dir: "desc" }, label: t("Name (Z–A)") },
    { sort: { key: "updated", dir: "desc" }, label: t("Recently updated") },
    { sort: { key: "updated", dir: "asc" }, label: t("Least recently updated") },
    { sort: { key: "created", dir: "desc" }, label: t("Newest first") },
    { sort: { key: "created", dir: "asc" }, label: t("Oldest first") },
  ];
}

/** Reads the current ordering on its face, so no one has to open it to know —
 * on a desktop. A phone toolbar has no room for the words beside the view
 * toggle and the create button, so there it is the icon alone (the
 * `aria-label` keeps its name). */
export function ListSortMenu({
  sort,
  onChange,
  className,
}: {
  sort: ListSort;
  onChange: (next: ListSort) => void;
  className?: string;
}): React.ReactElement {
  const t = useT();
  const options = sortOptions(t);
  const active = options.find((o) => o.sort.key === sort.key && o.sort.dir === sort.dir);
  const value = formatListSort(sort);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button variant="outline" size="sm" aria-label={t("Sort by")} />}
        className={cn("gap-1.5", className)}
      >
        <ArrowDownUp className="size-4" />
        <span className="max-w-32 truncate max-md:hidden">{active?.label ?? t("Sort by")}</span>
        <ChevronDown className="size-3.5 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuRadioGroup
          value={value}
          onValueChange={(next) => onChange(parseListSort(String(next), sort))}
        >
          {options.map((option) => (
            <DropdownMenuRadioItem
              key={formatListSort(option.sort)}
              value={formatListSort(option.sort)}
            >
              {option.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Whatever scrolls this pager — the tab's ScrollArea viewport, or the window.
 * Found by walking up rather than by threading a ref through three overviews,
 * so the pager stays a drop-in wherever it is placed.
 */
function scrollableAncestor(node: HTMLElement | null): HTMLElement | null {
  for (let el = node?.parentElement ?? null; el; el = el.parentElement) {
    const overflowY = window.getComputedStyle(el).overflowY;
    if ((overflowY === "auto" || overflowY === "scroll") && el.scrollHeight > el.clientHeight) {
      return el;
    }
  }
  return null;
}

/**
 * Supabase-style status bar: pager on the left, range on the right — the same
 * shape the Table grid's rows already use, so paging feels like one control
 * across Projects.
 *
 * Renders nothing when everything fits on one page: a lone "Page 1 of 1" is
 * chrome pretending to be a control.
 */
export function ListPager({
  page,
  total,
  size = LIST_PAGE_SIZE,
  onPage,
}: {
  page: number;
  total: number;
  size?: number;
  onPage: (next: number) => void;
}): React.ReactElement | null {
  const t = useT();
  const ref = React.useRef<HTMLDivElement | null>(null);
  const pages = pageCount(total, size);
  const current = clampPage(page, total, size);
  const { from, to } = pageRange(current, total, size);

  const go = (next: number) => {
    onPage(clampPage(next, total, size));
    // The reader is at the bottom of the list they just finished; the next
    // page starts at its top.
    const scroller = scrollableAncestor(ref.current);
    if (scroller) scroller.scrollTo({ top: 0 });
    else window.scrollTo({ top: 0 });
  };

  if (pages <= 1) return null;
  return (
    <div ref={ref} className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
      <div className="flex items-center gap-1">
        <Button
          size="icon"
          variant="outline"
          className="size-6"
          disabled={current <= 1}
          onClick={() => go(current - 1)}
          aria-label={t("Previous")}
        >
          <ChevronLeft className="size-3.5" />
        </Button>
        <span className="px-1 tabular-nums">
          {t("Page {n} of {total}", { n: current, total: pages })}
        </span>
        <Button
          size="icon"
          variant="outline"
          className="size-6"
          disabled={current >= pages}
          onClick={() => go(current + 1)}
          aria-label={t("Next")}
        >
          <ChevronRight className="size-3.5" />
        </Button>
      </div>
      <span className="tabular-nums">{t("{from}–{to} of {total}", { from, to, total })}</span>
    </div>
  );
}
