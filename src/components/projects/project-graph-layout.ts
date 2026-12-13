import { GRAPH_ROOT_ID, type GraphEntity, type GraphModel } from "./project-graph-model";

/**
 * Where everything goes. Computed, not simulated: the same Project always draws
 * the same way, so a Page stays where you last saw it, and the structure reads at
 * a glance because position means something.
 *
 * Two arrangements. The overview puts the Project in the center, its branches on
 * a ring, and what's inside each branch as dots fanned out behind it; a small
 * Project names its second level too, since there is room and a dot says little.
 * Focus puts one thing in the center with its parent above, its children below,
 * what it links to beside it, and everything else as a ring of dots.
 *
 * Angles are in radians with y pointing down, as on screen, so -π/2 is up.
 */

export type GraphMark = "root" | "hub" | "named" | "dot" | "focus";

export type PlacedNode = { id: string; x: number; y: number; r: number; mark: GraphMark };

export type GraphSpoke = {
  from: string;
  to: string;
  /** branch: the Project to a branch. child: parent to what's inside. parent: focus's parent. */
  kind: "branch" | "child" | "parent";
};

export type GraphLayout = {
  nodes: PlacedNode[];
  byId: ReadonlyMap<string, PlacedNode>;
  spokes: GraphSpoke[];
  world: { w: number; h: number };
  /** What to open zoomed to, when that isn't the whole world. */
  fit: { x: number; y: number; w: number; h: number } | null;
};

const ROOT_R = 64;
const HUB_R = 44;
const NAMED_R = 34;
const DOT_R = 10;
const DOT_PITCH = 27;
/** The widest a branch's named children fan out, however much of the circle the
 * branch has: past this they wrap around behind other branches. */
const MAX_NAMED_FAN = 2.6;
/** Roomy enough for a link-count badge over a hub on the next tier in. */
const TIER_GAP = HUB_R * 2 + 18;
const HUB_PITCH = HUB_R * 2 + 26;
const NAMED_PITCH = NAMED_R * 2 + 10;
const MAX_FIRST_RING = 1800;
const WORLD_PAD = 72;

/** At or under this many things, the second level is named rather than dotted. */
export const NAME_SECOND_LEVEL_UNDER = 40;

type Sink = { nodes: PlacedNode[]; spokes: GraphSpoke[] };

function place(sink: Sink, id: string, x: number, y: number, r: number, mark: GraphMark): void {
  sink.nodes.push({ id, x, y, r, mark });
}

/** Rows of dots filling a wedge outward, each row centered on the wedge. */
function placeBand(
  sink: Sink,
  ids: readonly string[],
  center: number,
  span: number,
  startRadius: number,
): number {
  let index = 0;
  let row = 0;
  let radius = startRadius;
  while (index < ids.length) {
    radius = startRadius + row * DOT_PITCH * 0.92;
    const capacity = Math.max(1, Math.floor((span * radius) / DOT_PITCH));
    const count = Math.min(capacity, ids.length - index);
    const step = DOT_PITCH / radius;
    // Alternate full rows sit half a step over, so dots pack instead of lining up.
    const stagger = count === capacity && count > 1 && row % 2 === 1 ? step / 4 : 0;
    const first = center - (step * (count - 1)) / 2 + stagger;
    for (let k = 0; k < count; k += 1) {
      const angle = first + k * step;
      place(sink, ids[index + k]!, radius * Math.cos(angle), radius * Math.sin(angle), DOT_R, "dot");
    }
    index += count;
    row += 1;
  }
  return radius;
}

function allBelow(model: GraphModel, item: GraphEntity): string[] {
  const ids: string[] = [];
  const walk = (current: GraphEntity) => {
    for (const id of current.childIds) {
      ids.push(id);
      const child = model.byId.get(id);
      if (child) walk(child);
    }
  };
  walk(item);
  return ids;
}

function finish(sink: Sink, fitReach?: number): GraphLayout {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const node of sink.nodes) {
    minX = Math.min(minX, node.x - node.r);
    minY = Math.min(minY, node.y - node.r);
    maxX = Math.max(maxX, node.x + node.r);
    maxY = Math.max(maxY, node.y + node.r);
  }
  const nodes = sink.nodes.map((node) => ({
    ...node,
    x: node.x - minX + WORLD_PAD,
    y: node.y - minY + WORLD_PAD,
  }));
  return {
    nodes,
    byId: new Map(nodes.map((node) => [node.id, node])),
    spokes: sink.spokes,
    world: { w: maxX - minX + WORLD_PAD * 2, h: maxY - minY + WORLD_PAD * 2 },
    fit:
      fitReach === undefined
        ? null
        : {
            x: -fitReach - minX + WORLD_PAD,
            y: -fitReach - minY + WORLD_PAD,
            w: fitReach * 2,
            h: fitReach * 2,
          },
  };
}

export function layoutOverview(model: GraphModel): GraphLayout {
  const sink: Sink = { nodes: [], spokes: [] };
  place(sink, GRAPH_ROOT_ID, 0, 0, ROOT_R, "root");

  const branches = model.root.childIds.map((id) => model.byId.get(id)!);
  const count = branches.length;
  if (count === 0) return finish(sink);

  const nameSecondLevel = model.root.descendants <= NAME_SECOND_LEVEL_UNDER;
  // A branch's share of the circle grows with what's inside it, damped, so one
  // huge Table can't squeeze every other branch into a sliver.
  const weights = branches.map((branch) =>
    nameSecondLevel ? 1 + Math.sqrt(branch.childIds.length) : 2 + Math.min(14, Math.sqrt(branch.descendants)),
  );
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
  const spans = weights.map((weight) => (2 * Math.PI * weight) / totalWeight);
  const fans = spans.map((span) => Math.min(span * 0.9, MAX_NAMED_FAN));

  // Past a handful, branches alternate between three rings, so neighbors can sit
  // closer than two circles' width without touching. The last is nudged off the
  // first's ring, because they end up next to each other around the circle.
  const tiers = count > 8 ? 3 : 1;
  const tierOf = (index: number): number => {
    const tier = index % tiers;
    return count > 1 && index === count - 1 && tier === 0 && tiers > 1 ? 1 : tier;
  };
  let tightest = 2 * Math.PI;
  for (let index = 0; index < count; index += 1) {
    tightest = Math.min(tightest, (spans[index]! + spans[(index + 1) % count]!) / 2);
  }
  const firstRing = Math.min(
    MAX_FIRST_RING,
    Math.max(ROOT_R + HUB_R + 64, HUB_PITCH / (tightest * tiers)),
  );
  const outerRing = firstRing + (tiers - 1) * TIER_GAP;
  // Clear of the outermost hub and of the badge above it.
  const clusterStart = outerRing + HUB_R + 70;
  // Far enough out that the most crowded fan still has room for its circles.
  const secondRing = nameSecondLevel
    ? branches.reduce(
        (radius, branch, index) => Math.max(radius, (NAMED_PITCH * branch.childIds.length) / fans[index]!),
        clusterStart,
      )
    : clusterStart;

  let cursor = -Math.PI / 2 - spans[0]! / 2;
  branches.forEach((branch, index) => {
    const span = spans[index]!;
    const center = cursor + span / 2;
    const radius = firstRing + tierOf(index) * TIER_GAP;
    place(sink, branch.id, radius * Math.cos(center), radius * Math.sin(center), HUB_R, "hub");
    sink.spokes.push({ from: GRAPH_ROOT_ID, to: branch.id, kind: "branch" });

    if (nameSecondLevel) {
      const children = branch.childIds.map((id) => model.byId.get(id)!);
      const share = fans[index]! / Math.max(1, children.length);
      children.forEach((child, childIndex) => {
        const angle = center - fans[index]! / 2 + share * (childIndex + 0.5);
        place(sink, child.id, secondRing * Math.cos(angle), secondRing * Math.sin(angle), NAMED_R, "named");
        sink.spokes.push({ from: branch.id, to: child.id, kind: "child" });
        const below = allBelow(model, child);
        if (below.length > 0) {
          placeBand(sink, below, angle, share * 0.84, secondRing + NAMED_R + 44);
          for (const id of below) sink.spokes.push({ from: child.id, to: id, kind: "child" });
        }
      });
    } else {
      // Everything under the branch, however deep: Focus shows the real nesting,
      // and this way the overview always holds whatever the tree points at.
      const below = allBelow(model, branch);
      placeBand(sink, below, center, span * 0.84, clusterStart);
      for (const id of below) sink.spokes.push({ from: branch.id, to: id, kind: "child" });
    }
    cursor += span;
  });
  return finish(sink);
}

const FOCUS_R = 58;
const FOCUS_PARENT_DISTANCE = 220;
const FOCUS_CHILD_R = 34;
const FOCUS_LINKED_R = 30;
/** More children than this are dots: nobody reads twenty names in an arc. */
const FOCUS_NAMED_CHILDREN = 18;
const FOCUS_NAMED_LINKS = 12;

export function layoutFocus(model: GraphModel, focusId: string): GraphLayout {
  const focus = model.byId.get(focusId);
  if (!focus || focus === model.root) return layoutOverview(model);
  const sink: Sink = { nodes: [], spokes: [] };
  place(sink, focus.id, 0, 0, FOCUS_R, "focus");
  const placed = new Set<string>([focus.id]);
  let reach = FOCUS_PARENT_DISTANCE + HUB_R;

  if (focus.parentId) {
    const parent = model.byId.get(focus.parentId)!;
    place(sink, parent.id, 0, -FOCUS_PARENT_DISTANCE, parent === model.root ? 44 : HUB_R, parent === model.root ? "root" : "named");
    sink.spokes.push({ from: parent.id, to: focus.id, kind: "parent" });
    placed.add(parent.id);
  }

  const children = focus.childIds;
  for (const id of children) {
    placed.add(id);
    sink.spokes.push({ from: focus.id, to: id, kind: "child" });
  }
  if (children.length > FOCUS_NAMED_CHILDREN) {
    reach = Math.max(reach, placeBand(sink, children, Math.PI / 2, (Math.PI * 200) / 180, 170) + DOT_R);
  } else if (children.length > 0) {
    const spread = (Math.PI * 140) / 180;
    const radius = Math.max(210, ((FOCUS_CHILD_R * 2 + 14) * children.length) / spread);
    const step = children.length > 1 ? spread / (children.length - 1) : 0;
    const first = Math.PI / 2 - (step * (children.length - 1)) / 2;
    children.forEach((id, index) => {
      const angle = first + index * step;
      place(sink, id, radius * Math.cos(angle), radius * Math.sin(angle), FOCUS_CHILD_R, "named");
    });
    reach = Math.max(reach, radius + FOCUS_CHILD_R);
  }

  // What it links to sits beside it, named, because in this view that is the
  // question being asked. Any past the limit stay lit in the ring.
  const linked = [...new Set([...focus.linksOut, ...focus.linksIn])]
    .filter((id) => !placed.has(id) && id !== GRAPH_ROOT_ID)
    .slice(0, FOCUS_NAMED_LINKS);
  linked.forEach((id, index) => {
    placed.add(id);
    const rightSide = index % 2 === 0;
    const position = Math.floor(index / 2);
    // Above the horizontal, where the children aren't, and short of straight up,
    // where the parent is.
    const degrees = -20 - (position % 3) * 22;
    const angle = ((rightSide ? degrees : -180 - degrees) * Math.PI) / 180;
    const radius = 270 + Math.floor(position / 3) * (FOCUS_LINKED_R * 2 + 18);
    place(sink, id, radius * Math.cos(angle), radius * Math.sin(angle), FOCUS_LINKED_R, "named");
    reach = Math.max(reach, radius + FOCUS_LINKED_R);
  });

  const rest = [...model.byId.keys()].filter((id) => !placed.has(id) && id !== GRAPH_ROOT_ID);
  if (rest.length > 0) placeBand(sink, rest, -Math.PI / 2, 2 * Math.PI * 0.98, Math.max(reach + 80, 420));
  // Open on the neighborhood, which is why you focused. In a big Project the ring
  // would otherwise shrink it to fit, so the ring runs off the edges until zoomed
  // out; it says "everything else is out here", not what each dot is.
  return finish(sink, reach + 56);
}

const WIDE_CHAR = /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹯＀-｠￠-￦]/;

function charWidth(char: string): number {
  return WIDE_CHAR.test(char) ? 2 : 1;
}

/**
 * Up to `maxLines` lines that fit a circle, with an ellipsis if the name doesn't.
 * Width is counted so 全角 characters take two units: SVG text doesn't wrap, and
 * measuring every label would be slow for no visible gain. Latin breaks at a
 * space when one is near; Japanese breaks anywhere.
 */
export function wrapLabel(text: string, maxUnits: number, maxLines = 2): string[] {
  const chars = Array.from(text.replace(/\s+/g, " ").trim());
  const lines: string[] = [];
  let index = 0;
  while (index < chars.length && lines.length < maxLines) {
    let units = 0;
    let end = index;
    let lastSpace = -1;
    while (end < chars.length && units + charWidth(chars[end]!) <= maxUnits) {
      units += charWidth(chars[end]!);
      if (chars[end] === " ") lastSpace = end;
      end += 1;
    }
    if (end < chars.length && lastSpace > index) end = lastSpace;
    lines.push(chars.slice(index, end).join("").trim());
    index = end;
    while (chars[index] === " ") index += 1;
  }
  if (index < chars.length && lines.length > 0) {
    const last = Array.from(lines[lines.length - 1]!);
    let units = last.reduce((sum, char) => sum + charWidth(char), 0);
    while (last.length > 0 && units + 1 > maxUnits) units -= charWidth(last.pop()!);
    lines[lines.length - 1] = `${last.join("").trimEnd()}…`;
  }
  return lines;
}

/** The two ends of a line between circles: edge to edge, not center to center,
 * with an optional sideways offset so a link each way doesn't draw as one line. */
export function edgeBetween(
  from: Pick<PlacedNode, "x" | "y" | "r">,
  to: Pick<PlacedNode, "x" | "y" | "r">,
  offset = 0,
): { x1: number; y1: number; x2: number; y2: number } | null {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy);
  if (length <= from.r + to.r) return null;
  const ux = dx / length;
  const uy = dy / length;
  const sideX = -uy * offset;
  const sideY = ux * offset;
  return {
    x1: from.x + ux * from.r + sideX,
    y1: from.y + uy * from.r + sideY,
    x2: to.x - ux * (to.r + 3) + sideX,
    y2: to.y - uy * (to.r + 3) + sideY,
  };
}
