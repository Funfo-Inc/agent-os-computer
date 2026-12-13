"use client";

import * as React from "react";
import Link from "next/link";
import toast from "react-hot-toast";
import { ArrowUpRight, Download, Loader2, RotateCw } from "lucide-react";

import { AssetsIcon, TablesIcon } from "@/components/icons/emblems";
import { workspaceApiPath, useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { EMBED_CENTER_PARAM } from "@/lib/projects/embed-centering";
import { EMBED_THEME_PARAM, WIDGET_THEME_MESSAGE, type EmbedScheme } from "@/lib/projects/embed-theme";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n";

import { ProjectFindBar, useAppTextFinder, useProjectFind } from "./project-find";
import { useHtmlSheetBridge, type SheetFrame } from "./use-html-sheet-bridge";
import { EmbedResizeHandle, useEmbedHeight } from "./embed-resize-handle";
import { EmbedThemeToggle, useAppScheme, useEmbedScheme } from "./embed-theme-toggle";
import { saveWidgetExport } from "./widget-export";
import { HoverToolbar } from "./hover-toolbar";
import { LoadErrorPane } from "./load-error";
import { DB_TABLE_PATH_PREFIX, projectAssetApiPath, projectAssetViewerUrl, projectUrl } from "./project-paths";
import {
  HTML_EMBED_DATA_MESSAGE,
  HTML_EMBED_READY_MESSAGE,
  HTML_EMBED_RESULT_MESSAGE,
  htmlEmbedQueryFromMessage,
  type HtmlEmbedDataMessage,
  type HtmlEmbedResultMessage,
} from "./page-embeds";
import { useDbTableFeeds, useDbTablesQuery } from "./project-hooks";

/**
 * A Page's `[Label](html:<path>)` embed, rendered live (projects.md §4.3).
 * Agents write self-contained HTML reports into the Project bundle — a chart,
 * a rendered dashboard, a diagram — and reference them from a Page; this is
 * where those get shown instead of linked.
 *
 * The document loads through `/api/projects/:id/assets/*path`, which serves it
 * from our own origin under a CSP `sandbox` directive. The iframe repeats those
 * tokens WITHOUT `allow-same-origin`, so the report runs its scripts (charts,
 * sortable tables) inside an opaque origin: no control-plane cookies, no
 * same-origin fetch, no reach into the page around it. Matches how workspace
 * `outputs/*.html` previews are framed.
 *
 * The data bridge (§4.3): an embed whose target carried `?table=<id>` params
 * gets the named Tables' data pushed in over `postMessage` — fetched here,
 * with the reader's session, and re-sent whenever it changes (grid edits land
 * through the shared query cache; agent-side writes through the feed's poll).
 * Any embed may also ask for read-only SQL over the query channel: a
 * `funfo:embed-query` message is forwarded to the project's `tables-query`
 * endpoint (SELECT-only, runtime-enforced, rows capped) and answered with a
 * `funfo:embed-result`. Either way the frame stays unable to fetch anything
 * itself — it only receives what this component chooses to post.
 *
 * Height is the one thing a static embed cannot know, so the reader owns it:
 * a comfortable default with a one-click tall view. `fill` is the standalone
 * asset viewer's variant (project-asset-viewer.tsx): the frame fills the pane
 * instead, so the expand toggle and the open-in-new-tab link (which points AT
 * that viewer) both disappear.
 */
const IFRAME_SANDBOX =
  "allow-scripts allow-popups allow-popups-to-escape-sandbox allow-forms allow-modals allow-downloads";

const NO_TABLES: string[] = [];

export function ProjectHtmlEmbed({
  projectId,
  path,
  label,
  tables = NO_TABLES,
  tablesDeclared = true,
  overlay,
  captionActions,
  fill = false,
  paper = false,
  sheet,
  height = null,
  onHeightChange,
  theme = null,
  pageScheme,
  onThemeChange,
}: {
  projectId: string;
  path: string;
  label: string;
  /** Table ids from the embed target's `?table=` params — the data bridge. */
  tables?: string[];
  /**
   * Whether `tables` is what someone asked for — a page's `html:` embed, or
   * the `?table=` params it hands the viewer — rather than the viewer's blind
   * fallback of "every Table in the project". Only a declared feed is named in
   * the caption below: a guess must not tell the reader that a Table it picked
   * is this document's source, which is how a report that touches no data at
   * all ended up captioned with a table's name.
   */
  tablesDeclared?: boolean;
  /**
   * Floated over the document — the standalone viewer's discussion dock. It
   * lives inside the frame's own box (so it never covers the caption) but
   * outside the sandboxed iframe, where it stays the host's UI.
   */
  overlay?: React.ReactNode;
  /**
   * Host controls for the caption's action row, beside Reload. The standalone
   * viewer has no chrome of its own — the shell's breadcrumb names the file
   * and leads back — so what it still needs to offer goes here.
   */
  captionActions?: React.ReactNode;
  /** Fill the parent pane (the standalone asset viewer) instead of the
   * resizable card a page embed renders. */
  fill?: boolean;
  /** A fixed document canvas: in-flow caption, no resize handle. */
  paper?: boolean;
  sheet?: SheetFrame;
  /** The card's height as the page's embed line says it (`?height=`); null
   * opens at the default. Shared by everyone who opens the page. */
  height?: number | null;
  /** A writer settled on a height (null = back to the default): write it into
   * the page. Absent for a reader — their drag adjusts this view alone. */
  onHeightChange?: (height: number | null) => void;
  /** The scheme the page's embed line chose (`?theme=`); null follows the page. */
  theme?: EmbedScheme | null;
  /** What following the page means here: the slide's scheme on a fixed sheet.
   * Absent: the app's own light or dark. */
  pageScheme?: EmbedScheme;
  /** A writer toggled dark mode: write it into the page. Absent for a reader —
   * their toggle changes this view alone. */
  onThemeChange?: (theme: EmbedScheme) => void;
}): React.ReactElement {
  const t = useT();
  const workspaceSlug = useWorkspaceSlug();
  const fetchAsset = useWorkspaceApi();
  const assetPath = projectAssetApiPath(projectId, path);
  const exportRef = React.useRef<AbortController | null>(null);
  React.useEffect(() => () => exportRef.current?.abort(), [assetPath, workspaceSlug]);
  const [downloading, setDownloading] = React.useState(false);
  const appScheme = useAppScheme();
  const scheme = useEmbedScheme(theme, pageScheme ?? appScheme, onThemeChange);
  // Keep a loaded standalone widget mounted when changing its CSS palette.
  // A widget that builds colors in script can ask to start with the new theme.
  const [loadedScheme, setLoadedScheme] = React.useState<EmbedScheme | null>(null);
  const requestScheme = (fill && loadedScheme) || scheme.scheme;
  const { query: findQuery } = useProjectFind();
  // Drag the card's bottom edge to whatever fits. The height lives in the
  // page's embed line (embed-height.ts): a writer's drag is saved there for
  // everyone, a reader's adjusts only this view. The standalone viewer fills
  // its pane instead and shows no handle.
  const embedHeight = useEmbedHeight(height, onHeightChange);
  // The document travels control plane → runtime before the frame can paint,
  // which can take seconds on a cold path; until then the frame is a blank
  // rectangle. Show an explicit loading state so the wait reads as loading,
  // not as a broken embed.
  const [frameLoaded, setFrameLoaded] = React.useState(false);
  const usesDataBridge = React.useRef(false);
  // An iframe navigation is fire-and-forget: a failed load paints the
  // browser's error page — indistinguishable from a blank report inside a
  // sandboxed frame — and never retries; in browsers without a hard reload
  // (an IDE's embedded browser) not even the reader can heal it. So the
  // document is preflighted with a readable `fetch` first: a failure lands in
  // the shared error pane with a Retry, and the iframe only mounts after a
  // 200 — whose bytes its navigation then reuses straight from the HTTP cache
  // the preflight just warmed.
  const [docReady, setDocReady] = React.useState(false);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [attempt, setAttempt] = React.useState(0);
  const reload = () => {
    if (fill) setLoadedScheme(scheme.scheme);
    setAttempt((value) => value + 1);
  };
  // The standalone viewer gets the find bridge; a page embed gets its content
  // centered in the card (`embed-centering.ts`) — a short diagram in a tall
  // frame otherwise sits at the top with the frame empty below it — and the
  // page's scheme rather than the reader's system one (`embed-theme.ts`).
  const src = workspaceApiPath(
    workspaceSlug,
    `${assetPath}?${
      // Older standalone viewers overlaid their controls. A widget that made
      // room for those controls can use its normal inset with this toolbar.
      sheet ? "page_sheet=1&find_bridge=1&revision=" + encodeURIComponent(sheet.revision)
        : fill ? "find_bridge=1&toolbar=outside&snapshot_bridge=1" : `${EMBED_CENTER_PARAM}=1`
    }&${EMBED_THEME_PARAM}=${requestScheme}`,
  );
  const title = label.trim() || path;

  React.useEffect(() => {
    let cancelled = false;
    setFrameLoaded(false);
    usesDataBridge.current = false;
    setDocReady(false);
    setLoadError(null);
    (async () => {
      try {
        // A manual reload revalidates instead of trusting `max-age` — it is
        // also the reader's escape hatch to a report an agent just rewrote.
        const res = await fetch(src, { cache: attempt === 0 ? "default" : "no-cache" });
        if (cancelled) return;
        if (!res.ok) {
          let detail = `HTTP ${res.status}`;
          try {
            const body = (await res.json()) as { error?: string; asleep?: boolean };
            if (body.error) detail = `${detail} — ${body.error}`;
          } catch {
            // non-JSON error body — the status alone is the message
          }
          setLoadError(detail);
          return;
        }
        setDocReady(true);
      } catch (err) {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : String(err));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [src, attempt]);

  const { feeds, ready } = useDbTableFeeds(projectId, tables);
  // Serialized so "did the data change?" is one string compare — the feed
  // arrays are rebuilt every render, but a repost is owed only when the
  // content moved. Null until every subscription has settled once (sending a
  // half-loaded snapshot would flash empty tables into the report).
  const payloadJson =
    tables.length > 0 && ready
      ? JSON.stringify({
          type: HTML_EMBED_DATA_MESSAGE,
          tables: feeds.map((feed) => ({
            id: feed.id,
            title: feed.table?.title ?? null,
            fields: feed.table?.fields ?? [],
            rows: feed.rows,
          })),
        } satisfies HtmlEmbedDataMessage)
      : null;

  const frameRef = React.useRef<HTMLIFrameElement | null>(null);
  const lastFrameScheme = React.useRef<EmbedScheme | null>(null);
  const pendingTheme = React.useRef<EmbedScheme | null>(null);
  React.useEffect(() => {
    const target = frameRef.current?.contentWindow;
    if (!fill || !frameLoaded || !target || lastFrameScheme.current === scheme.scheme) return;
    lastFrameScheme.current = pendingTheme.current = scheme.scheme;
    target.postMessage({ type: WIDGET_THEME_MESSAGE, scheme: scheme.scheme }, "*");
  }, [fill, frameLoaded, scheme.scheme]);
  const reloadForScheme = React.useEffectEvent((requested: unknown) => {
    if (fill && pendingTheme.current === requested && requested === scheme.scheme) {
      pendingTheme.current = null;
      reload();
    }
  });
  useHtmlSheetBridge(frameRef, frameLoaded, sheet, findQuery);
  const findState = useAppTextFinder(frameRef, fill || sheet ? findQuery : "", frameLoaded);
  const loadedRef = React.useRef(false);
  const lastSentRef = React.useRef<string | null>(null);
  const payloadRef = React.useRef<string | null>(null);
  payloadRef.current = payloadJson;

  // `"*"` as target origin is required (the frame is opaque) and acceptable:
  // the payload is Table data the reader can already open in the grid, posted
  // into a document that same Project's contributors wrote.
  const postData = React.useCallback((force: boolean) => {
    const json = payloadRef.current;
    const target = frameRef.current?.contentWindow;
    if (!json || !target || !loadedRef.current) return;
    if (!force && json === lastSentRef.current) return;
    target.postMessage(JSON.parse(json) as unknown, "*");
    lastSentRef.current = json;
  }, []);

  // The query channel. `runQuery` (a stable mutateAsync) hits the project's
  // read-only SQL endpoint with the reader's session; the in-flight cap keeps
  // a buggy or hostile report from turning the reader's browser into a
  // query cannon — excess requests are answered with an error, not queued.
  const { runQuery, running } = useDbTablesQuery(projectId);
  const inFlightRef = React.useRef(0);
  const MAX_IN_FLIGHT = 4;
  const answerQuery = React.useCallback(
    async (request: { id: string; sql: string; limit?: number }) => {
      const respond = (message: HtmlEmbedResultMessage) =>
        frameRef.current?.contentWindow?.postMessage(message, "*");
      if (inFlightRef.current >= MAX_IN_FLIGHT) {
        respond({
          type: HTML_EMBED_RESULT_MESSAGE,
          id: request.id,
          error: `too many concurrent queries (max ${MAX_IN_FLIGHT}) — wait for a result before asking again`,
        });
        return;
      }
      inFlightRef.current += 1;
      try {
        const result = await runQuery({ sql: request.sql, limit: request.limit });
        respond({
          type: HTML_EMBED_RESULT_MESSAGE,
          id: request.id,
          columns: result.columns,
          rows: result.rows,
        });
      } catch (error) {
        respond({
          type: HTML_EMBED_RESULT_MESSAGE,
          id: request.id,
          error: error instanceof Error ? error.message : String(error),
        });
      } finally {
        inFlightRef.current -= 1;
      }
    },
    [runQuery],
  );

  // Everything the frame may say arrives here; anything else it posts is
  // ignored. Ready re-sends the push (the document may announce before its
  // `load` event, or after re-initializing); a query gets an answer. Nothing
  // the frame says can change data or start an agent run — a widget only
  // shows (docs/plans/assets-to-apps.md, "App actions removed").
  React.useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frameRef.current?.contentWindow) return;
      const data = event.data as { type?: unknown; scheme?: unknown } | null;
      if (data?.type === WIDGET_THEME_MESSAGE + "-reload") {
        reloadForScheme(data.scheme);
        return;
      }
      if (data && data.type === HTML_EMBED_READY_MESSAGE) {
        usesDataBridge.current = true;
        loadedRef.current = true;
        postData(true);
        return;
      }
      const query = htmlEmbedQueryFromMessage(data);
      if (query) {
        usesDataBridge.current = true;
        void answerQuery(query);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [postData, answerQuery]);

  // After every render: repost when the serialized data actually changed.
  React.useEffect(() => {
    postData(false);
  });

  const download = async () => {
    const frame = frameRef.current;
    const target = frame?.contentWindow;
    if (!target || inFlightRef.current > 0 || (exportRef.current && !exportRef.current.signal.aborted)) return;
    const controller = new AbortController();
    exportRef.current = controller;
    setDownloading(true);
    try {
      await saveWidgetExport({ projectId, path, title, tables: tablesDeclared ? tables : undefined,
        theme: theme ?? undefined, currentFrame: target, usedBridge: usesDataBridge.current }, fetchAsset, controller.signal);
    } catch {
      if (!controller.signal.aborted) toast.error(t("Could not download this file."));
    } finally {
      if (exportRef.current === controller) {
        exportRef.current = null;
        setDownloading(false);
      }
    }
  };

  // The same caption stays above the standalone document and appears on
  // hover for widgets embedded in a Page.
  const captionRow = (
    <>
      {/* The dashboard first — its name behind the mark the side nav gives
          Dashboards, so a reader meets the same emblem here as in the navigation —
          then, for a data-fed dashboard, the Tables feeding it, each linking to the live grid:
          "which Table feeds this?" is the question a reader actually has.
          Only a subscription someone wrote down is named there: a feed the
          viewer guessed must not claim a Table as this document's source. */}
      <span className="flex min-w-0 items-center gap-2 text-xs font-medium" title={path}>
        <span className="flex min-w-0 items-center gap-1">
          <AssetsIcon className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate">{title}</span>
        </span>
        {tablesDeclared && tables.length > 0 && ready
          ? feeds.map((feed) => (
              <Link
                key={feed.id}
                href={projectUrl(
                  workspaceSlug,
                  projectId,
                  "tables",
                  `${DB_TABLE_PATH_PREFIX}${feed.id}`,
                )}
                className="flex min-w-0 items-center gap-1 text-muted-foreground hover:underline"
              >
                <TablesIcon className="size-3.5 shrink-0" />
                <span className="truncate">{feed.table?.title ?? feed.id}</span>
              </Link>
            ))
          : null}
      </span>
      <div className="flex shrink-0 items-center gap-1">
        {fill && (
          <button type="button" onClick={download} disabled={downloading || !frameLoaded || !ready || running} title={t("Download HTML")} aria-label={t("Download HTML")}
            className="flex size-8 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50">
            {downloading ? <Loader2 className="size-3.5 animate-spin" /> : <Download className="size-3.5" />}
          </button>
        )}
        <EmbedThemeToggle control={scheme} />
        <button
          type="button"
          onClick={reload}
          className="flex items-center gap-1 rounded px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-background hover:text-foreground"
        >
          <RotateCw className="size-3.5" />
          {t("Reload")}
        </button>
        {!fill && (
          // The standalone asset viewer: the same document, same data feed,
          // but a full tab of its own. Opening the RAW file would be a dead
          // end for a data-fed report (no parent page, so no data — ever);
          // the viewer carries this embed's subscriptions in its URL.
          <a
            href={projectAssetViewerUrl(workspaceSlug, projectId, path, tables)}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-1 rounded px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-background hover:text-foreground"
          >
            <ArrowUpRight className="size-3.5" />
            {t("Open in new tab")}
          </a>
        )}
        {captionActions && <div className="ml-2 flex shrink-0 items-center">{captionActions}</div>}
      </div>
    </>
  );
  const toolbarClass = "flex items-center justify-between gap-2 border-b border-border/60 bg-background px-3 py-1.5 text-foreground";
  const embedToolbar = fill ? (
    <figcaption className={cn(toolbarClass, "shrink-0 print:hidden")}>
      {captionRow}
    </figcaption>
  ) : (
    <HoverToolbar className={toolbarClass}>
      {captionRow}
    </HoverToolbar>
  );

  return (
    <figure
      data-paper-pending={paper ? (!frameLoaded || !ready) && !loadError : undefined}
      data-paper-error={paper && loadError ? true : undefined}
      aria-label={title}
      className={cn(
        "relative overflow-hidden rounded-lg border border-border",
        // Filling a phone's pane edge to edge, the frame's own border and
        // corners would draw a box around the screen.
        (fill || paper) && "flex h-full flex-col",
        sheet && "rounded-none border-0",
        fill && "max-md:rounded-none max-md:border-0",
      )}
    >
      {!sheet && embedToolbar}
      {sheet && findQuery && <div className="absolute top-0 right-0 z-20"><ProjectFindBar query={findQuery} {...findState} /></div>}
      {fill && <ProjectFindBar query={findQuery} {...findState} />}
      <div
        className={cn("relative", fill || paper ? "min-h-0 flex-1" : embedHeight.resizing && "pointer-events-none")}
        style={fill || paper ? undefined : { height: embedHeight.height }}
      >
        {loadError ? (
          <LoadErrorPane
            message={loadError}
            onRetry={reload}
            className="flex h-full flex-col items-start justify-center gap-2 p-6"
          />
        ) : !frameLoaded ? (
          <div className="absolute inset-0 flex items-center justify-center gap-2 bg-muted/40 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            {t("Loading…")}
          </div>
        ) : null}
        {overlay}
        {docReady ? (
          <iframe
            ref={frameRef}
            src={src}
            title={title}
            sandbox={IFRAME_SANDBOX}
            referrerPolicy="no-referrer"
            onLoad={() => {
              // A (re)loaded document starts blank — force the send even when
              // the data last posted to the previous document is unchanged.
              loadedRef.current = true;
              if (fill) {
                lastFrameScheme.current = requestScheme;
                pendingTheme.current = null;
                setLoadedScheme(requestScheme);
              }
              setFrameLoaded(true);
              postData(true);
            }}
            // A page embed's canvas takes its scheme too, so a document that
            // sets no background of its own is not a white slab in dark mode.
            style={{ colorScheme: scheme.scheme }}
            className={cn(
              "h-full w-full border-0 bg-[Canvas]",
              // Keep the canvas out of view until the document paints —
              // pre-load it would flash a bright block in a dark-mode page.
              !frameLoaded && "opacity-0",
            )}
          />
        ) : null}
      </div>
      {!fill && !paper && <EmbedResizeHandle control={embedHeight} />}
    </figure>
  );
}
