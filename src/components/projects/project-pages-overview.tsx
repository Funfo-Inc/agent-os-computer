"use client";

import * as React from "react";
import { FileText } from "lucide-react";

import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n";

import { LoadErrorPane } from "./load-error";
import { projectHomeContent } from "./project-home";
import { assetDisplayName } from "./project-identity";
import { DEFAULT_LIST_SORT, pageItems, sortListItems } from "./list-order";
import { DeletePageDialog, PageMenu } from "./page-delete";
import { pageAspect, pageDimensions, type FixedPageFormat } from "./page-format";
import { sheetRows } from "./page-sheet-rows";
import { AuthorLine, UpdatedLine, useActorResolver, useDateLabel } from "./project-authorship";
import { useProjectAssets, useDeleteAsset, useDeletePage, useProjectTree } from "./project-hooks";
import { ListPager, ListSortMenu, useListControls } from "./project-list-controls";
import { pageFolder, type ProjectPageItem } from "./project-paths";
import { useProjectViewMode, ViewModeMenu } from "./project-view-mode";

/** The narrowest a plain sheet gets, and the space between cards. Sheets are
 * narrow and tall, so the grid packs by width rather than by a fixed column
 * count — one rule from a phone-width pane to a full-width desktop tab. */
const SHEET_MIN_WIDTH = 168;
const SHEET_GAP = 16;

/** The loading placeholder: plain sheets, since no format is known yet. */
const PAGE_GRID = "grid grid-cols-[repeat(auto-fill,minmax(168px,1fr))] gap-x-4 gap-y-5";

/** A fixed format's sheet, outlined at its true proportions and `size` px
 * along its long edge. */
function PageFormatGlyph({
  format,
  size,
  lines = false,
  className,
}: {
  format: FixedPageFormat;
  size: number;
  /** Two ruled lines inside, for an icon-sized glyph. */
  lines?: boolean;
  className?: string;
}): React.ReactElement {
  const { width, height } = pageDimensions(format);
  const scale = size / Math.max(width, height);
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex shrink-0 flex-col justify-center gap-[2px] rounded-[2px] border border-current px-[2px]",
        className,
      )}
      style={{ width: width * scale, height: height * scale }}
    >
      {lines && (
        <>
          <span className="h-px w-full bg-current" />
          <span className="h-px w-2/3 bg-current" />
        </>
      )}
    </span>
  );
}

/**
 * The Pages grid: every page at its own shape, in reading order, in justified
 * rows (`page-sheet-rows.ts` has the rules). The rows depend on the pane's
 * width, so it is measured — before paint, so the first frame is laid out.
 */
function PageSheetGrid({
  pages,
  renderSheet,
}: {
  pages: ProjectPageItem[];
  renderSheet: (page: ProjectPageItem, style: React.CSSProperties) => React.ReactNode;
}): React.ReactElement {
  const ref = React.useRef<HTMLDivElement>(null);
  const [width, setWidth] = React.useState(0);
  React.useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    setWidth(node.getBoundingClientRect().width);
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const ratios = React.useMemo(
    () => pages.map((page) => pageAspect(page.format ?? "continuous")),
    [pages],
  );
  const rows = React.useMemo(
    () =>
      sheetRows(ratios, {
        width,
        minWidth: SHEET_MIN_WIDTH,
        gap: SHEET_GAP,
        sheetRatio: pageAspect("continuous"),
      }),
    [ratios, width],
  );
  return (
    <div ref={ref} className="flex flex-col gap-y-5">
      {rows.map((row) => (
        <div key={pages[row.items[0]!]!.path} className="flex items-start" style={{ gap: SHEET_GAP }}>
          {row.items.map((index) =>
            renderSheet(pages[index]!, {
              width: ratios[index]! * row.height,
              aspectRatio: ratios[index],
            }),
          )}
        </div>
      ))}
    </div>
  );
}

/**
 * One page as a sheet of paper, in the page's own shape: A4 portrait, A4
 * landscape, or a 16:9 deck, with a chip naming the format. A flowing page has
 * no shape of its own and takes the portrait sheet without a chip — the
 * default, like the `Page` type. The card is laid out like a document's cover:
 * the page's own title at the top, its opening words below the rule, and at
 * the foot of the sheet who wrote it and when. A grid of them reads as a stack
 * of documents rather than a wall of equal-sized tiles — the shape alone says
 * "this is a document", or "this is a deck", before a word is read.
 *
 * The preview is the page's real first words (the runtime reads the head of the
 * file — `projects/excerpt.ts`), never simulated lines: a wall of pages named
 * `Lark Daily Digest — 2026-08-0…` is unreadable by title alone, and the point
 * of the preview is to tell two of them apart without opening either.
 *
 * A page can have no preview — it is empty, or all frontmatter, or its runtime
 * predates excerpts — so the sheet is laid out to look finished without one,
 * and gives the title back the room the preview would have taken.
 */
function PageSheet({
  page,
  label,
  style,
  onOpen,
  menu,
  byline,
}: {
  page: ProjectPageItem;
  label: string;
  /** Size and shape, from the grid's row layout. */
  style: React.CSSProperties;
  onOpen: () => void;
  menu: React.ReactNode;
  byline: React.ReactNode;
}): React.ReactElement {
  const t = useT();
  // `Page` is the default every page carries — a badge for it would be noise.
  // Anything else is the author's own classification, and worth showing.
  const kind = page.type && !/^(page|document)$/i.test(page.type) ? page.type : null;
  return (
    <div
      style={style}
      className={cn(
        "group relative flex min-w-0 flex-col overflow-hidden rounded-lg border bg-card shadow-xs",
        "transition-all duration-200 hover:-translate-y-0.5 hover:border-foreground/20 hover:shadow-md",
      )}
    >
      <button
        type="button"
        onClick={onOpen}
        aria-label={label}
        className="absolute inset-0 z-10 rounded-lg focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
      />
      <div className="pointer-events-none flex h-full flex-col p-4">
        <span
          className={cn(
            "text-[13px] leading-snug font-semibold text-pretty",
            // With a preview underneath, the title yields most of the sheet and
            // keeps only enough lines to stay recognizable; with nothing to make
            // room for, it spreads as far as it used to.
            page.excerpt ? "line-clamp-3" : "line-clamp-6",
            // The menu lives in this corner, and a touch screen shows it
            // always (no hover to wait for), so the title keeps clear of it.
            Boolean(menu) && "pointer-coarse:pr-6",
          )}
        >
          {label}
        </span>
        {/* The rule a document's heading sits on. */}
        <span className="mt-2.5 h-px w-7 shrink-0 bg-border" />
        {page.excerpt && (
          <span className="mt-2 line-clamp-5 text-[11px] leading-relaxed text-muted-foreground">
            {page.excerpt}
          </span>
        )}
        <span className="mt-auto flex min-w-0 flex-col gap-1.5">
          {(page.format || kind || page.folder) && (
            <span className="flex min-w-0 items-center gap-1.5">
              {page.format && (
                <span className="flex shrink-0 items-center gap-1 rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                  <PageFormatGlyph format={page.format} size={9} />
                  {t(pageDimensions(page.format).label)}
                </span>
              )}
              {kind && (
                <span className="min-w-0 truncate rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                  {kind}
                </span>
              )}
              {page.folder && (
                <span className="truncate text-[10px] text-muted-foreground">{page.folder}</span>
              )}
            </span>
          )}
          {byline}
        </span>
      </div>
      {menu}
    </div>
  );
}

/**
 * The Pages tab's landing surface: every page in the project as sheets (grid)
 * or rows (list), so opening Pages shows the whole set instead of an empty
 * pane. Clicking one opens the reader.
 */
export function ProjectPagesOverview({
  projectId,
  canWrite,
  onOpenPage,
}: {
  projectId: string;
  canWrite: boolean;
  onOpenPage: (path: string, asset: boolean) => void;
}): React.ReactElement {
  const t = useT();
  const { tree, loading, error, retry } = useProjectTree(projectId);
  const assets = useProjectAssets(projectId);
  const assetDelete = useDeleteAsset(projectId);
  const { deletePage, deleting } = useDeletePage(projectId);
  const { mode, setView } = useProjectViewMode();
  const { sort, setSort, page: pageNumber, setPage } = useListControls(DEFAULT_LIST_SORT);
  const resolveActor = useActorResolver(projectId);
  const dateLabel = useDateLabel();
  const [confirmDelete, setConfirmDelete] = React.useState<{ path: string; label: string } | null>(
    null,
  );
  const { pages, legacy } = React.useMemo(() => {
    const { pages, widgets } = projectHomeContent(tree?.entries ?? [], [], assets.assets);
    const legacy = new Set(widgets.map(item => item.path));
    const files = widgets.map((file): ProjectPageItem => ({
      ...file, title: assetDisplayName(file.path), folder: pageFolder(file.path), type: null,
    }));
    return { pages: pages.concat(files), legacy };
  }, [tree, assets.assets]);
  const labelOf = React.useCallback(
    (page: ProjectPageItem) => page.title ?? t("Untitled"),
    [t],
  );
  const ordered = React.useMemo(
    () =>
      sortListItems(
        pages,
        (page) => ({
          name: labelOf(page),
          created_at: page.created_at,
          updated_at: page.updated_at,
        }),
        sort,
      ),
    [pages, labelOf, sort],
  );
  // One screenful at a time: a Project an agent writes to daily holds
  // hundreds of pages, and every card was in the DOM.
  const visible = pageItems(ordered, pageNumber);

  if (loading || assets.loading) {
    return (
      <div className="flex flex-col gap-4 p-4">
        <Skeleton className="h-8 w-48" />
        <div className={PAGE_GRID}>
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="aspect-[1/1.414] w-full rounded-lg" />
          ))}
        </div>
      </div>
    );
  }
  if (error) {
    return <LoadErrorPane message={error} onRetry={retry} />;
  }

  if (assets.error && !pages.length) return <LoadErrorPane message={assets.error} onRetry={assets.retry} />;
  if (pages.length === 0) {
    return (
      <div className="flex flex-col items-center gap-3 px-6 py-14 text-center">
        <span className="flex size-11 items-center justify-center rounded-xl border bg-muted/40">
          <FileText className="size-5 text-muted-foreground" />
        </span>
        <p className="max-w-sm text-sm text-muted-foreground">
          {t("Ask an agent to create a report, a dashboard, or a guide. It will appear here as a Page.")}
        </p>
      </div>
    );
  }

  return (
    <div className="@container flex flex-col gap-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">{t("Pages")}</h2>
          <p className="text-xs text-muted-foreground">{t("{count} pages", { count: pages.length })}</p>
        </div>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5">
          <ListSortMenu sort={sort} onChange={setSort} />
          <ViewModeMenu
            withGraph
            mode={mode}
            onChange={(next) => setView(next === "grid" ? null : next)}
          />
        </div>
      </div>
      {assets.error && <LoadErrorPane message={assets.error} onRetry={assets.retry} />}

      {mode === "grid" ? (
        <PageSheetGrid
          pages={visible}
          renderSheet={(page, style) => (
            <PageSheet
              key={page.path}
              page={page}
              label={labelOf(page)}
              style={style}
              onOpen={() => onOpenPage(page.path, legacy.has(page.path))}
              byline={
                <AuthorLine
                  content={page}
                  resolve={resolveActor}
                  dateLabel={dateLabel}
                  updatedAt={page.updated_at}
                  className="text-[11px]"
                />
              }
              menu={
                canWrite && (
                  // Hover reveals it on a desktop; a touch screen has no hover,
                  // so a coarse pointer sees it always.
                  <PageMenu
                    className="absolute top-1.5 right-1.5 z-20 bg-card/80 opacity-0 backdrop-blur-sm transition-opacity group-hover:opacity-100 pointer-coarse:opacity-100 focus-visible:opacity-100 data-popup-open:opacity-100"
                    onDelete={() => setConfirmDelete({ path: page.path, label: labelOf(page) })}
                  />
                )
              }
            />
          )}
        />
      ) : (
        <div className="divide-y rounded-xl border shadow-xs">
          {visible.map((page) => (
            <div
              key={page.path}
              className="flex items-center gap-3 px-3 py-2.5 transition-colors hover:bg-muted/40"
            >
              <button
                type="button"
                onClick={() => onOpenPage(page.path, legacy.has(page.path))}
                className="flex min-w-0 flex-1 items-center gap-3 text-left"
              >
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border bg-muted/40 text-muted-foreground">
                  {page.format ? (
                    <PageFormatGlyph format={page.format} size={16} lines className="border-[1.5px]" />
                  ) : (
                    <FileText className="size-4" />
                  )}
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{labelOf(page)}</span>
                  {(page.format || page.folder) && (
                    <span className="block truncate text-xs text-muted-foreground">
                      {[page.format && t(pageDimensions(page.format).label), page.folder]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  )}
                </span>
              </button>
              <AuthorLine
                content={page}
                resolve={resolveActor}
                dateLabel={dateLabel}
                updatedAt={page.updated_at}
                className="hidden shrink-0 @md:flex"
              />
              <UpdatedLine
                updatedAt={page.updated_at}
                createdAt={page.created_at}
                dateLabel={dateLabel}
                className="hidden @2xl:block"
              />
              {canWrite && (
                <PageMenu
                  onDelete={() => setConfirmDelete({ path: page.path, label: labelOf(page) })}
                />
              )}
            </div>
          ))}
        </div>
      )}

      <ListPager page={pageNumber} total={ordered.length} onPage={setPage} />

      {confirmDelete && (
        <DeletePageDialog
          label={confirmDelete.label}
          open
          onOpenChange={(open) => {
            if (!open) setConfirmDelete(null);
          }}
          deleting={deleting || assetDelete.deleting}
          onDelete={() => {
            const remove = legacy.has(confirmDelete.path) ? assetDelete.deleteAsset : deletePage;
            remove(confirmDelete.path)
              .catch(() => undefined) // the hook already toasts + rolls back
              .finally(() => setConfirmDelete(null));
          }}
        />
      )}
    </div>
  );
}
