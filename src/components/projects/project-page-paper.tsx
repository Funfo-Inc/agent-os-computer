"use client";

import * as React from "react";
import ReactMarkdown from "react-markdown";
import { MarkdownFigurePre } from "@/components/markdown-figures/markdown-figure";
import remarkGfm from "remark-gfm";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useWorkspaceJsonFetcher } from "@/lib/query/use-workspace-query";
import { useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { projectsKeys } from "@/lib/query/keys";
import { PageHtmlDownload } from "./page-html-download";
import { DB_TABLE_PATH_PREFIX, projectUrl } from "./project-paths";
import { PaginatedPage } from "./paginated-page";
import { pageDimensions, readPageVisibility, SYSTEM_PAGE_PROPERTIES, type FixedPageFormat } from "./page-format";
import { isVideoUrl, segmentBody, type BodySegment } from "./page-embeds";
import { EMBED_HEIGHT_DEFAULT, clampEmbedHeight } from "./embed-height";
import { EmbedResizeHandle, useEmbedHeight } from "./embed-resize-handle";
import { PAPER_SCHEME } from "./embed-theme-toggle";
import type { EmbedScheme } from "@/lib/projects/embed-theme";
import { DB_ROWS_PAGE_SIZE, useDbTable } from "./project-hooks";
import { ProjectHtmlEmbed } from "./project-html-embed";
import { DriveVideoPlayer, PageVideoPlayer, pageVideoSrc } from "./page-video-player";
import { projectImageSrc, toDisplayMarkdown } from "./project-markdown";
import { splitImageWidth } from "./page-image-layout";
import { pageImageWidthProps, pageParagraph } from "./page-image-view";
import { isGeneratedTitle } from "./project-identity";
import { PaperProperties, PaperType } from "./paper-metadata";
import { invalidateProjectContent } from "./project-live-refresh";
import { useT } from "@/lib/i18n";
import type { DbRow, ProjectPage } from "./types";

function cellText(value: unknown): string {
  if (value == null) return "";
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

function PaperTable({ projectId, tableId, label }: { projectId: string; tableId: string; label: string }) {
  const t = useT();
  const fetchJson = useWorkspaceJsonFetcher();
  const { table, loading: tableLoading, error: tableError } = useDbTable(projectId, tableId);
  const { data, isLoading: rowsLoading, error: rowsError } = useQuery({
    queryKey: [...projectsKeys.dbRowsAll(projectId, tableId), "paper"],
    queryFn: async ({ signal }) => {
      const all: DbRow[] = [];
      for (let offset = 0; ; offset += DB_ROWS_PAGE_SIZE) {
        const result = await fetchJson<{ rows?: DbRow[] }>(`/api/projects/${projectId}/tables/${encodeURIComponent(tableId)}/rows?limit=${DB_ROWS_PAGE_SIZE}&offset=${offset}`, { signal });
        const batch = result.rows ?? [];
        all.push(...batch);
        if (batch.length < DB_ROWS_PAGE_SIZE) return { rows: all };
      }
    },
  });
  const rows = data?.rows ?? [];
  const columns = table?.fields.map((field) => field.name) ?? [];
  return <section data-paper-pending={tableLoading || rowsLoading}>
    <h3 className="paper-caption">{table?.title || label}</h3>
    {tableError || rowsError ? <p data-paper-error="true">{t("Could not load table data.")}</p> : <>
      <table><thead><tr>{columns.map((column) => <th key={column}>{column}</th>)}</tr></thead>
        <tbody>{rows.map((row) => <tr key={row.id}>{columns.map((column) => <td key={column}>{cellText(row.cells[column])}</td>)}</tr>)}</tbody>
      </table>
      {!rowsLoading && !rows.length && <p className="paper-note">{t("No rows yet.")}</p>}
    </>}
  </section>;
}

type HtmlSegment = Extract<BodySegment, { kind: "html" }>;

/** Resize the live app while dragging; repaginate only once the gesture settles. */
function PaperApp({ projectId, segment, height, maxHeight, shared, disabled, onHeightChange, pageScheme, onThemeChange }: {
  projectId: string;
  segment: HtmlSegment;
  height: number | null;
  maxHeight: number;
  shared: boolean;
  disabled: boolean;
  onHeightChange: (height: number | null) => void;
  /** The sheet's own scheme: paper is light. */
  pageScheme: EmbedScheme;
  onThemeChange?: (theme: EmbedScheme) => void;
}) {
  const control = useEmbedHeight(height, onHeightChange, maxHeight);
  return <div className="relative" style={{ height: control.height, zIndex: control.resizing ? 10 : undefined }}>
    <div className={control.resizing ? "h-full pointer-events-none" : "h-full"}>
      <ProjectHtmlEmbed paper projectId={projectId} path={segment.path} label={segment.label} tables={segment.tables}
        theme={segment.theme} pageScheme={pageScheme} onThemeChange={onThemeChange} />
    </div>
    <EmbedResizeHandle control={{ ...control, shared }} disabled={disabled} className="absolute inset-x-0 bottom-0 z-10 print:hidden" />
  </div>;
}

export function ProjectPagePaper({ page, format, exportRequested, onExportFinished, onEmbedHeightChange, onEmbedThemeChange }: {
  page: ProjectPage;
  format: FixedPageFormat;
  exportRequested?: "pdf" | "html" | null;
  onExportFinished?: () => void;
  onEmbedHeightChange?: (line: number, height: number | null) => Promise<void>;
  /** A writer toggled an app's dark mode: write it into that embed's line. */
  onEmbedThemeChange?: (line: number, theme: EmbedScheme) => Promise<void>;
}) {
  const t = useT();
  const queryClient = useQueryClient();
  // `<img>` requests carry no workspace header: name this page's agent
  // computer in the src, or another tab's active one answers (and 404s).
  const workspaceSlug = useWorkspaceSlug();
  // Markdown segments get their image srcs resolved before react-markdown
  // parses them (it blanks a `drive:` src it doesn't recognise); embed
  // segments stay the same objects, since height edits write through them.
  const segments = React.useMemo(
    () =>
      segmentBody(page.body).map((segment) =>
        segment.kind === "markdown"
          ? { ...segment, text: toDisplayMarkdown(page.project_id, segment.text, workspaceSlug) }
          : segment,
      ),
    [page.body, page.project_id, workspaceSlug],
  );
  const visibility = readPageVisibility(page.frontmatter);
  const dimensions = pageDimensions(format);
  const usableHeight = (dimensions.height - dimensions.margin * 2) * 96 / 25.4;
  // Leave room for the embed's top and bottom margins on a fresh sheet.
  const maxEmbedHeight = Math.floor(usableHeight - 32);
  // A video takes the sheet's width at 16:9. Printed, it is its poster (or its
  // first frame): the sheet shows where the video sits, the Page plays it.
  const videoHeight = Math.min(Math.round((dimensions.width - dimensions.margin * 2) * 96 / 25.4 * 9 / 16), maxEmbedHeight);
  const [localHeights, setLocalHeights] = React.useState<{ body: string; values: Record<number, number | null> }>({ body: page.body, values: {} });
  const [savingHeight, setSavingHeight] = React.useState(false);
  const heightFor = (segment: HtmlSegment) => localHeights.body === page.body && Object.hasOwn(localHeights.values, segment.line)
    ? localHeights.values[segment.line] : segment.height;
  const changeHeight = async (segment: HtmlSegment, height: number | null) => {
    setLocalHeights((previous) => ({ body: page.body, values: { ...(previous.body === page.body ? previous.values : {}), [segment.line]: height } }));
    if (!onEmbedHeightChange) return;
    setSavingHeight(true);
    try {
      // The parent saves with the current hash and re-reads even on conflict.
      await onEmbedHeightChange(segment.line, height);
    } finally {
      setLocalHeights((previous) => {
        if (previous.body !== page.body) return previous;
        const values = { ...previous.values };
        delete values[segment.line];
        return { ...previous, values };
      });
      setSavingHeight(false);
    }
  };
  const title = !page.title || isGeneratedTitle(page.title) ? t("Untitled") : page.title;
  const properties = Object.entries(page.frontmatter).filter(([key, value]) =>
    !SYSTEM_PAGE_PROPERTIES.has(key) && ["string", "number", "boolean"].includes(typeof value));
  const tags = Array.isArray(page.frontmatter.tags) ? page.frontmatter.tags.filter((tag): tag is string => typeof tag === "string") : [];
  const renderSegment = (index: number) => {
    const segment = segments[index];
    if (exportRequested === "html" && segment) {
      if (segment.kind === "html") {
        return <div data-export-widget={index} />;
      }
      if (segment.kind === "dbtable") {
        const href = projectUrl(workspaceSlug, page.project_id, "tables", DB_TABLE_PATH_PREFIX + segment.id);
        return <p><a href={href}>{t("Open {name} in Agent OS", { name: segment.label || segment.id })}</a></p>;
      }
      if (segment.kind === "video") {
        return <p><a href={pageVideoSrc(segment.objectId, workspaceSlug)}>{segment.label || t("Video")}</a></p>;
      }
    }
    return segment?.kind === "dbtable" ? <PaperTable projectId={page.project_id} tableId={segment.id} label={segment.label} />
      : segment?.kind === "html" ? <div data-paper-embed={String(index)} style={{ height: clampEmbedHeight(heightFor(segment) ?? EMBED_HEIGHT_DEFAULT, maxEmbedHeight) }} />
      : segment?.kind === "video" ? <div data-paper-embed={String(index)} style={{ height: videoHeight }} /> : null;
  };
  const components = {
    pre: MarkdownFigurePre,
    img: ({ src, alt }: { src?: string | Blob; alt?: string }) => {
      const { src: file, width } = typeof src === "string" ? splitImageWidth(src) : { src: null, width: null };
      if (file !== null && isVideoUrl(file)) {
        return exportRequested === "html" ? <a href={file}>{alt || t("Video")}</a> : <PageVideoPlayer src={file} label={alt ?? ""} />;
      }
      // eslint-disable-next-line @next/next/no-img-element
      return <img className="page-image" {...pageImageWidthProps(width)} src={file === null ? undefined : projectImageSrc(page.project_id, file, workspaceSlug)} alt={alt ?? ""} />;
    },
    p: pageParagraph(),
  };
  const content = <>
    {visibility.metadata && <PaperType type={page.type} />}
    <h1>{title}</h1>
    {visibility.metadata && <PaperProperties tags={tags} properties={properties.map(([key, value]) => [key, String(value)] as const)} />}
    {segments.map((segment, index) => segment.kind === "markdown" ?
      <ReactMarkdown key={index} remarkPlugins={[remarkGfm]} components={components}>{segment.text}</ReactMarkdown> :
        <React.Fragment key={index}>{renderSegment(index)}</React.Fragment>
    )}
    {!segments.length && <p>{t("This page has no content yet.")}</p>}
  </>;
  if (exportRequested === "html") {
    return <PageHtmlDownload projectId={page.project_id} segments={segments} title={title} onDone={onExportFinished}>{content}</PageHtmlDownload>;
  }
  return <PaginatedPage format={format} title={title} exportRequested={exportRequested === "pdf"} onExportFinished={onExportFinished}
    onRetryContent={() => { void invalidateProjectContent(queryClient, page.project_id); }}
    renderEmbed={(id) => {
      const segment = segments[Number(id)];
      if (segment?.kind === "video") {
        return <DriveVideoPlayer fill objectId={segment.objectId} label={segment.label}
          poster={segment.poster ? projectImageSrc(page.project_id, segment.poster, workspaceSlug) : undefined} />;
      }
      return segment?.kind === "html" ? <PaperApp projectId={page.project_id} segment={segment} height={heightFor(segment)} maxHeight={maxEmbedHeight}
        shared={Boolean(onEmbedHeightChange)} disabled={savingHeight || Boolean(exportRequested)} onHeightChange={(height) => void changeHeight(segment, height)}
        pageScheme={PAPER_SCHEME}
        onThemeChange={onEmbedThemeChange ? (theme) => void onEmbedThemeChange(segment.line, theme) : undefined} /> : null;
    }}>
    {content}
  </PaginatedPage>;
}
