import assert from "node:assert/strict";
import { test } from "node:test";

import {
  DEFAULT_VIEW_ASPECT,
  MAX_AGENT_COLS,
  centerMemberLane,
  layoutOrgChart,
  orgBranchPath,
  memberLaneBounds,
  type OrgChartInput,
  type OrgMemberInput,
} from "./org-tree-layout";

// The org-chart layout is pure geometry — unit-test it directly (no React/DOM).

type A = { slug: string };

function input(over: Partial<OrgChartInput<A>> = {}): OrgChartInput<A> {
  return { admin: null, members: [], ...over };
}

test("empty chart still yields a positive world and no nodes", () => {
  const out = layoutOrgChart(input());
  assert.equal(out.admin, null);
  assert.equal(out.members.length, 0);
  assert.ok(out.world.w > 0 && out.world.h > 0);
  assert.equal(out.edges.length, 0);
});

test("admin (管理者) is a fixed dock: data only, no world footprint, no edges", () => {
  const withAdmin = layoutOrgChart(
    input({
      admin: { id: "administrator", name: "管理者", agent: { slug: "administrator" } },
      members: [
        { userId: "u1", name: "A", agents: [{ id: "x", name: "X", agent: { slug: "x" } }] },
        { userId: "u2", name: "B", agents: [] },
      ],
    }),
  );
  const withoutAdmin = layoutOrgChart(
    input({
      admin: null,
      members: [
        { userId: "u1", name: "A", agents: [{ id: "x", name: "X", agent: { slug: "x" } }] },
        { userId: "u2", name: "B", agents: [] },
      ],
    }),
  );

  assert.ok(withAdmin.admin, "admin data laid out");
  // The 管理者 is rendered as a fixed viewport dock, so it must NOT change the
  // world bounds: same members ⇒ identical world with or without the admin.
  assert.deepEqual(withAdmin.world, withoutAdmin.world, "admin doesn't affect world bounds");
  // Only the member→agent edge for u1's agent — the admin connects to nothing.
  assert.equal(withAdmin.edges.length, 1);
});

test("members do not overlap and agents fan out under their member", () => {
  const out = layoutOrgChart(
    input({
      admin: { id: "leader", name: "管理者", agent: { slug: "leader" } },
      members: [
        {
          userId: "u1",
          name: "A",
          agents: [
            { id: "a1", name: "A1", agent: { slug: "a1" } },
            { id: "a2", name: "A2", agent: { slug: "a2" } },
          ],
        },
        { userId: "u2", name: "B", agents: [{ id: "b1", name: "B1", agent: { slug: "b1" } }] },
      ],
    }),
  );

  const [m0, m1] = out.members;
  assert.ok(m0!.rect.x + m0!.rect.w <= m1!.rect.x, "member blocks don't overlap horizontally");

  // u1's two agents fan out in a row (same y, increasing x) — not a column.
  const [a1, a2] = m0!.agents;
  assert.equal(a1!.rect.y, a2!.rect.y, "agents in a row share a baseline");
  assert.ok(a2!.rect.x > a1!.rect.x, "second agent sits to the right of the first");
  assert.ok(a2!.rect.x >= a1!.rect.x + a1!.rect.w, "agents in a row don't overlap");

  // World grows tall enough to contain the agent grid.
  assert.ok(out.world.h >= a2!.rect.y + a2!.rect.h);
});

test("a small roster of narrow lanes stays in a single row", () => {
  const out = layoutOrgChart(
    input({
      members: Array.from({ length: 4 }, (_, i) => ({
        userId: `u${i}`,
        name: `M${i}`,
        agents: [{ id: `a${i}`, name: `A${i}`, agent: { slug: `a${i}` } }],
      })),
    }),
  );
  // All member cards share one baseline — no wrapping for a small team.
  const ys = new Set(out.members.map((m) => m.rect.y));
  assert.equal(ys.size, 1, "all members on a single row");
  // And they march strictly left-to-right.
  for (let i = 1; i < out.members.length; i += 1) {
    assert.ok(
      out.members[i - 1]!.rect.x < out.members[i]!.rect.x,
      "members ordered left-to-right",
    );
  }
});

test("a few members with wide agent grids wrap instead of one long strip", () => {
  // Realistic roster: 4 members whose two columns of agents each make a single
  // row wider than the pane — the wrap rule measures footprints, not member
  // count, so this wraps into a 2×2 grid.
  const out = layoutOrgChart(
    input({
      members: [5, 11, 6, 3].map((agentCount, i) => ({
        userId: `u${i}`,
        name: `M${i}`,
        agents: Array.from({ length: agentCount }, (_, j) => ({
          id: `a${i}-${j}`,
          name: `A${i}-${j}`,
          agent: { slug: `a${i}-${j}` },
        })),
      })),
    }),
  );

  const rowYs = new Set(out.members.map((m) => m.rect.y));
  const colXs = new Set(out.members.map((m) => m.rect.x));
  assert.equal(rowYs.size, 2, "four wide lanes wrap onto two rows");
  assert.equal(colXs.size, 2, "…of two aligned columns");
  // The wrapped chart is meaningfully squarer than the single row.
  assert.ok(out.world.w / out.world.h < 2, "world aspect is readable, not a strip");
});

test("a large roster wraps into a grid instead of one long row", () => {
  const count = 8;
  const out = layoutOrgChart(
    input({
      members: Array.from({ length: count }, (_, i) => ({
        userId: `u${i}`,
        name: `M${i}`,
        agents: [{ id: `a${i}`, name: `A${i}`, agent: { slug: `a${i}` } }],
      })),
    }),
  );

  // The roster is spread over more than one row and only a few columns —
  // a grid, not one member per column across a single long row.
  const rowYs = new Set(out.members.map((m) => m.rect.y));
  const colXs = new Set(out.members.map((m) => m.rect.x));
  assert.ok(rowYs.size > 1, "members wrap onto multiple rows");
  assert.ok(colXs.size < count, "members share columns rather than one row each");

  // Rows don't overlap: every member on a lower row starts below the bottom of
  // every member on the row above it.
  const sorted = [...out.members].sort((a, b) => a.rect.y - b.rect.y);
  const firstRowY = sorted[0]!.rect.y;
  const firstRow = sorted.filter((m) => m.rect.y === firstRowY);
  const secondRow = sorted.filter((m) => m.rect.y > firstRowY);
  const firstRowBottom = Math.max(
    ...firstRow.flatMap((m) => [m.rect.y + m.rect.h, ...m.agents.map((a) => a.rect.y + a.rect.h)]),
  );
  for (const m of secondRow) {
    assert.ok(m.rect.y >= firstRowBottom, "next row clears the first row's agents");
  }
});

function lanes(count: number, agentsEach = 0): OrgMemberInput<A>[] {
  return Array.from({ length: count }, (_, i) => ({
    userId: `u${i}`,
    name: `M${i}`,
    agents: Array.from({ length: agentsEach }, (_, j) => ({
      id: `a${i}-${j}`,
      name: `A${i}-${j}`,
      agent: { slug: `a${i}-${j}` },
    })),
  }));
}

test("centerMemberLane puts the caller in the middle of a single row", () => {
  // 5 narrow one-agent lanes stay in one row; the middle slot is index 2.
  const out = centerMemberLane(lanes(5, 1), "u4");
  assert.deepEqual(
    out.map((l) => l.userId),
    ["u0", "u1", "u4", "u2", "u3"],
  );
  // Everyone else keeps their relative order.
});

test("centerMemberLane targets the middle cell of the middle row in a grid", () => {
  // 11 members wrap into 4 columns → rows of 4/4/3; the visual center is the
  // second cell of row 1, i.e. index 5 in row-major order.
  const out = centerMemberLane(lanes(11), "u0");
  assert.equal(out[5]!.userId, "u0");
  assert.deepEqual(
    out.map((l) => l.userId),
    ["u1", "u2", "u3", "u4", "u5", "u0", "u6", "u7", "u8", "u9", "u10"],
  );
  const chart = layoutOrgChart(input({ members: out }));
  const rows = [...new Set(chart.members.map((m) => m.rect.y))];
  assert.equal(rows.length, 3);
  assert.equal(chart.members.find((m) => m.userId === "u0")!.rect.y, rows[1]);
});

test("centerMemberLane is a no-op for unknown or missing users", () => {
  const input5 = lanes(5);
  assert.deepEqual(centerMemberLane(input5, "nobody"), input5);
  assert.deepEqual(centerMemberLane(input5, null), input5);
  // The unassigned lane (userId null) can never be "the caller".
  const withUnassigned = [...lanes(2), { userId: null, name: "Unassigned", agents: [] }];
  assert.deepEqual(centerMemberLane(withUnassigned, undefined), withUnassigned);
});

test("centerMemberLane leaves an already-centered caller untouched", () => {
  const input3 = lanes(3, 1);
  assert.equal(centerMemberLane(input3, "u1"), input3);
});

test("memberLaneBounds spans the member card and its whole agent grid", () => {
  const out = layoutOrgChart(
    input({
      members: [
        {
          userId: "u1",
          name: "A",
          agents: Array.from({ length: 5 }, (_, i) => ({
            id: `a${i}`,
            name: `A${i}`,
            agent: { slug: `a${i}` },
          })),
        },
        { userId: "u2", name: "B", agents: [] },
      ],
    }),
  );

  const lane = out.members.find((m) => m.userId === "u1")!;
  const b = memberLaneBounds(lane);
  // Every rect of the lane sits inside the bounds…
  for (const r of [lane.rect, ...lane.agents.map((a) => a.rect)]) {
    assert.ok(r.x >= b.x && r.y >= b.y, "rect starts inside bounds");
    assert.ok(r.x + r.w <= b.x + b.w && r.y + r.h <= b.y + b.h, "rect ends inside bounds");
  }
  // …and the bounds are tight: 5 agents hang in two columns, which are wider
  // than the member card, so the agents (not the card) set the width; the last
  // agent row sets the height.
  const gridLeft = Math.min(...lane.agents.map((a) => a.rect.x));
  const gridRight = Math.max(...lane.agents.map((a) => a.rect.x + a.rect.w));
  const gridBottom = Math.max(...lane.agents.map((a) => a.rect.y + a.rect.h));
  assert.equal(b.x, gridLeft);
  assert.equal(b.x + b.w, gridRight);
  assert.equal(b.y, lane.rect.y);
  assert.equal(b.y + b.h, gridBottom);

  // An agent-less lane's bounds are just the member card.
  const empty = out.members.find((m) => m.userId === "u2")!;
  assert.deepEqual(memberLaneBounds(empty), empty.rect);
});

test("layout is deterministic for the same input", () => {
  const i = input({
    admin: { id: "administrator", name: "管理者", agent: { slug: "administrator" } },
    members: [{ userId: "u1", name: "A", agents: [{ id: "x", name: "X", agent: { slug: "x" } }] }],
  });
  assert.deepEqual(layoutOrgChart(i), layoutOrgChart(i));
});

// Portrait viewports (phones): the wrap rules optimize for the real shape, so
// the chart stacks instead of fanning wide. `viewAspect` is width / height.
const PORTRAIT = 390 / 800;

function lane(userId: string, agentCount: number): OrgMemberInput<A> {
  return {
    userId,
    name: userId,
    agents: Array.from({ length: agentCount }, (_, i) => ({
      id: `${userId}-a${i}`,
      name: `A${i}`,
      agent: { slug: `${userId}-a${i}` },
    })),
  };
}

test("the default aspect is the wide-desktop one: no opts = explicit default", () => {
  const chart = input({ members: [lane("u1", 5), lane("u2", 2), lane("u3", 7)] });
  assert.deepEqual(
    layoutOrgChart(chart, { viewAspect: DEFAULT_VIEW_ASPECT }),
    layoutOrgChart(chart),
  );
});

test("on a portrait viewport a lone member's agents stack in one column", () => {
  const chart = input({ members: [lane("u1", 5)] });
  const wide = layoutOrgChart(chart);
  const tall = layoutOrgChart(chart, { viewAspect: PORTRAIT });
  const cols = (m: { agents: { rect: { x: number } }[] }) =>
    new Set(m.agents.map((a) => a.rect.x)).size;
  assert.equal(cols(wide.members[0]!), 2, "desktop hangs them left and right of one trunk");
  assert.equal(cols(tall.members[0]!), 1, "the phone stacks them");
  assert.ok(tall.world.h > tall.world.w, "the world turns portrait with the viewport");
  assert.ok(tall.world.w < wide.world.w);
});

test("a few portrait lanes stay one column when that reads larger than a grid", () => {
  const chart = input({ members: [lane("u1", 2), lane("u2", 2), lane("u3", 2)] });
  const tall = layoutOrgChart(chart, { viewAspect: PORTRAIT });
  assert.equal(new Set(tall.members.map((m) => m.rect.x)).size, 1);
  const ys = tall.members.map((m) => m.rect.y);
  assert.deepEqual(ys, [...ys].sort((a, b) => a - b), "in input order, top to bottom");
  assert.ok(tall.world.h > tall.world.w);
  // Three short lanes under each other fill a phone at 80%. Two columns of
  // them would be wider than the phone and show at about half size.
  const fit = Math.min(390 / tall.world.w, 800 / tall.world.h);
  assert.ok(fit > 0.75, `the whole team reads at ${fit}`);
});

test("centerMemberLane agrees with the portrait column", () => {
  const lanes = [lane("u1", 2), lane("u2", 2), lane("u3", 2)];
  const centered = centerMemberLane(lanes, "u3", PORTRAIT);
  const tall = layoutOrgChart(input({ members: centered }), { viewAspect: PORTRAIT });
  // Three lanes in one column: the caller takes the middle one.
  assert.equal(tall.members[1]!.userId, "u3");
});

test("a dense portrait overview contains every agent without overlapping lanes", () => {
  const counts = [25, 11, 6, 3, 8, 2, 0, 4];
  const chart = input({ members: counts.map((count, i) => lane(`u${i}`, count)) });
  const out = layoutOrgChart(chart, { viewAspect: PORTRAIT });
  assert.equal(out.edges.length, counts.reduce((a, b) => a + b, 0));
  const bounds = out.members.map(memberLaneBounds);
  for (const [i, rect] of bounds.entries()) {
    assert.ok(rect.x >= 0 && rect.y >= 0);
    assert.ok(rect.x + rect.w <= out.world.w && rect.y + rect.h <= out.world.h);
    for (const other of bounds.slice(i + 1)) {
      assert.ok(
        rect.x + rect.w <= other.x || other.x + other.w <= rect.x ||
        rect.y + rect.h <= other.y || other.y + other.h <= rect.y,
        "member lanes do not overlap",
      );
    }
  }
  assert.ok(new Set(out.members.map((m) => m.rect.x)).size > 1);
});

test("the welcome chart wraps a growing agent roster to fit a narrow frame", () => {
  const agents = Array.from({ length: 10 }, (_, i) => ({
    id: `agent-${i}`, name: `Agent ${i}`, agent: { slug: `agent-${i}` },
  }));
  const chart = input({ members: [{ userId: "owner", name: "Owner", agents }] });
  for (const maxAgentCols of [1, 2]) {
    const layout = layoutOrgChart(chart, { maxAgentCols });
    const member = layout.members[0]!;
    const topRow = member.agents.filter((agent) => agent.rect.y === member.agents[0]!.rect.y);
    assert.equal(topRow.length, maxAgentCols);
    assert.equal(layout.edges.length, agents.length);
    const bounds = memberLaneBounds(member);
    assert.ok(bounds.x >= 0 && bounds.x + bounds.w <= layout.world.w);
    assert.ok(bounds.y + bounds.h <= layout.world.h);
  }
});

test("branches reach each agent between the cards, in every lane shape", () => {
  for (const viewAspect of [DEFAULT_VIEW_ASPECT, PORTRAIT]) {
    const members = [1, 2, 3, 5, 7, 10, 16, 30].map((n) => lane(`member-${n}`, n));
    const chart = layoutOrgChart(input({ members }), { viewAspect });
    const cards = chart.members.flatMap((m) => [m.rect, ...m.agents.map((a) => a.rect)]);
    for (const { from, to, points } of chart.edges) {
      // Out of the bottom of the member card…
      const start = points[0]!;
      assert.equal(start.y, from.y + from.h);
      assert.ok(start.x > from.x && start.x < from.x + from.w);
      // …and onto the border of the agent's card.
      const end = points.at(-1)!;
      assert.ok(end.x >= to.x && end.x <= to.x + to.w && end.y >= to.y && end.y <= to.y + to.h);
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1]!;
        const b = points[i]!;
        assert.ok(a.x === b.x || a.y === b.y, "every run is horizontal or vertical");
        for (const r of cards) {
          assert.ok(
            Math.max(a.x, b.x) <= r.x || Math.min(a.x, b.x) >= r.x + r.w ||
            Math.max(a.y, b.y) <= r.y || Math.min(a.y, b.y) >= r.y + r.h,
            "connector stays outside card interiors",
          );
        }
      }
    }
  }
});

/** Distinct x positions of a lane's agent cards, left to right. */
function columns(chart: ReturnType<typeof layoutOrgChart<A>>, userId: string): number[] {
  const agents = chart.members.find((m) => m.userId === userId)!.agents;
  return [...new Set(agents.map((a) => a.rect.x))].sort((a, b) => a - b);
}

test("one person's first agents sit in a row, and more hang off a trunk under the card", () => {
  const row = layoutOrgChart(input({ members: [lane("u", 3)] }));
  assert.equal(new Set(row.members[0]!.agents.map((a) => a.rect.y)).size, 1);
  // Fed from above: every branch ends on the top edge of its card.
  for (const edge of row.edges) assert.equal(edge.points.at(-1)!.y, edge.to.y);

  const ladder = layoutOrgChart(input({ members: [lane("u", 10)] }));
  const member = ladder.members[0]!;
  assert.equal(columns(ladder, "u").length, 2);
  const trunkX = member.rect.x + member.rect.w / 2;
  for (const edge of ladder.edges) {
    // One straight line down from the member card, then a short step sideways.
    assert.deepEqual(edge.points.map((p) => p.x).slice(0, 2), [trunkX, trunkX]);
    assert.equal(edge.points.length, 3);
    const end = edge.points.at(-1)!;
    assert.equal(end.y, edge.to.y + edge.to.h / 2);
    assert.ok(end.x === edge.to.x || end.x === edge.to.x + edge.to.w);
  }
});

test("in a team, three agents already hang off a trunk so lanes stay alike", () => {
  const chart = layoutOrgChart(input({ members: [lane("a", 3), lane("b", 6), lane("c", 2)] }));
  assert.equal(columns(chart, "a").length, 2);
  assert.equal(new Set(chart.members[0]!.agents.map((a) => a.rect.y)).size, 2);
  assert.equal(
    memberLaneBounds(chart.members[0]!).w,
    memberLaneBounds(chart.members[1]!).w,
    "a lane of three is as wide as a lane of six",
  );
});

test("a long roster splits evenly over two trunks instead of one tall one", () => {
  const chart = layoutOrgChart(input({ members: [lane("u", 16)] }));
  const xs = columns(chart, "u");
  assert.equal(xs.length, 4);
  const perColumn = xs.map((x) => chart.members[0]!.agents.filter((a) => a.rect.x === x).length);
  assert.deepEqual(perColumn, [4, 4, 4, 4]);
  // The two pairs of columns stand apart, so each reads as one group.
  assert.ok(xs[2]! - xs[1]! > xs[1]! - xs[0]!);
  // 13 agents: seven under the first trunk and six under the second.
  const odd = layoutOrgChart(input({ members: [lane("u", 13)] }));
  const oddXs = columns(odd, "u");
  const count = (x: number) => odd.members[0]!.agents.filter((a) => a.rect.x === x).length;
  assert.deepEqual(oddXs.map(count), [4, 3, 3, 3]);
});

test("a pane that is about square splits a long roster too", () => {
  // The HQ pane beside a chat is about as wide as it is tall.
  const squarish = { viewAspect: 0.9, maxAgentCols: MAX_AGENT_COLS };
  const long = layoutOrgChart(input({ members: [lane("u", 37)] }), squarish);
  const xs = columns(long, "u");
  const perColumn = xs.map((x) => long.members[0]!.agents.filter((a) => a.rect.x === x).length);
  // Two trunks of 10 rows, not one trunk of 19.
  assert.deepEqual(perColumn, [10, 9, 9, 9]);
  // A roster that reads well on one trunk keeps it.
  assert.equal(columns(layoutOrgChart(input({ members: [lane("u", 10)] }), squarish), "u").length, 2);
  assert.equal(columns(layoutOrgChart(input({ members: [lane("u", 24)] }), squarish), "u").length, 2);
});

test("a wide window gives a very long roster a third trunk", () => {
  const perColumn = (n: number) => {
    const chart = layoutOrgChart(input({ members: [lane("u", n)] }));
    return columns(chart, "u").map((x) => chart.members[0]!.agents.filter((a) => a.rect.x === x).length);
  };
  assert.deepEqual(perColumn(37), [10, 9, 9, 9]);
  assert.deepEqual(perColumn(48), [8, 8, 8, 8, 8, 8]);
});

test("a tall pane with room for two columns is not laid out like a phone", () => {
  const chart = input({ members: [lane("u", 9)] });
  // Without a hint, a frame this tall is taken for a phone: one column.
  assert.equal(columns(layoutOrgChart(chart, { viewAspect: 0.7 }), "u").length, 1);
  // The canvas knows the pane is wide enough for a trunk with cards on both sides.
  const roomy = layoutOrgChart(chart, { viewAspect: 0.7, maxAgentCols: MAX_AGENT_COLS });
  assert.equal(columns(roomy, "u").length, 2);
});

test("where a card sits depends only on its place in the lane", () => {
  const agents = lane("u", 7).agents;
  const before = layoutOrgChart(input({ members: [{ userId: "u", name: "u", agents }] }));
  const reordered = [agents[3]!, ...agents.slice(0, 3), ...agents.slice(4)];
  const after = layoutOrgChart(input({ members: [{ userId: "u", name: "u", agents: reordered }] }));
  assert.deepEqual(after.world, before.world);
  assert.deepEqual(
    after.members[0]!.agents.map((a) => a.rect),
    before.members[0]!.agents.map((a) => a.rect),
  );
  assert.deepEqual(
    after.edges.map((e) => e.points),
    before.edges.map((e) => e.points),
  );
  assert.equal(after.members[0]!.agents[0]!.id, agents[3]!.id);
});

test("orgBranchPath rounds each corner without overrunning a short run", () => {
  assert.equal(orgBranchPath([{ x: 0, y: 0 }]), "");
  assert.equal(orgBranchPath([{ x: 0, y: 0 }, { x: 0, y: 40 }]), "M0 0 L0 40");
  // A long run in, a long run out: the corner takes the full radius.
  assert.equal(
    orgBranchPath([{ x: 0, y: 0 }, { x: 0, y: 100 }, { x: 60, y: 100 }], 12),
    "M0 0 L0 88 Q0 100 12 100 L60 100",
  );
  // The run out is 10 long, so the corner may use 5 of it.
  assert.equal(
    orgBranchPath([{ x: 0, y: 0 }, { x: 0, y: 100 }, { x: -10, y: 100 }], 12),
    "M0 0 L0 95 Q0 100 -5 100 L-10 100",
  );
});

test("focused teams fit the pane at reading size and reserve height for wrapped names", () => {
  const team = lane("wei", 37);
  for (const [width, columns] of [[322, 1], [374, 1], [500, 2], [640, 3], [733, 4]] as const) {
    const chart = layoutOrgChart(input({ members: [team] }), {
      focusedWidth: width,
      cardHeights: new Map([[team.agents[0]!.id, 138]]),
    });
    const member = chart.members[0]!;
    const cards = member.agents.map((agent) => agent.rect);
    assert.equal(new Set(cards.map((card) => card.x)).size, columns);
    assert.equal(cards[0]!.h, 138);
    assert.ok(cards[columns]!.y > cards[0]!.y + cards[0]!.h);
    assert.ok(cards[columns]!.h < 138);
    assert.ok(memberLaneBounds(member).w <= width);
    assert.ok(cards.every((card) => card.y + card.h <= chart.world.h));
    for (const [index, edge] of chart.edges.entries()) {
      const card = cards[index]!;
      const end = edge.points.at(-1)!;
      assert.ok(end.x === card.x || end.x === card.x + card.w);
      assert.equal(end.y, card.y + card.h / 2);
    }
  }
});

/** A lane with `own` agents of the member's own and `shared` borrowed from someone else, mixed. */
function mixedLane(userId: string, own: number, shared: number): OrgMemberInput<A> {
  const owned = lane(userId, own).agents;
  const borrowed = Array.from({ length: shared }, (_, i) => ({
    id: `${userId}-s${i}`,
    name: `S${i}`,
    agent: { slug: `${userId}-s${i}` },
    shared: true,
  }));
  // Interleaved on purpose: the layout groups them, whatever the order.
  const agents: OrgMemberInput<A>["agents"] = [];
  for (let i = 0; i < Math.max(own, shared); i++) {
    if (owned[i]) agents.push(owned[i]!);
    if (borrowed[i]) agents.push(borrowed[i]!);
  }
  return { userId, name: userId, agents };
}

type Chart = ReturnType<typeof layoutOrgChart<A>>;

/** Every run straight, and none through a card: the member's or an agent's. */
function assertBranchesClear(chart: Chart) {
  const cards = chart.members.flatMap((m) => [m.rect, ...m.agents.map((a) => a.rect)]);
  for (const { points } of chart.edges) {
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1]!;
      const b = points[i]!;
      assert.ok(a.x === b.x || a.y === b.y, "every run is horizontal or vertical");
      for (const r of cards) {
        assert.ok(
          Math.max(a.x, b.x) <= r.x || Math.min(a.x, b.x) >= r.x + r.w ||
          Math.max(a.y, b.y) <= r.y || Math.min(a.y, b.y) >= r.y + r.h,
          "connector stays outside card interiors",
        );
      }
    }
  }
}

function edgesOf(chart: Chart, userId: string) {
  const member = chart.members.find((m) => m.userId === userId)!;
  const edges = chart.edges.filter((e) => e.memberId === userId);
  return {
    member,
    own: edges.filter((e) => !e.agent.shared),
    shared: edges.filter((e) => e.agent.shared),
  };
}

test("shared agents stand beside the own ones, on a branch out of the member card's right end", () => {
  for (const [own, shared] of [[2, 2], [5, 1], [10, 3], [37, 2], [1, 6]] as const) {
    const chart = layoutOrgChart(input({ members: [mixedLane("u", own, shared), lane("v", 4)] }));
    assertBranchesClear(chart);
    const { member, own: ownEdges, shared: sharedEdges } = edgesOf(chart, "u");
    const ownRight = Math.max(...ownEdges.map((e) => e.to.x + e.to.w));
    const sharedLeft = Math.min(...sharedEdges.map((e) => e.to.x));
    assert.ok(sharedLeft > ownRight, `${own}+${shared}: the shared group stands apart, right of the own one`);
    assert.equal(
      Math.min(...sharedEdges.map((e) => e.to.y)),
      Math.min(...ownEdges.map((e) => e.to.y)),
      "both groups start at the same height",
    );
    for (const edge of ownEdges) {
      assert.equal(edge.points[0]!.y, member.rect.y + member.rect.h, "own agents hang from the bottom");
      assert.ok(edge.points.every((p) => p.x < sharedLeft), "an own branch never reaches the shared group");
    }
    const out = { x: member.rect.x + member.rect.w, y: member.rect.y + member.rect.h / 2 };
    for (const edge of sharedEdges) {
      assert.deepEqual(edge.points[0], out, "a shared branch leaves from the card's right end");
      assert.equal(edge.points[1]!.y, out.y);
      assert.ok(edge.points[1]!.x > out.x);
    }
  }
});

test("in one column the shared agents come under the own ones, on a spine of their own", () => {
  const chart = layoutOrgChart(input({ members: [mixedLane("u", 4, 2)] }), { viewAspect: PORTRAIT });
  assertBranchesClear(chart);
  const { member, own, shared } = edgesOf(chart, "u");
  assert.equal(new Set(chart.members[0]!.agents.map((a) => a.rect.x)).size, 1);
  const ownBottom = Math.max(...own.map((e) => e.to.y + e.to.h));
  for (const edge of own) assert.equal(edge.points.at(-1)!.x, edge.to.x, "own cards hang from the left");
  for (const edge of shared) {
    assert.ok(edge.to.y > ownBottom, "under every own card");
    assert.equal(edge.points.at(-1)!.x, edge.to.x + edge.to.w, "shared cards hang from the right");
    assert.ok(edge.points[1]!.x > member.rect.x + member.rect.w, "their spine runs right of the member card");
  }
});

test("a focused team gives its shared agents columns of their own", () => {
  const team = mixedLane("wei", 37, 2);
  for (const [width, ownCols, sharedCols] of [[1200, 3, 1], [733, 2, 1], [500, 1, 1], [374, 1, 1]] as const) {
    const chart = layoutOrgChart(input({ members: [team] }), { focusedWidth: width });
    assertBranchesClear(chart);
    const { member, own, shared } = edgesOf(chart, "wei");
    assert.equal(new Set(own.map((e) => e.to.x)).size, ownCols, `${width}: own columns`);
    assert.equal(new Set(shared.map((e) => e.to.x)).size, sharedCols, `${width}: shared columns`);
    assert.ok(memberLaneBounds(member).w <= width, `${width}: fits the pane`);
    const ownCards = own.map((e) => e.to);
    if (width >= 500) {
      // Beside: the shared cards stand right of the own ones.
      assert.ok(Math.min(...shared.map((e) => e.to.x)) > Math.max(...ownCards.map((c) => c.x + c.w)));
    } else {
      // A phone: under them, hung from the right.
      assert.ok(Math.min(...shared.map((e) => e.to.y)) > Math.max(...ownCards.map((c) => c.y + c.h)));
      for (const edge of shared) assert.equal(edge.points.at(-1)!.x, edge.to.x + edge.to.w);
    }
  }
});

test("a member with only shared agents has them under the card, like their own", () => {
  const chart = layoutOrgChart(input({ members: [mixedLane("m", 0, 1), lane("v", 3)] }));
  const { member, shared } = edgesOf(chart, "m");
  assert.equal(shared.length, 1);
  assert.equal(shared[0]!.points[0]!.y, member.rect.y + member.rect.h);
});

test("where a shared card sits depends only on its place among the shared ones", () => {
  const mixed = mixedLane("u", 4, 3);
  const grouped = {
    ...mixed,
    agents: [...mixed.agents.filter((a) => !a.shared), ...mixed.agents.filter((a) => a.shared)],
  };
  const rects = (members: OrgMemberInput<A>[]) =>
    new Map(layoutOrgChart(input({ members })).members[0]!.agents.map((a) => [a.id, a.rect]));
  assert.deepEqual(rects([mixed]), rects([grouped]));
});
