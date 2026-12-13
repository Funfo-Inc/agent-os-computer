import { Pin } from "lucide-react";
import * as React from "react";

import { glyphForKind, glyphPath, PIXEL_GLYPH_SIZE } from "./project-graph-glyphs";
import { wrapLabel, type GraphSpoke, type PlacedNode } from "./project-graph-layout";
import type { GraphEntity } from "./project-graph-model";
import { slotColor } from "./project-graph-theme";

/**
 * How the graph's things are drawn, apart from pan, zoom and selection. The working
 * canvas uses these, and so does the homepage's illustration of it, so the two can't
 * drift apart.
 */

const OUT_MARKER = "project-graph-arrow-out";
const IN_MARKER = "project-graph-arrow-in";
const PARENT_MARKER = "project-graph-arrow-parent";
const ROOT_RING = "project-graph-root-ring";

const FONT_SIZE: Record<PlacedNode["mark"], number> = { root: 12, focus: 12, hub: 11, named: 10, dot: 0 };
const MAX_LABEL_LINES = 3;

export type GraphMarkEntity = Pick<GraphEntity, "id" | "kind" | "title" | "slot" | "pinned" | "linksIn" | "linksOut">;

/** How wide a name can run inside a circle of this size, in half-全角 units. The
 * same mark comes in more than one size: the Project is smaller as a parent in
 * Focus than at the center of the overview. */
function labelUnits(r: number, fontSize: number): number {
  return Math.floor((r * 2 * 0.8) / (fontSize / 2));
}

function linkCount(entity: GraphMarkEntity): number {
  return entity.linksIn.length + entity.linksOut.length;
}

export function LinkBadge({
  entity,
  x,
  y,
}: {
  entity: Pick<GraphEntity, "linksIn" | "linksOut">;
  x: number;
  y: number;
}): React.ReactElement | null {
  const incoming = entity.linksIn.length;
  const outgoing = entity.linksOut.length;
  if (incoming + outgoing === 0) return null;
  const parts = (incoming > 0 ? String(incoming).length + 1 : 0) + (outgoing > 0 ? String(outgoing).length + 1 : 0);
  const width = parts * 5.6 + (incoming > 0 && outgoing > 0 ? 5 : 0) + 10;
  return (
    <g transform={`translate(${x} ${y})`}>
      <rect x={-width / 2} y={-7} width={width} height={14} rx={7} fill="var(--card)" stroke="var(--border)" />
      <text textAnchor="middle" y={3.2} fontSize={9} fontWeight={500} fill="var(--foreground)" style={{ fontVariantNumeric: "tabular-nums" }}>
        {incoming > 0 && (
          <>
            <tspan fill="var(--graph-link-in)">→</tspan>
            {incoming}
          </>
        )}
        {incoming > 0 && outgoing > 0 && " "}
        {outgoing > 0 && (
          <>
            {outgoing}
            <tspan fill="var(--graph-link-out)">→</tspan>
          </>
        )}
      </text>
    </g>
  );
}

function NodeGlyph({ entity, y, size }: { entity: GraphMarkEntity; y: number; size: number }): React.ReactElement {
  const scale = size / PIXEL_GLYPH_SIZE;
  return (
    <path
      d={glyphPath(glyphForKind(entity.kind))}
      transform={`translate(${-size / 2} ${y}) scale(${scale})`}
      fill="var(--muted-foreground)"
      shapeRendering="crispEdges"
    />
  );
}

/** A pin sits on the edge of the circle, top right, in the brand's amber. */
function PinBadge({ r }: { r: number }): React.ReactElement {
  const center = r * Math.SQRT1_2;
  if (r < 12) {
    return <circle cx={center} cy={-center} r={3.5} fill="var(--unread)" stroke="var(--background)" strokeWidth={1} />;
  }
  return (
    <g transform={`translate(${center} ${-center})`}>
      <circle r={8} fill="var(--unread)" stroke="var(--background)" strokeWidth={1.5} />
      <Pin x={-4.5} y={-4.5} width={9} height={9} stroke="var(--unread-foreground)" strokeWidth={2.5} />
    </g>
  );
}

export const GraphNodeMark = React.memo(function GraphNodeMark({
  node,
  entity,
  dimmed,
  selected,
  kicker,
}: {
  node: PlacedNode;
  entity: GraphMarkEntity;
  dimmed: boolean;
  selected: boolean;
  kicker: string | null;
}): React.ReactElement {
  const color = slotColor(entity.slot);
  const { r, mark } = node;
  const isDot = mark === "dot";
  const fontSize = FONT_SIZE[mark];
  const lines = isDot ? [] : wrapLabel(entity.title, labelUnits(r, fontSize), MAX_LABEL_LINES);
  const count = linkCount(entity);
  // The glyph or kicker and the name, centered in the circle as one block.
  const lineHeight = fontSize * 1.2;
  const headHeight = kicker ? 10 : mark === "named" ? 10 : 12;
  const top = -(headHeight + 3 + lines.length * lineHeight) / 2;
  const firstBaseline = top + headHeight + 3 + fontSize * 0.85;
  return (
    <g
      data-graph-node={entity.id}
      transform={`translate(${node.x} ${node.y})`}
      opacity={dimmed ? 0.22 : 1}
      style={{ transition: "opacity 120ms ease" }}
      className="cursor-pointer"
    >
      {/* Bigger than the mark, so a dot can actually be hit. */}
      {isDot && <circle r={r + 4} fill="transparent" />}
      {selected && <circle r={r + 5} fill="none" stroke="var(--foreground)" strokeWidth={1.5} />}
      {mark === "focus" && <circle r={r + 6} fill="none" stroke="var(--muted-foreground)" strokeWidth={1} />}
      {mark === "root" ? (
        <circle r={r} fill="var(--card)" stroke={`url(#${ROOT_RING})`} strokeWidth={2.5} />
      ) : isDot ? (
        <circle
          r={r}
          fill={`color-mix(in oklab, ${color} 30%, var(--background))`}
          stroke={color}
          strokeWidth={1.25}
        />
      ) : (
        <circle r={r} fill="var(--card)" stroke={color} strokeWidth={mark === "focus" ? 2 : 1.5} />
      )}
      {isDot && count > 0 && (
        <text
          textAnchor="middle"
          y={2.8}
          fontSize={count > 99 ? 6.5 : 8}
          fontWeight={500}
          fill="var(--foreground)"
          className="pointer-events-none group-data-[far=true]/graph:hidden"
          style={{ fontVariantNumeric: "tabular-nums" }}
        >
          {count}
        </text>
      )}
      {!isDot && (
        <>
          {kicker ? (
            <text textAnchor="middle" y={top + 8} fontSize={9} fontWeight={500} letterSpacing={0.3} fill="var(--muted-foreground)">
              {kicker}
            </text>
          ) : (
            <NodeGlyph entity={entity} y={top} size={headHeight} />
          )}
          <text textAnchor="middle" fontSize={fontSize} fontWeight={500} fill="var(--foreground)">
            {lines.map((line, index) => (
              <tspan key={index} x={0} y={firstBaseline + index * lineHeight}>
                {line}
              </tspan>
            ))}
          </text>
          {mark !== "root" && <LinkBadge entity={entity} x={0} y={-r - 9} />}
        </>
      )}
      {entity.pinned && <PinBadge r={r} />}
    </g>
  );
});

/** The structure: a dashed line from the Project to a branch, a faint one in the
 * branch's color to what's inside it, or an arrow from a parent in Focus. */
export function GraphSpokePath({
  kind,
  d,
  slot,
}: {
  kind: GraphSpoke["kind"];
  d: string;
  slot: number | null;
}): React.ReactElement {
  if (kind === "branch") {
    return <path d={d} stroke="var(--muted-foreground)" strokeWidth={1} strokeDasharray="3 4" opacity={0.55} />;
  }
  if (kind === "parent") {
    return <path d={d} stroke="var(--graph-parent)" strokeWidth={1.75} markerEnd={`url(#${PARENT_MARKER})`} />;
  }
  return <path d={d} stroke={slotColor(slot)} strokeWidth={0.75} opacity={0.35} />;
}

/** A link of the active item: solid going out, dashed coming in. */
export function GraphLinkLine({
  line,
  direction,
  unit = 1,
  ...rest
}: {
  line: { x1: number; y1: number; x2: number; y2: number };
  direction: "out" | "in";
  /** Keeps the dashes in step with a stroke that's scaled against zoom. */
  unit?: number;
} & Omit<React.SVGProps<SVGLineElement>, "direction">): React.ReactElement {
  if (direction === "out") {
    return <line {...rest} {...line} stroke="var(--graph-link-out)" markerEnd={`url(#${OUT_MARKER})`} />;
  }
  return (
    <line
      {...rest}
      {...line}
      stroke="var(--graph-link-in)"
      strokeDasharray={`${5 * unit} ${4 * unit}`}
      markerEnd={`url(#${IN_MARKER})`}
    />
  );
}

/** Sized in stroke widths, so an arrow keeps pace with its line at any zoom. */
function ArrowMarker({ id, color }: { id: string; color: string }): React.ReactElement {
  return (
    <marker id={id} viewBox="0 0 8 8" refX={7} refY={4} markerWidth={4} markerHeight={4} orient="auto-start-reverse">
      <path d="M0 0 8 4 0 8z" fill={color} />
    </marker>
  );
}

/** What the marks refer to by id: one per `<svg>` that draws them. */
export function GraphDefs(): React.ReactElement {
  return (
    <defs>
      <linearGradient id={ROOT_RING} x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stopColor="var(--button-primary-start)" />
        <stop offset="100%" stopColor="var(--button-primary-end)" />
      </linearGradient>
      <ArrowMarker id={OUT_MARKER} color="var(--graph-link-out)" />
      <ArrowMarker id={IN_MARKER} color="var(--graph-link-in)" />
      <ArrowMarker id={PARENT_MARKER} color="var(--graph-parent)" />
    </defs>
  );
}
