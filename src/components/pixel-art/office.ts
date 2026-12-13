/**
 * Hand-authored 8-bit OFFICE floor plan for the agent-team map (the chat entry
 * point). The team works in an open-plan office laid out as a 3×3 grid: a large
 * central "Web UI" room (where in-app chats happen) ringed by the themed rooms
 * — Leader's Office, Lark, Slack, API, Specialists — plus open lounges along
 * the bottom. Each room has its own floor colour, a nameplate on the wall, and
 * a little furniture; agents stand in the room where they were last active.
 *
 * Like the avatars, the whole scene is one crisp `PixelSprite`: every 8×8 tile
 * (wall / floor / plant) is stamped into a single big char grid, with a
 * palette built alongside it so each room's floor gets its own tint.
 */
import type { PixelPalette } from "./sprite";

// Art resolution per tile. At 16 each floor tile carries a 2×2 grout sub-grid
// and the glass walls get finer mullions, so the map stays crisp when scaled up
// to fill the viewport (the sprite renderer run-length-merges the extra cells).
export const TILE_PX = 16;
const SUB = TILE_PX / 2;
// The hand-authored 3×3 room block is a fixed size; the rendered grid can be
// larger (see composeOffice) so the office fills the viewport, with the core
// centred and the surplus filled by open corridor floor.
export const CORE_COLS = 29;
export const CORE_ROWS = 18;

export type RoomId =
  | "leader"
  | "lark"
  | "slack"
  | "api"
  | "specialists"
  | "floor";

type Rect = { x: number; y: number; w: number; h: number };

type RoomDef = {
  id: RoomId;
  label: string;
  rect: Rect;
  /** Doorway cut into the room's wall, opening onto a corridor. */
  door: { x: number; y: number };
};

// Two rows of rooms set in open corridor floor. Top row are the channel rooms;
// the middle row is the workspace, with the large central "Web UI" room — wider
// and taller — flanked by API and Specialists. Columns: 1–5 | 9–19 | 23–27,
// corridors at 7 and 21. Rows: top 1–3, middle 7–14 (centre is tall). The space
// around and below the rooms is left as corridor (the old lounge row is gone).
const ROOM_DEFS: RoomDef[] = [
  { id: "leader", label: "Leader's Office", rect: { x: 1, y: 1, w: 5, h: 3 }, door: { x: 6, y: 2 } },
  { id: "lark", label: "Lark", rect: { x: 9, y: 1, w: 11, h: 3 }, door: { x: 8, y: 2 } },
  { id: "slack", label: "Slack", rect: { x: 23, y: 1, w: 5, h: 3 }, door: { x: 22, y: 2 } },
  { id: "api", label: "API", rect: { x: 1, y: 7, w: 5, h: 6 }, door: { x: 6, y: 9 } },
  { id: "floor", label: "Web UI", rect: { x: 9, y: 7, w: 11, h: 8 }, door: { x: 8, y: 9 } },
  { id: "specialists", label: "Specialists", rect: { x: 23, y: 7, w: 5, h: 6 }, door: { x: 22, y: 9 } },
];

// The bottom lounge row was removed — it was empty dead space. Kept as an empty
// list so the lounge composition code below stays a no-op rather than deleting
// it (an overflow seating concept we may reintroduce).
const LOUNGE_DEFS: Array<{ rect: Rect; door: { x: number; y: number } }> = [];

// Per-room floor tint: [base char, grout char]. Each pair gets two palette
// entries so the room reads as its own colour with a subtle tile grid.
const ROOM_FLOOR: Record<RoomId, [string, string]> = {
  leader: ["d", "D"],
  lark: ["l", "L"],
  slack: ["u", "U"],
  api: ["a", "A"],
  specialists: ["f", "F"],
  floor: ["o", "O"],
};

/** Lounge carpet tint [base, grout]. */
const LOUNGE_FLOOR: [string, string] = ["n", "N"];

const PALETTE: PixelPalette = {
  // Glass partition walls: aluminium frame (V), frame shadow (Z), frosted
  // glass (q), reflection (H).
  V: "#aeb9c4",
  Z: "#7f8b97",
  q: "#d2e6f1",
  H: "#f0f8fd",
  // Corridor floor
  c: "#eef0f4",
  C: "#dde1e9",
  // Lounge carpet
  n: "#dcd6cb",
  N: "#cbc3b4",
  // Potted plant
  r: "#b5651d",
  P: "#2f9e44",
  p: "#51cf66",
  // Room floors (base + grout)
  d: "#dcc49a",
  D: "#cdb085",
  l: "#cfe0fb",
  L: "#bcd3f5",
  u: "#e4d6f0",
  U: "#d3bfe6",
  a: "#cdeede",
  A: "#b6e3cf",
  f: "#f1e6c6",
  F: "#e7d4a4",
  o: "#e0e4ec",
  O: "#cdd3de",
};

/** Nearest-neighbour 2× upscale of an 8×8 stamp to fill a 16px tile. */
function scale2x(stamp: string[]): string[] {
  const out: string[] = [];
  for (const row of stamp) {
    const doubled = row
      .split("")
      .map((c) => c + c)
      .join("");
    out.push(doubled, doubled);
  }
  return out;
}

// A modern glass partition, authored at the full tile resolution: a 1px
// aluminium frame (lighter top/sides) with a 2px shadow lip at the bottom for
// depth, a frosted-glass panel, and a 2px diagonal reflection. Tiled, the
// frames line up into mullions so walls read as panelled glass.
function wallStamp(): string[] {
  const n = TILE_PX;
  const rows: string[] = [];
  for (let y = 0; y < n; y += 1) {
    if (y === 0) {
      rows.push("V".repeat(n));
      continue;
    }
    if (y >= n - 2) {
      rows.push("Z".repeat(n));
      continue;
    }
    let row = "";
    for (let x = 0; x < n; x += 1) {
      if (x === 0 || x === n - 1) row += "V";
      // Diagonal highlight running up-and-to-the-right across the glass.
      else if (x + y === n - 2 || x + y === n - 3) row += "H";
      else row += "q";
    }
    rows.push(row);
  }
  return rows;
}
const WALL_STAMP = wallStamp();

// Floor tile with a finer grout grid: a 1px seam every SUB pixels yields a 2×2
// set of sub-tiles per cell, so the floor reads as a denser tile pattern.
function floorStamp(base: string, grout: string): string[] {
  const rows: string[] = [];
  for (let y = 0; y < TILE_PX; y += 1) {
    if (y % SUB === SUB - 1) {
      rows.push(grout.repeat(TILE_PX));
      continue;
    }
    let row = "";
    for (let x = 0; x < TILE_PX; x += 1) row += x % SUB === SUB - 1 ? grout : base;
    rows.push(row);
  }
  return rows;
}

function plantStamp(base: string): string[] {
  return scale2x([
    base.repeat(8),
    `${base}${base}PPPP${base}${base}`,
    `${base}PPpPPP${base}`,
    `${base}PPPpPP${base}`,
    `${base}${base}PPPP${base}${base}`,
    `${base}${base}${base}rr${base}${base}${base}`,
    `${base}${base}${base}rr${base}${base}${base}`,
    base.repeat(8),
  ]);
}

type Kind =
  | { type: "wall" }
  | { type: "corridor" }
  | { type: "floor"; room: RoomId }
  | { type: "door"; room: RoomId }
  | { type: "plant"; room: RoomId }
  | { type: "lounge" }
  | { type: "lounge-plant" };

export type OfficeWorld = {
  cols: number;
  rows: number;
  grid: string[];
  palette: PixelPalette;
  /**
   * Room anchors as %: `leftPct`/`topPct` sit on the top wall (the nameplate),
   * `centerTopPct` is the room's vertical middle (the floor-logo watermark).
   */
  rooms: Array<{
    id: RoomId;
    label: string;
    leftPct: number;
    topPct: number;
    centerTopPct: number;
  }>;
  /** Free floor cells per room, where agents can stand. */
  cellsByRoom: Record<RoomId, Array<{ tx: number; ty: number }>>;
  /** Corridor cells, used to seat agents that overflow a full room. */
  corridorCells: Array<{ tx: number; ty: number }>;
};

function inside(rect: Rect, x: number, y: number): boolean {
  return x >= rect.x && x < rect.x + rect.w && y >= rect.y && y < rect.y + rect.h;
}

function shiftRect(rect: Rect, dx: number, dy: number): Rect {
  return { x: rect.x + dx, y: rect.y + dy, w: rect.w, h: rect.h };
}

/**
 * Build the office: the kind grid, the composed pixel grid, room/cell metadata.
 *
 * `cols`/`rows` size the rendered grid; both clamp up to the fixed core size.
 * When the caller asks for a bigger canvas (to match the viewport's aspect so
 * the map fills the screen without distorting the square tiles), the 3×3 room
 * block is centred and the surrounding cells are left as open corridor floor.
 */
export function composeOffice(
  cols: number = CORE_COLS,
  rows: number = CORE_ROWS,
): OfficeWorld {
  cols = Math.max(CORE_COLS, Math.floor(cols));
  rows = Math.max(CORE_ROWS, Math.floor(rows));
  const offsetX = Math.floor((cols - CORE_COLS) / 2);
  const offsetY = Math.floor((rows - CORE_ROWS) / 2);

  const rooms = ROOM_DEFS.map((room) => ({
    ...room,
    rect: shiftRect(room.rect, offsetX, offsetY),
    door: { x: room.door.x + offsetX, y: room.door.y + offsetY },
  }));
  const lounges = LOUNGE_DEFS.map((lounge) => ({
    rect: shiftRect(lounge.rect, offsetX, offsetY),
    door: { x: lounge.door.x + offsetX, y: lounge.door.y + offsetY },
  }));

  const kind: Kind[][] = Array.from({ length: rows }, (_, y) =>
    Array.from({ length: cols }, (_, x) =>
      x === 0 || y === 0 || x === cols - 1 || y === rows - 1
        ? ({ type: "wall" } as Kind)
        : ({ type: "corridor" } as Kind),
    ),
  );

  // 1) Room interiors + their surrounding walls.
  for (const room of rooms) {
    for (let y = 0; y < rows; y += 1) {
      for (let x = 0; x < cols; x += 1) {
        if (inside(room.rect, x, y)) {
          kind[y][x] = { type: "floor", room: room.id };
        }
      }
    }
    // Wall ring around the interior (skip the outer border, already wall).
    for (let y = room.rect.y - 1; y <= room.rect.y + room.rect.h; y += 1) {
      for (let x = room.rect.x - 1; x <= room.rect.x + room.rect.w; x += 1) {
        if (x <= 0 || y <= 0 || x >= cols - 1 || y >= rows - 1) continue;
        if (inside(room.rect, x, y)) continue;
        kind[y][x] = { type: "wall" };
      }
    }
  }

  // 1b) Lounge interiors + walls (same shell, neutral carpet, no label).
  for (const lounge of lounges) {
    for (let y = 0; y < rows; y += 1) {
      for (let x = 0; x < cols; x += 1) {
        if (inside(lounge.rect, x, y)) kind[y][x] = { type: "lounge" };
      }
    }
    for (let y = lounge.rect.y - 1; y <= lounge.rect.y + lounge.rect.h; y += 1) {
      for (let x = lounge.rect.x - 1; x <= lounge.rect.x + lounge.rect.w; x += 1) {
        if (x <= 0 || y <= 0 || x >= cols - 1 || y >= rows - 1) continue;
        if (inside(lounge.rect, x, y)) continue;
        kind[y][x] = { type: "wall" };
      }
    }
  }

  // 2) Doorways, furniture.
  for (const room of rooms) {
    kind[room.door.y][room.door.x] = { type: "door", room: room.id };
    const plantX = room.rect.x;
    const plantY = room.rect.y + room.rect.h - 1;
    kind[plantY][plantX] = { type: "plant", room: room.id };
  }
  for (const lounge of lounges) {
    kind[lounge.door.y][lounge.door.x] = { type: "lounge" };
    kind[lounge.rect.y][lounge.rect.x] = { type: "lounge-plant" };
  }

  // 3) Compose the pixel grid + collect placement cells.
  const cellsByRoom: Record<RoomId, Array<{ tx: number; ty: number }>> = {
    leader: [],
    lark: [],
    slack: [],
    api: [],
    specialists: [],
    floor: [],
  };
  const corridorCells: Array<{ tx: number; ty: number }> = [];

  const grid: string[] = [];
  for (let ty = 0; ty < rows; ty += 1) {
    const stampRows = kind[ty].map((cell) => {
      switch (cell.type) {
        case "wall":
          return WALL_STAMP;
        case "corridor":
          return floorStamp("c", "C");
        case "lounge":
          return floorStamp(LOUNGE_FLOOR[0], LOUNGE_FLOOR[1]);
        case "lounge-plant":
          return plantStamp(LOUNGE_FLOOR[0]);
        case "plant":
          return plantStamp(ROOM_FLOOR[cell.room][0]);
        case "door":
        case "floor":
        default: {
          const [base, grout] = ROOM_FLOOR[(cell as { room: RoomId }).room];
          return floorStamp(base, grout);
        }
      }
    });
    for (let py = 0; py < TILE_PX; py += 1) {
      grid.push(stampRows.map((stamp) => stamp[py]).join(""));
    }

    for (let tx = 0; tx < cols; tx += 1) {
      const cell = kind[ty][tx];
      if (cell.type === "floor") cellsByRoom[cell.room].push({ tx, ty });
      else if (cell.type === "corridor" || cell.type === "lounge")
        corridorCells.push({ tx, ty });
    }
  }

  const roomMeta = rooms.map((room) => ({
    id: room.id,
    label: room.label,
    leftPct: ((room.rect.x + room.rect.w / 2) / cols) * 100,
    topPct: ((room.rect.y - 0.5) / rows) * 100,
    centerTopPct: ((room.rect.y + room.rect.h / 2) / rows) * 100,
  }));

  return { cols, rows, grid, palette: PALETTE, rooms: roomMeta, cellsByRoom, corridorCells };
}

/** Tile-cell center as a percentage of the map, for positioning markers. */
export function cellCenterPct(
  world: { cols: number; rows: number },
  tx: number,
  ty: number,
): { leftPct: number; topPct: number } {
  return {
    leftPct: ((tx + 0.5) / world.cols) * 100,
    topPct: ((ty + 0.5) / world.rows) * 100,
  };
}

// ───────────────────────── Open-plan "desk clusters" office ─────────────────────────
// A simpler, user-based variant of the office: one open floor (no walled rooms),
// partitioned into a desk zone per workspace member. Each member's agents roam
// inside their zone; the zone's rug + nameplate are drawn by the component as
// overlays, so the pixel floor stays uniform and the layout scales to any
// headcount. Reuses the same wall/floor stamps for a consistent look.

export type OpenOfficeWorld = {
  cols: number;
  rows: number;
  grid: string[];
  palette: PixelPalette;
};

/** A uniform open-plan floor (outer walls + corridor tiles), sized to the grid. */
export function composeOpenOffice(
  cols: number = CORE_COLS,
  rows: number = CORE_ROWS,
): OpenOfficeWorld {
  cols = Math.max(CORE_COLS, Math.floor(cols));
  rows = Math.max(CORE_ROWS, Math.floor(rows));
  const grid: string[] = [];
  for (let ty = 0; ty < rows; ty += 1) {
    const stampRows = Array.from({ length: cols }, (_, tx) => {
      const isWall = tx === 0 || ty === 0 || tx === cols - 1 || ty === rows - 1;
      return isWall ? WALL_STAMP : floorStamp("c", "C");
    });
    for (let py = 0; py < TILE_PX; py += 1) {
      grid.push(stampRows.map((stamp) => stamp[py]).join(""));
    }
  }
  return { cols, rows, grid, palette: PALETTE };
}

export type DeskZone = {
  id: string;
  /** Tile rect the zone occupies (drives the rug + nameplate overlay). */
  rect: { tx: number; ty: number; w: number; h: number };
  /** Free tiles where this zone's agents roam (inset from the rect edges). */
  cells: Array<{ tx: number; ty: number }>;
};

/**
 * Partition the open floor into one rectangular desk zone per id, arranged in a
 * roughly square, aspect-aware grid. Each zone reserves a top strip for its
 * nameplate and an inset margin so neighbouring clusters read as separate desks.
 * Pure geometry in tile coords — the office component renders rug/nameplate/agents
 * from the result.
 */
export function partitionDeskZones(
  cols: number,
  rows: number,
  zoneIds: string[],
): DeskZone[] {
  const n = zoneIds.length;
  if (n === 0) return [];
  const innerX = 1;
  const innerY = 1;
  const innerW = Math.max(1, cols - 2);
  const innerH = Math.max(1, rows - 2);
  // Aspect-aware zone grid: more columns on a wide floor.
  const zCols = Math.max(1, Math.min(n, Math.round(Math.sqrt((n * innerW) / innerH)) || 1));
  const zRows = Math.ceil(n / zCols);
  const cellW = innerW / zCols;
  const cellH = innerH / zRows;

  const PAD_X = 1; // gap between adjacent zones (left/right)
  const PAD_TOP = 2; // nameplate strip at the top of each zone
  const PAD_BOTTOM = 1;

  return zoneIds.map((id, i) => {
    const col = i % zCols;
    const row = Math.floor(i / zCols);
    const x0 = innerX + col * cellW;
    const y0 = innerY + row * cellH;
    const rect = {
      tx: Math.round(x0),
      ty: Math.round(y0),
      w: Math.max(1, Math.round(cellW)),
      h: Math.max(1, Math.round(cellH)),
    };
    const cells: Array<{ tx: number; ty: number }> = [];
    for (let ty = Math.ceil(y0 + PAD_TOP); ty < y0 + cellH - PAD_BOTTOM; ty += 1) {
      for (let tx = Math.ceil(x0 + PAD_X); tx < x0 + cellW - PAD_X; tx += 1) {
        if (tx >= 1 && tx < cols - 1 && ty >= 1 && ty < rows - 1) cells.push({ tx, ty });
      }
    }
    if (cells.length === 0) {
      // Degenerate tiny zone: at least seat at the rect's interior anchor.
      const tx = Math.min(cols - 2, Math.max(1, rect.tx + 1));
      const ty = Math.min(rows - 2, Math.max(1, rect.ty + Math.min(2, rect.h - 1)));
      cells.push({ tx, ty });
    }
    return { id, rect, cells };
  });
}

export type Sprite = { grid: string[]; palette: PixelPalette };

/**
 * A 16×16 desk workstation (monitor on a wood desk) laid in each member's zone
 * as a pixel-art watermark, so the open floor reads as a real office. Same
 * `PixelSprite` renderer as the avatars; `.` is transparent. Keep rows 16 wide.
 */
export const DESK_SPRITE: Sprite = {
  grid: [
    "................",
    "................",
    "....pppppppp....",
    "....pSSSSSSp....",
    "....pSSSSSGp....",
    "....pSSSSSSp....",
    "....pppppppp....",
    "......pppp......",
    "..wwwwwwwwwwww..",
    "..wwwwwwwwwwww..",
    "..Wwwwwwwwwwww..",
    "..k..........k..",
    "..k..........k..",
    "..k..........k..",
    "................",
    "................",
  ],
  palette: {
    p: "#2f3540", // monitor bezel
    S: "#6aa9ff", // screen
    G: "#bcd8ff", // screen glint
    w: "#c8915a", // desk top
    W: "#a9743f", // desk edge shadow
    k: "#8a5a2b", // legs
  },
};

/** A 16×16 potted plant, to dress an empty corner of a desk zone. */
export const PLANT_SPRITE: Sprite = {
  grid: [
    "................",
    "................",
    ".....GG.GG......",
    "....GGGGGGG.....",
    "...GGGgGGGGG....",
    "...GGGGGgGGG....",
    "....GGGGGGG.....",
    ".....GGGGG......",
    "......ggg.......",
    "......t.t.......",
    ".....rrrrr......",
    ".....rrrrr......",
    "......rrr.......",
    "......rrr.......",
    "................",
    "................",
  ],
  palette: {
    G: "#2f9e44", // leaves
    g: "#51cf66", // leaf highlight
    t: "#3b7a2a", // stem
    r: "#b5651d", // pot
  },
};
