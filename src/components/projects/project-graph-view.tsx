"use client";

import { ArrowLeft, Eye, EyeOff, List, Pin, RefreshCcw, Waypoints } from "lucide-react";
import * as React from "react";

import { PixelSprite } from "@/components/pixel-art/sprite";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

import { LoadErrorPane } from "./load-error";
import { ProjectGraphCanvas, type GraphCenterRequest } from "./project-graph-canvas";
import { ProjectGraphDetails } from "./project-graph-details";
import { GRAPH_EMPTY_GLYPH, glyphForKind } from "./project-graph-glyphs";
import { layoutFocus, layoutOverview } from "./project-graph-layout";
import { buildGraphModel, GRAPH_ROOT_ID } from "./project-graph-model";
import { GraphHoverPreview, PREVIEW_CARD_EST_HEIGHT, PREVIEW_CARD_WIDTH } from "./project-graph-preview";
import { ProjectGraphTree } from "./project-graph-tree";
import { useProjectGraph, useProjectReindex } from "./project-hooks";

/** Hovering must dwell this long before the preview fetch + card appear, so
 * sweeping the cursor across the graph doesn't fire a request per node. */
const HOVER_PREVIEW_DELAY_MS = 200;

type PreviewAnchor = { id: string; left: number; top: number };

function GraphLegend(): React.ReactElement {
  const t = useT();
  const row = (swatch: React.ReactNode, label: string) => (
    <li className="flex items-center gap-2" key={label}>
      <span className="flex w-10 shrink-0 items-center justify-center">{swatch}</span>
      <span>{label}</span>
    </li>
  );
  const line = (stroke: string, dash?: string) => (
    <svg width="24" height="8" aria-hidden className="shrink-0">
      <line x1="1" y1="4" x2="19" y2="4" stroke={stroke} strokeWidth="1.75" strokeDasharray={dash} />
      {dash !== "3 3" && <path d="M18 1l5 3-5 3z" fill={stroke} />}
    </svg>
  );
  return (
    <div className="mt-1.5 w-max max-w-72 rounded-lg border bg-card/90 p-2.5 text-[11px] text-muted-foreground shadow-sm backdrop-blur">
      <ul className="space-y-1">
        {row(
          <svg width="14" height="14" aria-hidden>
            <circle cx="7" cy="7" r="6" fill="var(--card)" stroke="var(--button-primary-end)" strokeWidth="2" />
          </svg>,
          t("This project"),
        )}
        {row(<PixelSprite grid={glyphForKind("page")} palette={{ "#": "currentColor" }} className="size-3" />, t("Page"))}
        {row(<PixelSprite grid={glyphForKind("folder")} palette={{ "#": "currentColor" }} className="size-3" />, t("Folder"))}
        {row(<PixelSprite grid={glyphForKind("table")} palette={{ "#": "currentColor" }} className="size-3" />, t("Table"))}
        {row(
          <svg width="14" height="14" aria-hidden>
            <circle cx="7" cy="7" r="5.5" fill="color-mix(in oklab, var(--graph-branch-1) 30%, var(--background))" stroke="var(--graph-branch-1)" />
          </svg>,
          t("Inside a branch (the number counts its links)"),
        )}
        {row(line("var(--graph-link-out)"), t("Links out of the selected item"))}
        {row(line("var(--graph-link-in)", "4 3"), t("Links into it"))}
        {row(line("var(--muted-foreground)", "3 3"), t("Parent to child"))}
        {row(
          <span className="whitespace-nowrap text-[9px] font-medium tabular-nums text-foreground">
            <span style={{ color: "var(--graph-link-in)" }}>→</span>4 14<span style={{ color: "var(--graph-link-out)" }}>→</span>
          </span>,
          t("Links in, links out"),
        )}
        {row(<Pin className="size-3" style={{ color: "var(--unread)" }} />, t("Pinned for agents"))}
      </ul>
    </div>
  );
}

/**
 * The project's knowledge graph: the Project in the center, its branches around
 * it, what's inside them fanned out behind, with the same things as a searchable
 * list beside it. Hover draws an item's links, a click keeps them and opens its
 * card, and Focus shows one item with its neighbors.
 */
export function ProjectGraphView({
  projectId,
  projectName,
  onOpenNode,
  canManage,
  viewToggle,
}: {
  projectId: string;
  projectName: string;
  onOpenNode: (path: string) => void;
  canManage: boolean;
  /** The Pages surface's Grid/List/Graph switch — rendered in this toolbar
   * when the graph is open as that surface's view, so the way back to the
   * card/list views sits where the way in was. */
  viewToggle?: React.ReactNode;
}): React.ReactElement {
  const t = useT();
  const [showRows, setShowRows] = React.useState(true);
  const { graph, loading, error, retry } = useProjectGraph(projectId, { rows: showRows });
  const { reindex, reindexing } = useProjectReindex(projectId);
  const [reindexError, setReindexError] = React.useState<string | null>(null);

  const model = React.useMemo(
    () => (graph ? buildGraphModel(graph.nodes, graph.edges, projectName) : null),
    [graph, projectName],
  );

  // A stack, so Back retraces how you got here rather than jumping to the top.
  const [focusStack, setFocusStack] = React.useState<string[]>([]);
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [hoverId, setHoverId] = React.useState<string | null>(null);
  const [centerRequest, setCenterRequest] = React.useState<GraphCenterRequest | null>(null);
  // Closed to start: open, it covers part of a graph that was fitted to the pane.
  const [legendOpen, setLegendOpen] = React.useState(false);
  const [phonePane, setPhonePane] = React.useState<"graph" | "list">("graph");

  const focusId = focusStack.at(-1) ?? null;
  const validFocusId = focusId && model?.byId.has(focusId) ? focusId : null;
  const layout = React.useMemo(() => {
    if (!model) return null;
    return validFocusId ? layoutFocus(model, validFocusId) : layoutOverview(model);
  }, [model, validFocusId]);

  // Hover preview: the pointer is tracked in a ref (no re-render per move);
  // the card anchors where the cursor was when the hover dwell elapsed.
  const canvasWrapRef = React.useRef<HTMLDivElement | null>(null);
  const pointerRef = React.useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const hoverTimerRef = React.useRef<number | null>(null);
  const [preview, setPreview] = React.useState<PreviewAnchor | null>(null);

  const clearHoverTimer = React.useCallback(() => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  }, []);
  React.useEffect(() => clearHoverTimer, [clearHoverTimer]);

  // Pointer moves arrive far more often than the node under them changes.
  const hoverRef = React.useRef<string | null>(null);
  const handleHover = React.useCallback(
    (id: string | null) => {
      if (hoverRef.current === id) return;
      hoverRef.current = id;
      setHoverId(id);
      clearHoverTimer();
      setPreview(null);
      if (!id || id === GRAPH_ROOT_ID) return;
      hoverTimerRef.current = window.setTimeout(() => {
        hoverTimerRef.current = null;
        const rect = canvasWrapRef.current?.getBoundingClientRect();
        const { x, y } = pointerRef.current;
        setPreview({
          id,
          left: Math.max(8, Math.min(x + 14, (rect?.width ?? Infinity) - PREVIEW_CARD_WIDTH - 8)),
          top: Math.max(8, Math.min(y + 14, (rect?.height ?? Infinity) - PREVIEW_CARD_EST_HEIGHT - 8)),
        });
      }, HOVER_PREVIEW_DELAY_MS);
    },
    [clearHoverTimer],
  );

  const handlePress = React.useCallback(
    (id: string | null) => {
      clearHoverTimer();
      setPreview(null);
      setSelectedId(id === GRAPH_ROOT_ID ? null : id);
    },
    [clearHoverTimer],
  );

  const pick = React.useCallback(
    (id: string) => {
      setSelectedId(id);
      setPhonePane("graph");
      setCenterRequest((current) => ({ id, nonce: (current?.nonce ?? 0) + 1 }));
    },
    [],
  );

  const focusOn = React.useCallback(
    (id: string) => {
      setFocusStack((stack) => (stack.at(-1) === id ? stack : [...stack, id]));
      setSelectedId(id);
      handleHover(null);
    },
    [handleHover],
  );

  const goBack = React.useCallback(() => {
    const next = focusStack.slice(0, -1);
    setFocusStack(next);
    setSelectedId(next.at(-1) ?? null);
  }, [focusStack]);

  React.useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (selectedId && selectedId !== focusId) setSelectedId(null);
      else if (focusStack.length > 0) goBack();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedId, focusId, focusStack.length, goBack]);

  if (error) {
    return <LoadErrorPane message={error} onRetry={retry} />;
  }

  const truncated = graph ? graph.truncated.nodes || graph.truncated.edges : false;
  const shown = graph ? graph.nodes.length + graph.edges.length : 0;
  const total = graph ? graph.totals.nodes + graph.totals.edges : 0;
  const isEmpty = !loading && (!graph || graph.nodes.length === 0);
  const selected = selectedId ? (model?.byId.get(selectedId) ?? null) : null;
  const previewEntity = preview ? (model?.byId.get(preview.id) ?? null) : null;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b px-4 py-2">
        {viewToggle}
        {graph && model && (
          <span className="whitespace-nowrap text-xs text-muted-foreground">
            {t("{nodes} items · {links} links", {
              nodes: graph.nodes.length,
              // Real links: a row belonging to its Table is shown by where it sits.
              links: [...model.byId.values()].reduce((total, item) => total + item.linksOut.length, 0),
            })}
          </span>
        )}
        <div className="ml-auto flex items-center gap-2">
          {truncated && graph && (
            <span className="text-xs text-muted-foreground">
              {t("Showing {shown} of {total} items", { shown, total })}
            </span>
          )}
          {reindexError && (
            <span className="text-xs text-destructive" title={reindexError}>
              {t("Rebuild failed")}
            </span>
          )}
          {!isEmpty && (
            <div className="flex rounded-md border p-0.5 md:hidden">
              <button
                type="button"
                aria-label={t("Graph")}
                aria-pressed={phonePane === "graph"}
                onClick={() => setPhonePane("graph")}
                className={cn("flex size-8 items-center justify-center rounded", phonePane === "graph" && "bg-muted")}
              >
                <Waypoints className="size-4" />
              </button>
              <button
                type="button"
                aria-label={t("List")}
                aria-pressed={phonePane === "list"}
                onClick={() => setPhonePane("list")}
                className={cn("flex size-8 items-center justify-center rounded", phonePane === "list" && "bg-muted")}
              >
                <List className="size-4" />
              </button>
            </div>
          )}
          {canManage && (
            <button
              type="button"
              disabled={reindexing}
              title={t("Rebuild index")}
              onClick={() => {
                setReindexError(null);
                reindex().catch((err: unknown) =>
                  setReindexError(err instanceof Error ? err.message : String(err)),
                );
              }}
              className="flex h-7 items-center gap-1.5 rounded-md border px-2 text-xs text-muted-foreground transition-colors hover:bg-muted disabled:opacity-60"
            >
              <RefreshCcw className={cn("size-3.5", reindexing && "animate-spin")} />
              <span className="max-md:hidden">{t("Rebuild index")}</span>
            </button>
          )}
          <button
            type="button"
            title={t("Show rows")}
            aria-pressed={showRows}
            onClick={() => setShowRows((v) => !v)}
            className={cn(
              "flex h-7 items-center gap-1.5 rounded-md border px-2 text-xs transition-colors hover:bg-muted",
              showRows ? "text-foreground" : "text-muted-foreground",
            )}
          >
            {showRows ? <Eye className="size-3.5" /> : <EyeOff className="size-3.5" />}
            <span className="max-md:hidden">{t("Show rows")}</span>
          </button>
        </div>
      </div>

      {loading ? (
        <Skeleton className="min-h-0 flex-1 rounded-none" />
      ) : isEmpty || !model || !layout ? (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
          <span className="flex size-12 items-center justify-center rounded-xl border bg-muted/40">
            <PixelSprite
              grid={GRAPH_EMPTY_GLYPH}
              palette={{ "#": "currentColor" }}
              className="size-6 text-muted-foreground"
            />
          </span>
          <p className="max-w-sm text-sm text-muted-foreground">
            {t("Nothing to map yet. Create pages and tables — and link them to each other — to see the graph.")}
          </p>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1">
          <div
            className={cn(
              "w-64 shrink-0 border-r max-md:w-full max-md:border-r-0",
              phonePane === "graph" && "max-md:hidden",
            )}
          >
            <ProjectGraphTree model={model} selectedId={selectedId} onSelect={pick} />
          </div>
          <div
            ref={canvasWrapRef}
            className={cn("relative min-h-0 min-w-0 flex-1", phonePane === "list" && "max-md:hidden")}
            onPointerMove={(event) => {
              const rect = canvasWrapRef.current?.getBoundingClientRect();
              if (rect) pointerRef.current = { x: event.clientX - rect.left, y: event.clientY - rect.top };
            }}
            onPointerLeave={() => handleHover(null)}
          >
            <ProjectGraphCanvas
              model={model}
              layout={layout}
              activeId={hoverId ?? selectedId ?? validFocusId}
              selectedId={selectedId}
              centerRequest={centerRequest}
              onPress={handlePress}
              onHover={handleHover}
            />
            <div className="pointer-events-none absolute left-3 top-3 z-10 flex flex-col items-start gap-2">
              {focusStack.length > 0 && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="pointer-events-auto bg-card/90 backdrop-blur"
                  onClick={goBack}
                >
                  <ArrowLeft className="size-3.5" />
                  {t("Back")}
                </Button>
              )}
              <div className="pointer-events-auto">
                <button
                  type="button"
                  aria-expanded={legendOpen}
                  onClick={() => setLegendOpen((open) => !open)}
                  className="rounded-md border bg-card/90 px-2 py-1 text-xs text-muted-foreground shadow-sm backdrop-blur hover:text-foreground max-md:min-h-10 max-md:px-3"
                >
                  {legendOpen ? t("Hide legend") : t("Legend")}
                </button>
                {legendOpen && <GraphLegend />}
              </div>
            </div>
            {selected && (
              <ProjectGraphDetails
                projectId={projectId}
                entity={selected}
                model={model}
                focused={validFocusId === selected.id}
                onOpen={onOpenNode}
                onFocus={focusOn}
                onSelect={pick}
                onClose={() => setSelectedId(null)}
              />
            )}
            {previewEntity && previewEntity.id !== selectedId && (
              <GraphHoverPreview
                projectId={projectId}
                entity={previewEntity}
                left={preview!.left}
                top={preview!.top}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
