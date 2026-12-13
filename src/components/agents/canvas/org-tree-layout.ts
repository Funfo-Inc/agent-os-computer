import type { Point, Rect } from "./sketch";

/** A member's agent leaf in the chart. `T` is the caller's agent shape. */
export type OrgAgentInput<T> = {
  id: string;
  name: string;
  agent: T;
  /**
   * A borrowed card: this lane's member uses the agent but doesn't own it, so
   * the same `id` also appears (undashed) in the owner's lane. The layout hangs
   * a lane's borrowed cards apart from the member's own, on a branch of their
   * own (see `LanePlan`). The canvas draws them dashed and keys their place in
   * the lane per lane instead of per agent.
   */
  shared?: boolean;
};

/** A human lane (or the synthetic "unassigned / workspace" lane). */
export type OrgMemberInput<T> = {
  /** Member user id, or `null` for the unassigned/workspace lane. */
  userId: string | null;
  name: string;
  avatarUrl?: string | null;
  agents: OrgAgentInput<T>[];
};

export type OrgChartInput<T> = {
  /** The 管理者 root (name + caller payload), or null if not present yet. */
  admin: { id: string; name: string; agent: T } | null;
  members: OrgMemberInput<T>[];
};

export type LaidOutAgent<T> = OrgAgentInput<T> & { rect: Rect };
export type LaidOutMember<T> = {
  userId: string | null;
  name: string;
  avatarUrl?: string | null;
  rect: Rect;
  agents: LaidOutAgent<T>[];
};
export type LaidOutAdmin<T> = { id: string; name: string; agent: T; rect: Rect } | null;

export type OrgEdge = {
  memberId: string | null;
  agent: { id: string; shared?: boolean };
  from: Rect;
  to: Rect;
  /**
   * The branch from the member card to this agent, as the corners of a path of
   * horizontal and vertical runs. Agents of one member share the first runs,
   * so drawing every branch draws the tree. `orgBranchPath` rounds the corners.
   */
  points: Point[];
};

export type OrgLayout<T> = {
  world: { w: number; h: number };
  admin: LaidOutAdmin<T>;
  members: LaidOutMember<T>[];
  edges: OrgEdge[];
};

// Card sizes and spacing in canvas coordinates.
const ADMIN = { w: 240, h: 96 };
const MEMBER = { w: 256, h: 64 };
const AGENT = { w: 248, h: 76 };
const MEMBER_GAP = 64;
/** Vertical gap between member ROWS once the roster wraps into a grid. */
const MEMBER_ROW_GAP = 88;
const PAD = 32;
/** Gap from a member card's bottom to the top of its agents. */
const MEMBER_TO_AGENT_GAP = 56;
/** How far below the member card a branch turns sideways to reach another column. */
const BAR_DROP = 28;
const AGENT_V_GAP = 12;
/** Gap between agents that sit side by side in a single row. */
const ROW_H_GAP = 24;
/** The gutter a trunk runs down, between the two columns of cards that hang off it. */
const TRUNK_GAP = 48;
/** Gap between two neighbouring trunks' cards. Wider than `TRUNK_GAP`, so each pair reads as one group. */
const LADDER_GAP = 96;
/** One column: the spine sits this far in from the member card's left edge… */
const STACK_SPINE_X = 28;
/** …and the cards start this far in. */
const STACK_INDENT = 52;
const STACK_TOP_GAP = 20;
/** Between a member's own agents and the shared ones beside them. */
const SIDE_GAP = 64;
/** Between the own agents and the shared ones under them, in one column. */
const BELOW_GAP = 28;
/** Agents that still sit in one row. A team of people keeps lanes narrow and alike. */
const ROW_MAX_SOLO = 3;
const ROW_MAX_TEAM = 2;
const MAX_TRUNKS = 3;
/** Most columns of agent cards one lane ever has. */
export const MAX_AGENT_COLS = MAX_TRUNKS * 2;
/** A trunk carries at least two rows of agents. */
const MIN_PER_TRUNK = 4;
/**
 * One more trunk must show the lane this much larger before it is worth the
 * wider lane: on a near tie, fewer trunks read more simply.
 */
const TRUNK_GAIN = 1.05;
/** Corner radius of a branch. Half of the shortest run it has to fit in. */
export const BRANCH_RADIUS = 12;
/**
 * Viewport shape the wrap rule optimizes fit-to-view zoom for. The canvas fills
 * a typical wide desktop window, so a roster whose bounds are much wider than
 * this reads as a long thin strip at fit zoom.
 */
const TARGET_VIEW_ASPECT = 16 / 9;
/** The wide-desktop aspect the wrap rules assume unless the canvas says otherwise. */
export const DEFAULT_VIEW_ASPECT = TARGET_VIEW_ASPECT;
/**
 * Wrapping must beat the single row's fit zoom by this factor before it kicks
 * in — a marginal gain isn't worth trading a clean row for a ragged grid.
 */
const WRAP_GAIN = 1.15;
/**
 * Width of the frame the wrap rule sizes the chart for: the HQ pane in a
 * desktop window, or a phone when the frame is portrait. The canvas never fits
 * above 100%, so a row that fits this frame at full size gains nothing by
 * wrapping.
 */
const NOMINAL_VIEW_W = { landscape: 1440, portrait: 390 };

type FocusRow = { top: number; height: number };

/**
 * How one member's agents hang under their card.
 *
 * - `focused`: one team, with the pane width and measured name heights.
 * - `row`: a few agents side by side, each fed from above.
 * - `ladder`: agents hang left and right of a trunk that drops from the member
 *   card. A long roster gets several trunks, with the agents split evenly.
 * - `stack`: one column right of a spine, for a frame too narrow for two.
 */
type LaneShape =
  | { kind: "focused"; count: number; cols: number; cardW: number; rows: FocusRow[] }
  | { kind: "none" }
  | { kind: "row"; count: number }
  | { kind: "ladder"; perTrunk: number[] }
  | { kind: "stack"; count: number };

type ShapeRules = {
  /** Most agents drawn side by side before they hang off a trunk. */
  rowMax: number;
  /** Most columns of agent cards the frame has room for. */
  maxCols: number;
  /** Width / height of the frame a lane is shaped for. */
  aspect: number;
};

function shapeRules(memberCount: number, aspect: number, maxAgentCols?: number): ShapeRules {
  // Unless the canvas says how much room there is, a very tall frame is a phone.
  const byAspect = aspect < 0.75 ? 1 : MAX_AGENT_COLS;
  return {
    rowMax: memberCount <= 1 ? ROW_MAX_SOLO : ROW_MAX_TEAM,
    maxCols: Math.max(1, maxAgentCols ?? byAspect),
    aspect,
  };
}

function ladder(count: number, trunks: number): LaneShape {
  const perTrunk = Array.from(
    { length: trunks },
    (_, i) => Math.floor(count / trunks) + (i < count % trunks ? 1 : 0),
  );
  return { kind: "ladder", perTrunk };
}

/** How large a whole lane shows in a frame of this aspect. Only compares shapes. */
function laneFit(shape: LaneShape, aspect: number): number {
  const { w, h } = blockSize(shape);
  return Math.min(aspect / (w + PAD * 2), 1 / (h + PAD * 2));
}

function laneShape(count: number, rules: ShapeRules): LaneShape {
  if (count <= 0) return { kind: "none" };
  if (rules.maxCols === 1) return { kind: "stack", count };
  if (count <= Math.min(rules.rowMax, rules.maxCols)) return { kind: "row", count };
  // One trunk until the lane is so tall that it would show larger split over
  // more: 37 agents on one trunk are 19 rows, and on two they are 10.
  const maxTrunks = Math.max(
    1,
    Math.min(MAX_TRUNKS, Math.floor(rules.maxCols / 2), Math.floor(count / MIN_PER_TRUNK)),
  );
  let best = ladder(count, 1);
  let bestFit = laneFit(best, rules.aspect);
  for (let trunks = 2; trunks <= maxTrunks; trunks += 1) {
    const shape = ladder(count, trunks);
    const fit = laneFit(shape, rules.aspect);
    if (fit > bestFit * TRUNK_GAIN) {
      best = shape;
      bestFit = fit;
    }
  }
  return best;
}

// A focused team uses the actual pane width. Keep long rosters up to four
// cards wide, with a narrower gutter for each pair's shared branch.
const FOCUS_GAP = 24;
const FOCUS_SPINE = 16;
const MIN_FOCUS_CARD_H = 76;
const MAX_FOCUS_CARD_W = 280;
/** Between a member's own agents and the shared ones beside them, in a focused team. */
const FOCUS_SIDE_GAP = 48;
/** Narrower than this, a focused team's shared agents go under the own ones instead. */
const MIN_SIDE_CARD_W = 150;

/** The width a focused grid of `cols` columns takes beyond its cards. */
function focusedGutter(cols: number): number {
  return cols === 1 ? FOCUS_SPINE : (cols - 1) * FOCUS_GAP;
}

/** `agents` in rows of `cols`, each row as tall as its tallest name needs. */
function focusedGrid<T>(
  agents: readonly OrgAgentInput<T>[],
  cols: number,
  cardW: number,
  heights?: ReadonlyMap<string, number>,
): LaneShape {
  const count = agents.length;
  if (!count) return { kind: "none" };
  const rows: FocusRow[] = [];
  for (let i = 0; i < count; i += cols) {
    const height = Math.max(MIN_FOCUS_CARD_H, ...agents.slice(i, i + cols).map((a) => heights?.get(a.id) ?? 0));
    const prev = rows.at(-1);
    rows.push({ top: prev ? prev.top + prev.height + AGENT_V_GAP : 0, height });
  }
  return { kind: "focused", count, cols, cardW, rows };
}

function focusedShape<T>(
  agents: readonly OrgAgentInput<T>[],
  width: number,
  heights?: ReadonlyMap<string, number>,
): LaneShape {
  const count = agents.length;
  if (!count) return { kind: "none" };
  const minCardW = count >= 12 ? 162 : 206;
  const fittingCols = Math.floor((width + FOCUS_GAP) / (minCardW + FOCUS_GAP));
  const cols = width < 420 ? 1 : Math.min(count, 4, fittingCols);
  const cardW = Math.min(MAX_FOCUS_CARD_W, Math.max(1, Math.floor((width - focusedGutter(cols)) / cols)));
  return focusedGrid(agents, cols, cardW, heights);
}

const NO_AGENTS: LaneShape = { kind: "none" };

/**
 * A lane's agents in up to two groups. `main` holds the member's own agents,
 * and `side` the ones someone else shared with them. The shared group hangs
 * from a branch of its own, which leaves the member card from its right end:
 *
 * - `beside`: the shared agents stand right of the own ones, at the same height.
 * - `below`: one column. The shared agents come under the own ones and hang
 *   from a spine on their right, while the own ones hang from one on their left.
 *
 * A lane with only one kind of agent has just `main`, under the member card.
 */
type LanePlan = { main: LaneShape; side: LaneShape; mode: "beside" | "below" };

/** Indexes into a lane's agents: its own ones, and apart from them the shared ones. */
function splitLane<T>(agents: readonly OrgAgentInput<T>[]): { main: number[]; side: number[] } {
  const own: number[] = [];
  const shared: number[] = [];
  agents.forEach((agent, index) => (agent.shared ? shared : own).push(index));
  // A member with only borrowed agents has them under their card, like their own.
  return own.length > 0 && shared.length > 0 ? { main: own, side: shared } : { main: [...own, ...shared], side: [] };
}

function lanePlan<T>(agents: readonly OrgAgentInput<T>[], rules: ShapeRules): LanePlan {
  const { main, side } = splitLane(agents);
  if (side.length === 0) return { main: laneShape(main.length, rules), side: NO_AGENTS, mode: "beside" };
  if (rules.maxCols === 1) {
    return {
      main: { kind: "stack", count: main.length },
      side: { kind: "stack", count: side.length },
      mode: "below",
    };
  }
  return { main: laneShape(main.length, rules), side: laneShape(side.length, rules), mode: "beside" };
}

/**
 * A focused team in the pane's `width`: up to four columns shared between the
 * two groups by their sizes, or one column when the pane has no room for both.
 */
function focusedPlan<T>(
  agents: readonly OrgAgentInput<T>[],
  width: number,
  heights?: ReadonlyMap<string, number>,
): LanePlan {
  const split = splitLane(agents);
  const main = split.main.map((index) => agents[index]!);
  const side = split.side.map((index) => agents[index]!);
  if (side.length === 0) return { main: focusedShape(main, width, heights), side: NO_AGENTS, mode: "beside" };
  const count = agents.length;
  const minCardW = count >= 12 ? 162 : 206;
  const fittingCols = Math.floor((width + 2 * FOCUS_GAP - FOCUS_SIDE_GAP) / (minCardW + FOCUS_GAP));
  const cols = width < 420 ? 1 : Math.min(count, 4, fittingCols);
  if (cols >= 2) {
    let sideCols = Math.max(1, Math.min(side.length, cols - 1, Math.round((cols * side.length) / count)));
    const mainCols = Math.min(main.length, cols - sideCols);
    sideCols = Math.min(side.length, cols - mainCols);
    const gutters = FOCUS_SIDE_GAP + focusedGutter(mainCols) + focusedGutter(sideCols);
    let cardW = Math.min(MAX_FOCUS_CARD_W, Math.floor((width - gutters) / (mainCols + sideCols)));
    // One column of own agents sits under the member card, which may be the wider.
    if (mainCols === 1 && cardW + FOCUS_SPINE < MEMBER.w) {
      cardW = Math.min(cardW, Math.floor((width - MEMBER.w - FOCUS_SIDE_GAP - focusedGutter(sideCols)) / sideCols));
    }
    if (cardW >= MIN_SIDE_CARD_W) {
      return {
        main: focusedGrid(main, mainCols, cardW, heights),
        side: focusedGrid(side, sideCols, cardW, heights),
        mode: "beside",
      };
    }
  }
  // One column, with room for a spine on each side of the cards.
  const cardW = Math.min(MAX_FOCUS_CARD_W, Math.max(1, width - 2 * FOCUS_SPINE));
  return {
    main: focusedGrid(main, 1, cardW, heights),
    side: focusedGrid(side, 1, cardW, heights),
    mode: "below",
  };
}

const LADDER_W = AGENT.w * 2 + TRUNK_GAP;

function stackHeight(rows: number): number {
  return rows > 0 ? rows * AGENT.h + (rows - 1) * AGENT_V_GAP : 0;
}

/** Width and height of the agents alone, without the member card above them. */
function agentsSize(shape: LaneShape): { w: number; h: number } {
  switch (shape.kind) {
    case "focused": {
      const { cols, cardW, rows } = shape;
      const last = rows[rows.length - 1]!;
      return {
        w: cols * cardW + (cols === 1 ? FOCUS_SPINE : (cols - 1) * FOCUS_GAP),
        h: last.top + last.height,
      };
    }
    case "none":
      return { w: 0, h: 0 };
    case "row":
      return { w: shape.count * AGENT.w + (shape.count - 1) * ROW_H_GAP, h: AGENT.h };
    case "stack":
      return { w: STACK_INDENT + AGENT.w, h: stackHeight(shape.count) };
    case "ladder": {
      const trunks = shape.perTrunk.length;
      return {
        w: trunks * LADDER_W + (trunks - 1) * LADDER_GAP,
        h: stackHeight(Math.ceil(Math.max(...shape.perTrunk) / 2)),
      };
    }
  }
}

function topGap(shape: LaneShape): number {
  return shape.kind === "stack" ? STACK_TOP_GAP : MEMBER_TO_AGENT_GAP;
}

/**
 * Footprint of one member block — the member card plus its agents. Shared by
 * `layoutOrgChart` and the wrap rule so `centerMemberLane` (which sees only
 * inputs, not laid-out rects) measures lanes exactly like the layout does.
 */
function blockSize(shape: LaneShape): { w: number; h: number } {
  const agents = agentsSize(shape);
  return {
    w: Math.max(MEMBER.w, agents.w),
    h: MEMBER.h + (shape.kind === "none" ? 0 : topGap(shape) + agents.h),
  };
}

/**
 * Where the parts of a member block go. Left offsets are from the block's left
 * edge, tops from the member card's bottom edge.
 */
type PlanGeometry = {
  w: number;
  h: number;
  memberX: number;
  mainLeft: number;
  mainTop: number;
  sideLeft: number;
  sideTop: number;
};

function planGeometry(plan: LanePlan): PlanGeometry {
  const { main, side } = plan;
  const own = agentsSize(main);
  const top = topGap(main);
  if (side.kind === "none") {
    const { w, h } = blockSize(main);
    // A stack hangs off the member card's left end, so the card starts the block.
    const stack = main.kind === "stack";
    return {
      w,
      h,
      memberX: stack ? 0 : (w - MEMBER.w) / 2,
      mainLeft: stack ? STACK_INDENT : (w - own.w) / 2,
      mainTop: top,
      sideLeft: 0,
      sideTop: 0,
    };
  }
  const shared = agentsSize(side);
  if (plan.mode === "beside") {
    // The member card stays over its own agents, and the shared ones stand apart.
    const ownW = Math.max(MEMBER.w, own.w);
    const gap = main.kind === "focused" ? FOCUS_SIDE_GAP : SIDE_GAP;
    return {
      w: ownW + gap + shared.w,
      h: MEMBER.h + top + Math.max(own.h, shared.h),
      memberX: (ownW - MEMBER.w) / 2,
      mainLeft: (ownW - own.w) / 2,
      mainTop: top,
      sideLeft: ownW + gap,
      sideTop: top,
    };
  }
  const sideTop = top + own.h + BELOW_GAP;
  if (main.kind === "stack") {
    return {
      // The right spine runs as far from the cards as the left one.
      w: STACK_INDENT + AGENT.w + (STACK_INDENT - STACK_SPINE_X),
      h: MEMBER.h + sideTop + shared.h,
      memberX: 0,
      mainLeft: STACK_INDENT,
      mainTop: top,
      sideLeft: STACK_INDENT,
      sideTop,
    };
  }
  // A focused column already has its left spine; add the right one.
  const cardsW = own.w + FOCUS_SPINE;
  const w = Math.max(MEMBER.w, cardsW);
  return {
    w,
    h: MEMBER.h + sideTop + shared.h,
    memberX: (w - MEMBER.w) / 2,
    mainLeft: (w - cardsW) / 2,
    mainTop: top,
    sideLeft: (w - cardsW) / 2,
    sideTop,
  };
}

/**
 * Columns the member lanes fan into, chosen from the blocks' measured
 * footprints rather than their count: members with many agents make even a
 * 3–4 person roster a strip the fit-to-view has to shrink to read, while many
 * agent-less members sit comfortably in one row. The rule: stay in a single
 * row unless some wrap improves the estimated fit-to-view zoom (in a frame
 * `NOMINAL_VIEW_W` wide and of the given aspect, never past 100%) by at least
 * `WRAP_GAIN`; among wraps that do, take the best fit. Uses the average block
 * size so the choice is independent of lane order — `centerMemberLane`
 * reorders lanes and must land on the same grid shape `layoutOrgChart` then
 * computes.
 */
function memberCols(sizes: ReadonlyArray<{ w: number; h: number }>, aspect: number): number {
  const n = sizes.length;
  if (n <= 1) return Math.max(n, 1);
  // Optimize portrait frames too: forcing every member into one column makes
  // a large organization a tall strip that wastes most of the overview.
  let avgW = 0;
  let avgH = 0;
  for (const s of sizes) {
    avgW += s.w / n;
    avgH += s.h / n;
  }
  const viewW = aspect >= 1 ? NOMINAL_VIEW_W.landscape : NOMINAL_VIEW_W.portrait;
  const viewH = viewW / aspect;
  const fitZoom = (cols: number): number => {
    const rows = Math.ceil(n / cols);
    const w = cols * avgW + (cols - 1) * MEMBER_GAP + PAD * 2;
    const h = rows * avgH + (rows - 1) * MEMBER_ROW_GAP + PAD * 2;
    return Math.min(1, viewW / w, viewH / h);
  };
  let best = n;
  let bestZoom = fitZoom(n) * WRAP_GAIN;
  for (let c = n - 1; c >= 1; c -= 1) {
    const z = fitZoom(c);
    if (z > bestZoom) {
      best = c;
      bestZoom = z;
    }
  }
  return best;
}

/**
 * Reorder lanes so `userId`'s lane lands on the visual center of the member
 * grid — the middle cell of the middle row under the same wrap rule
 * `layoutOrgChart` uses. Everyone else keeps their relative order. A missing
 * or unknown user id leaves the lanes untouched.
 */
export function centerMemberLane<T>(
  lanes: OrgMemberInput<T>[],
  userId: string | null | undefined,
  viewAspect: number = DEFAULT_VIEW_ASPECT,
  maxAgentCols?: number,
): OrgMemberInput<T>[] {
  if (!userId) return lanes;
  const from = lanes.findIndex((lane) => lane.userId === userId);
  if (from < 0) return lanes;
  const n = lanes.length;
  const rules = shapeRules(n, viewAspect, maxAgentCols);
  const cols = memberCols(
    lanes.map((lane) => planGeometry(lanePlan(lane.agents, rules))),
    viewAspect,
  );
  const centerRow = Math.floor((Math.ceil(n / cols) - 1) / 2);
  const rowStart = centerRow * cols;
  const inRow = Math.min(cols, n - rowStart);
  const to = rowStart + Math.floor((inRow - 1) / 2);
  if (from === to) return lanes;
  const out = [...lanes];
  const [lane] = out.splice(from, 1);
  out.splice(to, 0, lane!);
  return out;
}

/**
 * Bounding box of one laid-out member lane — the member card plus its agents.
 * Lets the canvas frame the view on a single member (e.g. open zoomed to the
 * signed-in member when the whole org is too large to read at fit zoom).
 */
export function memberLaneBounds<T>(m: LaidOutMember<T>): Rect {
  let x1 = m.rect.x;
  let y1 = m.rect.y;
  let x2 = m.rect.x + m.rect.w;
  let y2 = m.rect.y + m.rect.h;
  for (const a of m.agents) {
    x1 = Math.min(x1, a.rect.x);
    y1 = Math.min(y1, a.rect.y);
    x2 = Math.max(x2, a.rect.x + a.rect.w);
    y2 = Math.max(y2, a.rect.y + a.rect.h);
  }
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

/**
 * An SVG path through `points` with every corner rounded. A corner never uses
 * more than half of either run it joins, so two corners can't overlap.
 */
export function orgBranchPath(points: readonly Point[], radius: number = BRANCH_RADIUS): string {
  const first = points[0];
  if (!first || points.length < 2) return "";
  const toward = (from: Point, to: Point, distance: number): Point => {
    const length = Math.hypot(to.x - from.x, to.y - from.y) || 1;
    return {
      x: from.x + ((to.x - from.x) / length) * distance,
      y: from.y + ((to.y - from.y) / length) * distance,
    };
  };
  const parts = [`M${first.x} ${first.y}`];
  for (let i = 1; i < points.length - 1; i += 1) {
    const prev = points[i - 1]!;
    const corner = points[i]!;
    const next = points[i + 1]!;
    const r = Math.min(
      radius,
      Math.hypot(corner.x - prev.x, corner.y - prev.y) / 2,
      Math.hypot(next.x - corner.x, next.y - corner.y) / 2,
    );
    const enter = toward(corner, prev, r);
    const leave = toward(corner, next, r);
    parts.push(`L${enter.x} ${enter.y}`, `Q${corner.x} ${corner.y} ${leave.x} ${leave.y}`);
  }
  const last = points[points.length - 1]!;
  parts.push(`L${last.x} ${last.y}`);
  return parts.join(" ");
}

/** A member's block: its lane plan and where that plan puts things. */
type MemberBlock<T> = {
  member: OrgMemberInput<T>;
  plan: LanePlan;
  geometry: PlanGeometry;
  blockW: number;
  blockH: number;
};

/** One agent's card and the branch that reaches it. */
type Placed = { rect: Rect; points: Point[] };

/** Where one group of a lane's agents goes, and how its branch gets there. */
type GroupPlace = {
  /** Left edge of the group's agents, and the top of their first row. */
  left: number;
  top: number;
  /** Height at which a branch turns sideways to reach a column. */
  barY: number;
  /** Runs from the member card to where the group's branch turns down into it. */
  lead: Point[];
  /** One column hung from a spine on its right instead of its left. */
  fromRight?: boolean;
};

/**
 * A path without repeated points, and without points that only continue a
 * straight run, so every point left is a corner to round.
 */
function tidyPath(points: readonly Point[]): Point[] {
  const out: Point[] = [];
  for (const point of points) {
    const last = out.at(-1);
    if (last && last.x === point.x && last.y === point.y) continue;
    const before = out.at(-2);
    if (before && last && ((before.x === last.x && last.x === point.x) || (before.y === last.y && last.y === point.y))) {
      out.pop();
    }
    out.push(point);
  }
  return out;
}

/** Where the branch to a group of shared agents beside the own ones turns down into it. */
function sideEntryX(shape: LaneShape, left: number): number {
  switch (shape.kind) {
    case "focused":
      return shape.cols === 1 ? left + FOCUS_SPINE - FOCUS_GAP / 2 : left + shape.cardW + FOCUS_GAP / 2;
    case "row":
      return left + AGENT.w / 2;
    case "ladder":
      return left + AGENT.w + TRUNK_GAP / 2;
    default:
      return left;
  }
}

/** The spine on the right of a column of shared agents under the own ones. */
function rightSpineX(shape: LaneShape, left: number): number {
  return shape.kind === "focused"
    ? left + FOCUS_SPINE + shape.cardW + FOCUS_GAP / 2
    : left + AGENT.w + (STACK_INDENT - STACK_SPINE_X);
}

/** Place one group of a member's agents. Slot `i` belongs to the group's `i`-th agent. */
function placeAgents(shape: LaneShape, g: GroupPlace): Placed[] {
  const turn = g.lead.at(-1)!;
  const path = (...rest: Point[]) => tidyPath([...g.lead, ...rest]);

  switch (shape.kind) {
    case "focused": {
      const { count, cols, cardW } = shape;
      return Array.from({ length: count }, (_, i) => {
        const col = i % cols;
        const x = g.left + col * (cardW + FOCUS_GAP) + (cols === 1 ? FOCUS_SPINE : 0);
        const row = shape.rows[Math.floor(i / cols)]!;
        const rect = { x, y: g.top + row.top, w: cardW, h: row.height };
        const mid = rect.y + rect.h / 2;
        if (g.fromRight) return { rect, points: path({ x: turn.x, y: mid }, { x: x + cardW, y: mid }) };
        // A pair hangs off the same trunk; a final unpaired column uses its left gutter.
        const joinsRight = col % 2 === 0 && col + 1 < cols;
        const end = { x: joinsRight ? x + cardW : x, y: mid };
        const trunkX = end.x + (joinsRight ? FOCUS_GAP / 2 : -FOCUS_GAP / 2);
        return {
          rect,
          points: path({ x: turn.x, y: g.barY }, { x: trunkX, y: g.barY }, { x: trunkX, y: mid }, end),
        };
      });
    }
    case "none":
      return [];
    case "row":
      return Array.from({ length: shape.count }, (_, i) => {
        const rect = { ...AGENT, x: g.left + i * (AGENT.w + ROW_H_GAP), y: g.top };
        const x = rect.x + rect.w / 2;
        return { rect, points: path({ x: turn.x, y: g.barY }, { x, y: g.barY }, { x, y: rect.y }) };
      });
    case "stack":
      // The lead ends at the top of the spine.
      return Array.from({ length: shape.count }, (_, i) => {
        const rect = { ...AGENT, x: g.left, y: g.top + i * (AGENT.h + AGENT_V_GAP) };
        const y = rect.y + rect.h / 2;
        return { rect, points: path({ x: turn.x, y }, { x: g.fromRight ? rect.x + rect.w : rect.x, y }) };
      });
    case "ladder":
      return shape.perTrunk.flatMap((count, trunk) => {
        const ladderLeft = g.left + trunk * (LADDER_W + LADDER_GAP);
        const trunkX = ladderLeft + AGENT.w + TRUNK_GAP / 2;
        return Array.from({ length: count }, (_, i) => {
          const onLeft = i % 2 === 0;
          const rect = {
            ...AGENT,
            x: onLeft ? ladderLeft : ladderLeft + AGENT.w + TRUNK_GAP,
            y: g.top + Math.floor(i / 2) * (AGENT.h + AGENT_V_GAP),
          };
          const y = rect.y + rect.h / 2;
          const end = { x: onLeft ? rect.x + rect.w : rect.x, y };
          return {
            rect,
            points: path({ x: turn.x, y: g.barY }, { x: trunkX, y: g.barY }, { x: trunkX, y }, end),
          };
        });
      });
  }
}

/**
 * Place a member's agents: the own group under the member card, the shared
 * group on its own branch out of the card's right end. Slot `i` of the
 * result belongs to the lane's `i`-th agent.
 */
function placeLane<T>(block: MemberBlock<T>, member: Rect, blockLeft: number): Placed[] {
  const { plan, geometry } = block;
  const bottom = member.y + member.h;
  const barY = bottom + BAR_DROP;
  const split = splitLane(block.member.agents);
  const main = placeAgents(plan.main, {
    left: blockLeft + geometry.mainLeft,
    top: bottom + geometry.mainTop,
    barY,
    lead: [{
      x: plan.main.kind === "stack" ? member.x + STACK_SPINE_X : member.x + member.w / 2,
      y: bottom,
    }],
  });
  const slots: Placed[] = [];
  split.main.forEach((index, i) => {
    slots[index] = main[i]!;
  });
  if (split.side.length > 0) {
    const left = blockLeft + geometry.sideLeft;
    const below = plan.mode === "below";
    // Out of the member card's right end: a pill's rightmost point, halfway down.
    const out = { x: member.x + member.w, y: member.y + member.h / 2 };
    const turnX = below ? rightSpineX(plan.side, left) : sideEntryX(plan.side, left);
    const side = placeAgents(plan.side, {
      left,
      top: bottom + geometry.sideTop,
      barY,
      lead: [out, { x: turnX, y: out.y }],
      fromRight: below,
    });
    split.side.forEach((index, i) => {
      slots[index] = side[i]!;
    });
  }
  return slots;
}

/**
 * Lay out the org chart. Members are the roots, placed left-to-right and —
 * whenever wrapping clearly improves the fit-to-view zoom (see `memberCols`) —
 * wrapping into a GRID of rows (columns aligned on their widest block, rows
 * stacked on their tallest).
 * Each member's agents hang beneath their card in the lane's shape (see
 * `LaneShape`), the ones shared with them apart on a branch of their own (see
 * `LanePlan`). Where an agent sits depends only on whether it is shared and
 * its place among those of its kind in `agents`: reordering a lane never moves
 * the branches. The 管理者 is NOT a
 * manager of the humans — it's the workspace admin agent, rendered as a FIXED
 * viewport dock (not a world node), so it carries no `rect` of consequence and
 * no edges. World bounds are the members + their agents only.
 */
export function layoutOrgChart<T>(
  input: OrgChartInput<T>,
  opts: {
    /**
     * Width / height of the viewport the chart is framed for. The wrap rule
     * for member lanes optimizes fit-to-view zoom for this shape, and a
     * portrait frame gets narrower lanes.
     */
    viewAspect?: number;
    /**
     * Most columns of agent cards per lane: 1 when the frame is too narrow for
     * two, `MAX_AGENT_COLS` when it has room. Left out, a very tall frame is
     * taken for a phone and gets one column.
     */
    maxAgentCols?: number;
    /** Usable width after padding when showing just one member. */
    focusedWidth?: number;
    /** Natural card heights at the current width, including wrapped names. */
    cardHeights?: ReadonlyMap<string, number>;
  } = {},
): OrgLayout<T> {
  const viewAspect = opts.viewAspect ?? DEFAULT_VIEW_ASPECT;
  const rules = shapeRules(input.members.length, viewAspect, opts.maxAgentCols);
  // Measure each member's block up front so the grid can align columns on
  // their widest member and stack rows on their tallest.
  const blocks: MemberBlock<T>[] = input.members.map((m) => {
    const plan = opts.focusedWidth !== undefined && input.members.length === 1
      ? focusedPlan(m.agents, opts.focusedWidth, opts.cardHeights)
      : lanePlan(m.agents, rules);
    const geometry = planGeometry(plan);
    return { member: m, plan, geometry, blockW: geometry.w, blockH: geometry.h };
  });

  const memberCount = blocks.length;
  const cols = memberCount > 0 ? memberCols(blocks.map((b) => ({ w: b.blockW, h: b.blockH })), viewAspect) : 0;
  const rows = cols > 0 ? Math.ceil(memberCount / cols) : 0;

  // Column widths (aligned on the widest block in each column) and row heights
  // (the tallest block in each row) — a tidy grid without wasting space on the
  // uneven agent counts between members.
  const colWidths = new Array<number>(cols).fill(0);
  const rowHeights = new Array<number>(rows).fill(0);
  blocks.forEach((b, i) => {
    const c = i % cols;
    const r = Math.floor(i / cols);
    colWidths[c] = Math.max(colWidths[c]!, b.blockW);
    rowHeights[r] = Math.max(rowHeights[r]!, b.blockH);
  });

  const colX = new Array<number>(cols).fill(0);
  for (let c = 0, x = PAD; c < cols; c += 1) {
    colX[c] = x;
    x += colWidths[c]! + MEMBER_GAP;
  }
  const rowY = new Array<number>(rows).fill(0);
  for (let r = 0, y = PAD; r < rows; r += 1) {
    rowY[r] = y;
    y += rowHeights[r]! + MEMBER_ROW_GAP;
  }

  const edges: OrgEdge[] = [];
  const members: LaidOutMember<T>[] = blocks.map((b, i) => {
    const c = i % cols;
    const r = Math.floor(i / cols);
    // Center the block within its (possibly wider) grid column.
    const blockLeft = colX[c]! + (colWidths[c]! - b.blockW) / 2;
    const memberRect: Rect = {
      x: blockLeft + b.geometry.memberX,
      y: rowY[r]!,
      w: MEMBER.w,
      h: MEMBER.h,
    };

    const placed = placeLane(b, memberRect, blockLeft);
    const agents: LaidOutAgent<T>[] = b.member.agents.map((a, j) => {
      const { rect, points } = placed[j]!;
      edges.push({ memberId: b.member.userId, agent: a, from: memberRect, to: rect, points });
      return { ...a, rect };
    });

    return {
      userId: b.member.userId,
      name: b.member.name,
      avatarUrl: b.member.avatarUrl,
      rect: memberRect,
      agents,
    };
  });

  // 管理者 carries only its data — it's rendered as a fixed viewport dock, not a
  // world node — so its rect is a zero placeholder and it never affects bounds.
  const admin: LaidOutAdmin<T> = input.admin
    ? { ...input.admin, rect: { x: 0, y: 0, w: ADMIN.w, h: ADMIN.h } }
    : null;

  const contentRight = cols > 0 ? colX[cols - 1]! + colWidths[cols - 1]! : PAD + MEMBER.w;
  const contentBottom = rows > 0 ? rowY[rows - 1]! + rowHeights[rows - 1]! : PAD + MEMBER.h;
  const worldW = contentRight + PAD;
  const worldH = contentBottom + PAD;

  return { world: { w: worldW, h: worldH }, admin, members, edges };
}
