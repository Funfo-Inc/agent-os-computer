"use client";

import * as React from "react";

import { DRAG_SLOP_PX } from "@/components/agents/canvas/drag-gesture";
import { PanZoomControls, usePanZoom } from "@/components/agents/canvas/pan-zoom-canvas";
import { useT } from "@/lib/i18n";

import { edgeBetween, type GraphLayout, type GraphSpoke } from "./project-graph-layout";
import { GraphDefs, GraphLinkLine, GraphNodeMark, GraphSpokePath } from "./project-graph-marks";
import { GRAPH_ROOT_ID, neighborhood, type GraphModel } from "./project-graph-model";

/**
 * The graph, drawn as SVG over a pan/zoom view shared with the org chart.
 *
 * Links aren't drawn until something is active: every Page carries its counts
 * instead, which is what lets a Project with thousands of links stay readable.
 * Pointer handling is delegated from the container rather than bound per node,
 * so a press is told from a pan in one place and a thousand dots cost no
 * listeners.
 */

/** Below this zoom a dot's number is a smudge. */
const DOT_NUMBER_MIN_ZOOM = 0.55;

/** Spokes grouped by source and kind into one path each, so a Table with a
 * thousand rows is one element to draw rather than a thousand lines. */
function spokeGroups(layout: GraphLayout, spokes: readonly GraphSpoke[]) {
  const groups = new Map<string, { kind: GraphSpoke["kind"]; from: string; d: string[] }>();
  for (const spoke of spokes) {
    const from = layout.byId.get(spoke.from);
    const to = layout.byId.get(spoke.to);
    if (!from || !to) continue;
    const line = edgeBetween(from, to);
    if (!line) continue;
    const key = `${spoke.kind}\0${spoke.from}`;
    let group = groups.get(key);
    if (!group) {
      group = { kind: spoke.kind, from: spoke.from, d: [] };
      groups.set(key, group);
    }
    group.d.push(`M${line.x1.toFixed(1)} ${line.y1.toFixed(1)}L${line.x2.toFixed(1)} ${line.y2.toFixed(1)}`);
  }
  return [...groups.values()];
}

const SpokeLayer = React.memo(function SpokeLayer({
  model,
  layout,
  dimmed,
}: {
  model: GraphModel;
  layout: GraphLayout;
  dimmed: boolean;
}): React.ReactElement {
  const groups = React.useMemo(() => spokeGroups(layout, layout.spokes), [layout]);
  return (
    <g opacity={dimmed ? 0.35 : 1} fill="none" style={{ transition: "opacity 120ms ease" }}>
      {groups.map((group) => (
        <GraphSpokePath
          key={`${group.kind}${group.from}`}
          kind={group.kind}
          d={group.d.join("")}
          slot={model.byId.get(group.from)?.slot ?? null}
        />
      ))}
    </g>
  );
});

function ActiveLinks({
  model,
  layout,
  activeId,
  zoom,
}: {
  model: GraphModel;
  layout: GraphLayout;
  activeId: string;
  zoom: number;
}): React.ReactElement | null {
  const entity = model.byId.get(activeId);
  const active = layout.byId.get(activeId);
  if (!entity || !active) return null;
  const twoWay = new Set(entity.linksOut.filter((id) => entity.linksIn.includes(id)));
  // The links are the point of this layer, so they keep their on-screen weight
  // when the graph is zoomed out, rather than thinning to a hair with it.
  const unit = 1 / Math.min(1, zoom);
  return (
    <g fill="none" strokeWidth={1.75 * unit} className="pointer-events-none">
      {entity.linksOut.map((id) => {
        const other = layout.byId.get(id);
        const line = other && edgeBetween(active, other, twoWay.has(id) ? 2.5 * unit : 0);
        return line ? <GraphLinkLine key={`o${id}`} line={line} direction="out" unit={unit} /> : null;
      })}
      {entity.linksIn.map((id) => {
        const other = layout.byId.get(id);
        const line = other && edgeBetween(other, active, twoWay.has(id) ? 2.5 * unit : 0);
        return line ? <GraphLinkLine key={`i${id}`} line={line} direction="in" unit={unit} /> : null;
      })}
    </g>
  );
}

const NodeLayer = React.memo(function NodeLayer({
  model,
  layout,
  lit,
  selectedId,
  projectKicker,
}: {
  model: GraphModel;
  layout: GraphLayout;
  lit: ReadonlySet<string> | null;
  selectedId: string | null;
  projectKicker: string;
}): React.ReactElement {
  return (
    <g>
      {layout.nodes.map((node) => {
        const entity = model.byId.get(node.id);
        if (!entity) return null;
        return (
          <GraphNodeMark
            key={node.id}
            node={node}
            entity={entity}
            dimmed={lit !== null && !lit.has(node.id)}
            selected={selectedId === node.id}
            kicker={node.id === GRAPH_ROOT_ID ? projectKicker : null}
          />
        );
      })}
    </g>
  );
});

function nodeIdAt(target: EventTarget | null): string | null {
  if (!(target instanceof Element)) return null;
  return target.closest("[data-graph-node]")?.getAttribute("data-graph-node") ?? null;
}

export type GraphCenterRequest = { id: string; nonce: number };

export function ProjectGraphCanvas({
  model,
  layout,
  activeId,
  selectedId,
  centerRequest,
  onPress,
  onHover,
}: {
  model: GraphModel;
  layout: GraphLayout;
  /** What the links are drawn for: hovered, else selected, else in focus. */
  activeId: string | null;
  selectedId: string | null;
  /** Bring this one to the middle, as when it's picked from the tree. */
  centerRequest: GraphCenterRequest | null;
  /** A click or tap, not a pan: the node under it, or null for the background. */
  onPress: (id: string | null) => void;
  onHover: (id: string | null) => void;
}): React.ReactElement {
  const t = useT();
  const panZoom = usePanZoom({ world: layout.world, zoomMin: 0.05, zoomMax: 3, fitMax: 1.25, fitPad: 32 });
  const { containerRef, view, backgroundHandlers, fitView, focusRect, zoomBy } = panZoom;

  const fitLayout = React.useCallback(() => {
    if (layout.fit) focusRect(layout.fit, 1.25);
    else fitView();
  }, [layout, focusRect, fitView]);

  // Fitting needs a size. A phone keeps this pane hidden until the list is
  // switched away from, so fit again when it first gets one.
  const hadSize = React.useRef(false);
  React.useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      const hasSize = element.clientWidth > 0 && element.clientHeight > 0;
      if (hasSize && !hadSize.current) fitLayout();
      hadSize.current = hasSize;
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [containerRef, fitLayout]);

  // Every new arrangement opens fitted. The hook only refits on a new world size,
  // which focusing can happen not to change.
  React.useEffect(() => {
    fitLayout();
  }, [fitLayout]);

  React.useEffect(() => {
    if (!centerRequest) return;
    const node = layout.byId.get(centerRequest.id);
    if (node) focusRect({ x: node.x - 240, y: node.y - 180, w: 480, h: 360 }, 1.1);
    // Only a new request moves the view; a re-layout refits above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [centerRequest]);

  const press = React.useRef<{ id: string | null; x: number; y: number } | null>(null);
  const pointers = React.useRef(new Set<number>());

  const lit = React.useMemo(() => (activeId ? neighborhood(model, activeId) : null), [model, activeId]);
  const far = view.k < DOT_NUMBER_MIN_ZOOM;

  return (
    <div
      ref={containerRef}
      className="project-graph-surface relative h-full w-full cursor-grab touch-none select-none overflow-hidden active:cursor-grabbing"
      onPointerDownCapture={(event) => {
        backgroundHandlers.onPointerDownCapture();
        // A first finger starts over, so one lost pointer-up can't block taps for good.
        if (event.isPrimary) pointers.current.clear();
        pointers.current.add(event.pointerId);
        const onControl = event.target instanceof Element && event.target.closest("button") !== null;
        // A second finger makes this a pinch, not a tap; a zoom button is neither.
        press.current =
          pointers.current.size === 1 && !onControl
            ? { id: nodeIdAt(event.target), x: event.clientX, y: event.clientY }
            : null;
      }}
      onPointerDown={backgroundHandlers.onPointerDown}
      onPointerMove={(event) => {
        backgroundHandlers.onPointerMove(event);
        if (event.pointerType === "mouse" && event.buttons === 0) onHover(nodeIdAt(event.target));
      }}
      onPointerUp={(event) => {
        backgroundHandlers.onPointerUp(event);
        pointers.current.delete(event.pointerId);
        const pressed = press.current;
        press.current = null;
        if (pressed && Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) <= DRAG_SLOP_PX) {
          onPress(pressed.id);
        }
      }}
      onPointerCancel={(event) => {
        backgroundHandlers.onPointerCancel(event);
        pointers.current.delete(event.pointerId);
        press.current = null;
      }}
      onPointerLeave={() => onHover(null)}
      onClickCapture={backgroundHandlers.onClickCapture}
    >
      {/* Hidden from assistive tech: hundreds of circles aren't a way to read this,
          and the list beside it holds the same things as real buttons. */}
      <svg className="absolute inset-0 h-full w-full" aria-hidden="true">
        <GraphDefs />
        <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`} className="group/graph" data-far={far}>
          <SpokeLayer model={model} layout={layout} dimmed={lit !== null} />
          {activeId && <ActiveLinks model={model} layout={layout} activeId={activeId} zoom={view.k} />}
          <NodeLayer model={model} layout={layout} lit={lit} selectedId={selectedId} projectKicker={t("Project")} />
        </g>
      </svg>
      <PanZoomControls
        view={view}
        zoomBy={zoomBy}
        fitView={fitView}
        className="absolute bottom-3 right-3 flex items-center gap-1 rounded-lg border bg-card/90 p-1 shadow-sm backdrop-blur"
      />
    </div>
  );
}
