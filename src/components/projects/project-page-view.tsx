"use client";

import * as React from "react";
import { ArrowUpRight, Link2 } from "lucide-react";
import toast from "react-hot-toast";

import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { useProjectFind } from "./project-find";
import { searchTextMatches } from "@/lib/projects/search-text";
import { useT } from "@/lib/i18n";

import { LoadErrorPane } from "./load-error";
import { ProjectDbTableView } from "./project-db-table-view";
import { ProjectWriteConflict, usePageSave, useProjectPage } from "./project-hooks";
import { PROJECT_VIEW_POLL_MS } from "./project-live-refresh";
import { ProjectHtmlEmbed } from "./project-html-embed";
import { ProjectMarkdown, projectImageSrc } from "./project-markdown";
import { DriveVideoPlayer } from "./page-video-player";
import { useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import "./page-images.css";
import { PropertyValue } from "./page-properties";
import { isGeneratedTitle, valuePill } from "./project-identity";
import { segmentBody, setHtmlEmbedHeight, setHtmlEmbedTheme } from "./page-embeds";
import type { EmbedScheme } from "@/lib/projects/embed-theme";
import type { ProjectEdge } from "./types";
import { readPageFormat, readPageVisibility, SYSTEM_PAGE_PROPERTIES } from "./page-format";
import { ProjectPagePaper } from "./project-page-paper";

/** Frontmatter fields the properties strip should not repeat (own UI / noise). */

function scalarString(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return null;
}

function EdgeList({
  title,
  edges,
  onNavigate,
}: {
  title: string;
  edges: ProjectEdge[];
  onNavigate: (path: string) => void;
}): React.ReactElement | null {
  if (edges.length === 0) return null;
  return (
    <div className="flex flex-col gap-1">
      <p className="text-xs font-medium text-muted-foreground">{title}</p>
      {edges.map((edge) => (
        <button
          key={`${edge.rel}:${edge.path}`}
          type="button"
          onClick={() => onNavigate(edge.path)}
          className="flex items-center gap-1.5 text-left text-sm text-primary hover:underline"
        >
          <ArrowUpRight className="size-3.5 shrink-0" />
          <span className="truncate">{edge.title || edge.path}</span>
          <span className="text-xs text-muted-foreground">{edge.rel}</span>
        </button>
      ))}
    </div>
  );
}

export function ProjectPageView({
  projectId,
  path,
  onNavigate,
  canWrite = false,
  exportRequested = null,
  onExportFinished,
}: {
  projectId: string;
  path: string;
  onNavigate: (path: string) => void;
  /** Lets inline table embeds render editable (add rows, edit cells). */
  canWrite?: boolean;
  exportRequested?: "pdf" | "html" | null;
  onExportFinished?: () => void;
}): React.ReactElement {
  const t = useT();
  const { query: findQuery } = useProjectFind();
  const workspaceSlug = useWorkspaceSlug();
  // Read mode re-reads the page every half minute (and at once when an agent
  // replies in a discussion here), so an agent's edit shows up without a
  // reload. The editor never mounts this view, so nothing polls under a
  // person's keystrokes — their own save catches an agent's change as a 409.
  const { page, loading, error, refetch } = useProjectPage(projectId, path, {
    pollMs: PROJECT_VIEW_POLL_MS,
  });
  const segments = React.useMemo(() => (page ? segmentBody(page.body) : []), [page]);

  // A writer dragging an app's bottom edge, or toggling its dark mode, writes
  // the choice into that embed's own line (`?height=`, `?theme=`), so everyone
  // who opens the page — a public link included — gets the same card. Saved
  // against the page's current hash: if an agent rewrote the page meanwhile,
  // the save is refused, the page is re-read, and the card follows whatever
  // its line now carries.
  const { save } = usePageSave(projectId, path);
  const saveEmbedLine = React.useCallback(
    async (rewrite: (body: string) => string | null) => {
      if (!page) return;
      const body = rewrite(page.body);
      if (body === null || body === page.body) return;
      try {
        await save({ frontmatter: page.frontmatter, body, expectedHash: page.hash });
      } catch (error) {
        if (!(error instanceof ProjectWriteConflict)) {
          toast.error(error instanceof Error ? error.message : String(error));
        }
      }
      await refetch();
    },
    [page, save, refetch],
  );
  const saveEmbedHeight = React.useCallback(
    (line: number, height: number | null) => saveEmbedLine((body) => setHtmlEmbedHeight(body, line, height)),
    [saveEmbedLine],
  );
  const saveEmbedTheme = React.useCallback(
    (line: number, theme: EmbedScheme) => saveEmbedLine((body) => setHtmlEmbedTheme(body, line, theme)),
    [saveEmbedLine],
  );

  if (loading) {
    return (
      <div className="flex flex-col gap-3 p-6">
        <Skeleton className="h-7 w-1/2" />
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-4 w-2/3" />
      </div>
    );
  }
  if (error) {
    return <LoadErrorPane message={error} onRetry={() => void refetch()} />;
  }
  if (!page) {
    return <p className="p-6 text-sm text-muted-foreground">{t("This page could not be found.")}</p>;
  }

  const format = readPageFormat(page.frontmatter);
  const visibility = readPageVisibility(page.frontmatter);
  if (format !== "continuous" || exportRequested) {
    return <ProjectPagePaper key={`${path}:${format}`} page={page} format={format === "continuous" ? "a4" : format} exportRequested={exportRequested} onExportFinished={onExportFinished} onEmbedHeightChange={canWrite ? saveEmbedHeight : undefined} onEmbedThemeChange={canWrite ? saveEmbedTheme : undefined} />;
  }

  const properties = Object.entries(page.frontmatter).filter(
    ([key, value]) => !SYSTEM_PAGE_PROPERTIES.has(key) && scalarString(value) !== null,
  );
  const tags = Array.isArray(page.frontmatter.tags)
    ? (page.frontmatter.tags as unknown[]).filter((v): v is string => typeof v === "string")
    : [];

  // Same column as the editor, with the same phone gutters — the Edit pencil
  // floats where the editor's chrome does.
  return (
    <div data-page-content className="mx-auto flex w-full max-w-3xl flex-col px-8 pb-24 pt-20 max-md:px-4">
      {visibility.metadata && page.type !== "Page" && (
        <span className="text-xs text-muted-foreground">{page.type}</span>
      )}
      <h1 className="mt-2 text-4xl font-bold tracking-tight max-md:text-3xl">
        {!page.title || isGeneratedTitle(page.title) ? t("Untitled") : page.title}
      </h1>

      {visibility.metadata && (tags.length > 0 || properties.length > 0) && (
        <div className="mt-4 flex flex-col gap-0.5 text-sm">
          {tags.length > 0 && (
            <div className="flex items-center gap-3 px-1 py-1">
              <span className="w-32 shrink-0 truncate text-muted-foreground">{t("Tags")}</span>
              <span className="flex flex-wrap gap-1.5">
                {tags.map((tag) => (
                  <span
                    key={tag}
                    className={cn("rounded-md px-1.5 py-0.5 text-xs font-medium", valuePill(tag))}
                  >
                    {tag}
                  </span>
                ))}
              </span>
            </div>
          )}
          {properties.map(([key, value]) => (
            <div key={key} className="flex items-center gap-3 px-1 py-1">
              <span className="w-32 shrink-0 truncate text-muted-foreground">{key}</span>
              <PropertyValue value={scalarString(value) ?? ""} wrap={searchTextMatches(scalarString(value) ?? "", findQuery).length > 0} />
            </div>
          ))}
        </div>
      )}

      <div data-page-body="" className="mt-6 flex flex-col gap-4">
        {segments.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("This page has no content yet.")}</p>
        ) : (
          segments.map((segment, i) =>
            segment.kind === "markdown" ? (
              <div key={i} className="prose-sm max-w-none">
                <ProjectMarkdown projectId={projectId} text={segment.text} />
              </div>
            ) : segment.kind === "html" ? (
              // A visualization the agent rendered into the bundle — shown, not
              // linked. Sandboxed; never part of the index. `tables` names the
              // database Tables whose live data is fed into the frame (§4.3).
              <ProjectHtmlEmbed
                key={i}
                projectId={projectId}
                path={segment.path}
                label={segment.label}
                tables={segment.tables}
                height={segment.height}
                onHeightChange={
                  canWrite ? (height) => void saveEmbedHeight(segment.line, height) : undefined
                }
                theme={segment.theme}
                onThemeChange={
                  canWrite ? (theme) => void saveEmbedTheme(segment.line, theme) : undefined
                }
              />
            ) : segment.kind === "video" ? (
              // A video kept in Drive, played here. The poster is a bundle image.
              // Padded like the prose around it (MarkdownRenderer's `px-6`), so
              // it lines up with the text and the images, not with the cards.
              <div key={i} className="px-6">
                <DriveVideoPlayer
                  objectId={segment.objectId}
                  label={segment.label}
                  poster={segment.poster ? projectImageSrc(projectId, segment.poster, workspaceSlug) : undefined}
                />
              </div>
            ) : (
              // A live database Table — real structured data, edited in place.
              <ProjectDbTableView
                key={i}
                embedded
                projectId={projectId}
                tableId={segment.id}
                canWrite={canWrite}
              />
            ),
          )
        )}
      </div>

      {(page.outgoing.length > 0 || page.incoming.length > 0) && (
        <div className="mt-10 flex flex-col gap-3 border-t pt-4">
          <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <Link2 className="size-3.5" />
            {t("Links")}
          </div>
          <div className="grid grid-cols-1 gap-4 @md:grid-cols-2">
            <EdgeList title={t("Links to")} edges={page.outgoing} onNavigate={onNavigate} />
            <EdgeList title={t("Mentioned in")} edges={page.incoming} onNavigate={onNavigate} />
          </div>
        </div>
      )}
    </div>
  );
}
