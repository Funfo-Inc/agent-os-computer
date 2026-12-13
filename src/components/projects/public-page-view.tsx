"use client";

import * as React from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { MarkdownFigurePre } from "@/components/markdown-figures/markdown-figure";

import { AssetsIcon, TablesIcon } from "@/components/icons/emblems";
import { markdownComponents } from "@/components/workspace-preview/renderers/markdown";
import type { CollectionColumn, DbRow } from "@/components/projects/types";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n";

import { EmbedResizeHandle, useEmbedHeight } from "./embed-resize-handle";
import { PAPER_SCHEME, useAppScheme } from "./embed-theme-toggle";
import { EMBED_THEME_PARAM, type EmbedScheme } from "@/lib/projects/embed-theme";
import { bundleImageTarget, isVideoUrl } from "./page-embeds";
import { PageVideoPlayer } from "./page-video-player";
import { splitImageWidth } from "./page-image-layout";
import { pageImageWidthProps, pageParagraph } from "./page-image-view";
import "./page-images.css";
import { PropertyValue } from "./page-properties";
import { isGeneratedTitle, valuePill } from "./project-identity";
import { readPageFormat, pageDimensions, readPageVisibility, SYSTEM_PAGE_PROPERTIES } from "./page-format";
import { PaginatedPage } from "./paginated-page";
import { EMBED_HEIGHT_DEFAULT } from "./embed-height";

/**
 * The anonymous render of a published Project Page (`/p/<publicId>`,
 * docs/public-pages.md). Deliberately narrower than `ProjectPageView`:
 *
 *  - Table embeds are STATIC snapshots the server fetched — plain HTML tables,
 *    no live grid, no SQL editor, no query channel.
 *  - HTML embeds render in the same sandbox as the member view but with NO
 *    data bridge: nothing is posted into the frame, and messages out of it are
 *    ignored. A report shows only what its author baked into the file.
 *  - Video embeds play: publishing the Page publishes the videos it plays,
 *    served by `/p/<publicId>/videos/<id>` for exactly the Drive objects the
 *    current body names (and only if they are videos).
 *  - Markdown links are filtered: absolute http(s)/mailto links work; relative
 *    links (other bundle pages, files) render as plain text so the public page
 *    never links into — or reveals the existence of — unpublished content.
 *  - No link neighborhood, no comments, no members, no edit affordances.
 */

const IFRAME_SANDBOX =
  "allow-scripts allow-popups allow-popups-to-escape-sandbox allow-forms allow-modals allow-downloads";

export type PublicTableSnapshotProps = {
  id: string;
  title: string | null;
  fields: CollectionColumn[];
  rows: DbRow[];
  truncated: boolean;
};

export type PublicPageSegment =
  | { kind: "markdown"; text: string }
  | { kind: "html"; label: string; src: string; height: number | null; theme: EmbedScheme | null }
  | { kind: "table"; snapshot: PublicTableSnapshotProps }
  /** `src` is this publication's videos route for the object; `poster` is
   * already its asset URL, or null. */
  | { kind: "video"; label: string; src: string; poster: string | null };

const EXTERNAL_HREF = /^(https?:|mailto:)/i;
const EXTERNAL_SRC = /^(https?:|data:)/i;

/** `markdownComponents` with the public link/image policy layered on.
 *
 * `assetBase` is the published page's own anonymous asset prefix
 * (`/p/<publicId>/assets`). An image whose src names a file in the bundle is
 * served through it — the public asset route allowlists exactly the images
 * this body displays (`publicAssetTargets`), so a reader gets the screenshot
 * the page is about and nothing else in the bundle. LINKS stay dropped: a
 * relative link points at another Page, which is content the anonymous reader
 * has no grant to, and revealing its path would leak unpublished titles. */
function publicMarkdownComponentsFor(assetBase: string, paper = false): Components {
  return {
    ...(paper ? {} : markdownComponents),
    ...(paper ? { pre: MarkdownFigurePre } : {}),
    a: ({ href, children, ...rest }) => {
      if (typeof href === "string" && EXTERNAL_HREF.test(href)) {
        return (
          <a
            {...rest}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="text-primary underline underline-offset-2 hover:opacity-80"
          >
            {children}
          </a>
        );
      }
      // A relative link points inside the bundle — content the anonymous reader
      // has no grant to. Keep the label, drop the destination.
      return <span>{children}</span>;
    },
    img: ({ src: raw, alt }) => {
      if (typeof raw !== "string") return null;
      const { src, width } = splitImageWidth(raw);
      // A video on the web, written as an image: already public, so it plays.
      if (isVideoUrl(src)) return <PageVideoPlayer src={src} label={alt ?? ""} />;
      const path = bundleImageTarget(src);
      const resolved = path
        ? `${assetBase}/${path.split("/").map((s) => encodeURIComponent(s)).join("/")}`
        : EXTERNAL_SRC.test(src)
          ? src
          : null;
      if (!resolved) return null;
      // eslint-disable-next-line @next/next/no-img-element
      return <img {...pageImageWidthProps(width)} src={resolved} alt={alt ?? ""} className="page-image my-3 max-w-full rounded-md" />;
    },
    p: pageParagraph(paper ? undefined : markdownComponents.p),
  };
}

function cellText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function TableSnapshot({ snapshot, paper = false }: { snapshot: PublicTableSnapshotProps; paper?: boolean }): React.ReactElement {
  const t = useT();
  if (snapshot.title === null) {
    return (
      <p className="rounded-lg border border-dashed border-border px-4 py-3 text-sm text-muted-foreground">
        {t("This table is no longer available.")}
      </p>
    );
  }
  const columns =
    snapshot.fields.length > 0
      ? snapshot.fields.map((field) => field.name)
      : [...new Set(snapshot.rows.flatMap((row) => Object.keys(row.cells)))];
  return (
    <figure className={paper ? "" : "overflow-hidden rounded-lg border border-border"}>
      <figcaption className="flex items-center gap-1.5 border-b border-border bg-muted/40 px-3 py-1.5 text-xs font-medium">
        <TablesIcon className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="truncate">{snapshot.title}</span>
      </figcaption>
      <div className={paper ? "" : "max-h-[420px] overflow-auto"}>
        <table className="w-full border-collapse text-[12px]">
          <thead className="sticky top-0 bg-muted/60">
            <tr>
              {columns.map((column) => (
                <th key={column} className="border-b px-2 py-1.5 text-left font-medium">
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {snapshot.rows.map((row) => (
              <tr key={row.id}>
                {columns.map((column) => (
                  <td key={column} className="border-b px-2 py-1.5 align-top">
                    {cellText(row.cells[column])}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {snapshot.rows.length === 0 && (
          <p className="px-3 py-3 text-sm text-muted-foreground">{t("No rows yet.")}</p>
        )}
      </div>
      {snapshot.truncated && (
        <p className="border-t border-border bg-muted/40 px-3 py-1.5 text-[11px] text-muted-foreground">
          {t("Showing the first {count} rows.").replace("{count}", String(snapshot.rows.length))}
        </p>
      )}
    </figure>
  );
}

function HtmlEmbed({
  label,
  src,
  height,
  scheme,
  paper = false,
}: {
  label: string;
  src: string;
  height: number | null;
  /** The scheme the embed's line chose, else the page's (embed-theme.ts). */
  scheme: EmbedScheme;
  paper?: boolean;
}): React.ReactElement {
  // The height the page's embed line carries, same as the member view; an
  // anonymous reader's drag adjusts only their own view.
  const embedHeight = useEmbedHeight(height);
  return (
    <figure className={cn("relative overflow-hidden rounded-lg border border-border", paper && "flex h-full flex-col")}>
      <figcaption className="flex items-center gap-1 border-b border-border bg-muted/40 px-3 py-1.5 text-xs font-medium">
        <AssetsIcon className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="truncate">{label}</span>
      </figcaption>
      <iframe
        src={`${src}${src.includes("?") ? "&" : "?"}${EMBED_THEME_PARAM}=${scheme}`}
        title={label}
        sandbox={IFRAME_SANDBOX}
        referrerPolicy="no-referrer"
        className={cn("w-full border-0 bg-[Canvas]", paper && "min-h-0 flex-1", embedHeight.resizing && "pointer-events-none")}
        style={{ colorScheme: scheme, ...(paper ? {} : { height: embedHeight.height }) }}
      />
      {!paper && <EmbedResizeHandle control={embedHeight} />}
    </figure>
  );
}

function scalarString(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return null;
}

/** Frontmatter fields the properties strip should not repeat (own UI / noise). */

export function PublicPageView({
  title,
  type,
  frontmatter,
  segments,
  assetBase,
}: {
  title: string;
  type: string;
  frontmatter: Record<string, unknown>;
  segments: PublicPageSegment[];
  /** This publication's anonymous asset prefix, `/p/<publicId>/assets`. */
  assetBase: string;
}): React.ReactElement {
  const t = useT();
  const format = readPageFormat(frontmatter);
  const visibility = readPageVisibility(frontmatter);
  // Embeds follow the page: light on a paper sheet, the site's own light or
  // dark on a flowing page — unless their line chose one.
  const appScheme = useAppScheme();
  const components = React.useMemo(() => publicMarkdownComponentsFor(assetBase, format !== "continuous"), [assetBase, format]);
  const tags = Array.isArray(frontmatter.tags)
    ? (frontmatter.tags as unknown[]).filter((v): v is string => typeof v === "string")
    : [];
  const properties = Object.entries(frontmatter).filter(
    ([key, value]) => !SYSTEM_PAGE_PROPERTIES.has(key) && scalarString(value) !== null,
  );

  if (format !== "continuous") {
    const size = pageDimensions(format);
    const pageTitle = !title || isGeneratedTitle(title) ? t("Untitled") : title;
    const renderSegment = (index: number) => {
      const segment = segments[index];
      return segment?.kind === "table" ? <TableSnapshot paper snapshot={segment.snapshot} /> : segment?.kind === "html"
        ? <div data-paper-embed={String(index)} style={{ height: Math.min((segment.height ?? EMBED_HEIGHT_DEFAULT) + 36, (size.height - size.margin * 2) * 96 / 25.4 - 32) }} />
        // A video takes the sheet's width at 16:9, like the member view's sheet.
        : segment?.kind === "video" ? <div data-paper-embed={String(index)} style={{ height: Math.min(Math.round((size.width - size.margin * 2) * 96 / 25.4 * 9 / 16), (size.height - size.margin * 2) * 96 / 25.4 - 32) }} /> : null;
    };
    return <><PaginatedPage format={format} title={pageTitle} renderEmbed={(id) => {
      const segment = segments[Number(id)];
      if (segment?.kind === "video") return <PageVideoPlayer fill src={segment.src} poster={segment.poster ?? undefined} label={segment.label} />;
      return segment?.kind === "html" ? <HtmlEmbed paper label={segment.label} src={segment.src} height={segment.height}
        scheme={segment.theme ?? PAPER_SCHEME} /> : null;
    }}>
      {visibility.metadata && type !== "Page" && <div className="paper-type">{type}</div>}
      <h1>{pageTitle}</h1>
      {visibility.metadata && (tags.length > 0 || properties.length > 0) && <dl className="paper-properties">
        {tags.length > 0 && <div className="paper-property"><dt>{t("Tags")}</dt><dd>{tags.join(" · ")}</dd></div>}
        {properties.map(([key, value]) => <div key={key} className="paper-property"><dt>{key}</dt><dd>{String(value)}</dd></div>)}
      </dl>}
      {segments.map((segment, index) => segment.kind === "markdown" ? <ReactMarkdown key={index} remarkPlugins={[remarkGfm]} components={components}>{segment.text}</ReactMarkdown> : <React.Fragment key={index}>{renderSegment(index)}</React.Fragment>)}
    </PaginatedPage><footer className="border-t px-6 py-4 text-center text-xs text-muted-foreground">{t("Published with Agent OS")}</footer></>;
  }

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col px-6 pb-16 pt-12 sm:px-8">
      {visibility.metadata && type !== "Page" && <span className="text-xs text-muted-foreground">{type}</span>}
      <h1 className="mt-2 text-4xl font-bold tracking-tight">
        {!title || isGeneratedTitle(title) ? t("Untitled") : title}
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
              <PropertyValue value={scalarString(value) ?? ""} />
            </div>
          ))}
        </div>
      )}

      <div className="mt-6 flex flex-col gap-4">
        {segments.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("This page has no content yet.")}</p>
        ) : (
          segments.map((segment, i) =>
            segment.kind === "markdown" ? (
              <div key={i} className="prose-sm max-w-none text-sm leading-relaxed">
                <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
                  {segment.text}
                </ReactMarkdown>
              </div>
            ) : segment.kind === "html" ? (
              <HtmlEmbed key={i} label={segment.label} src={segment.src} height={segment.height} scheme={segment.theme ?? appScheme} />
            ) : segment.kind === "video" ? (
              <PageVideoPlayer key={i} src={segment.src} poster={segment.poster ?? undefined} label={segment.label} />
            ) : (
              <TableSnapshot key={i} snapshot={segment.snapshot} />
            ),
          )
        )}
      </div>

      <footer className="mt-16 border-t pt-4 text-xs text-muted-foreground">
        {t("Published with Agent OS")}
      </footer>
    </div>
  );
}
