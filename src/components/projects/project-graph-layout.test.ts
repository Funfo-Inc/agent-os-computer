import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { edgeBetween, layoutFocus, layoutOverview, NAME_SECOND_LEVEL_UNDER, wrapLabel, type GraphLayout } from "./project-graph-layout";
import { buildGraphModel, GRAPH_ROOT_ID } from "./project-graph-model";
import type { ProjectGraphEdge, ProjectGraphNode } from "./types";

const page = (path: string, title = path): ProjectGraphNode => ({ path, type: "Page", title });

function pages(count: number, prefix = "pages/p"): ProjectGraphNode[] {
  return Array.from({ length: count }, (_, i) => page(`${prefix}${i}.md`, `Page ${i}`));
}

function rows(tableId: string, count: number): ProjectGraphNode[] {
  return [
    { path: `~${tableId}`, type: "Table", title: `Table ${tableId}` },
    ...Array.from({ length: count }, (_, i) => ({ path: `~${tableId}/r${i}`, type: "Row", title: `Row ${i}` })),
  ];
}

/** Circles with words in them must not touch; dots may sit close but not stack. */
function overlaps(layout: GraphLayout): string[] {
  const hits: string[] = [];
  const nodes = layout.nodes;
  for (let a = 0; a < nodes.length; a += 1) {
    for (let b = a + 1; b < nodes.length; b += 1) {
      const left = nodes[a]!;
      const right = nodes[b]!;
      const distance = Math.hypot(left.x - right.x, left.y - right.y);
      if (distance < left.r + right.r - 1) hits.push(`${left.id} × ${right.id} (${distance.toFixed(1)})`);
    }
  }
  return hits;
}

const SHAPES: Record<string, ProjectGraphNode[]> = {
  "one page": pages(1),
  "a few pages": pages(5),
  "eight pages": pages(8),
  "nine pages": pages(9),
  "a flat forty": pages(NAME_SECOND_LEVEL_UNDER),
  "a flat hundred and twenty": pages(120),
  "small with a folder": [...pages(3), ...pages(6, "pages/customers/c")],
  "just over the naming limit": [...pages(5), ...pages(40, "pages/customers/c")],
  "a Table with a thousand rows": [...pages(6), ...rows("t1", 1000)],
  "many hubs of mixed size": [
    ...Array.from({ length: 30 }, (_, i) =>
      Array.from({ length: i % 7 === 0 ? 60 : 3 }, (__, k) => page(`pages/hub${i}/c${k}.md`)),
    ).flat(),
    ...pages(20),
    ...rows("t1", 200),
    ...rows("t2", 5),
  ],
  "deep nesting": [page("pages/a/b/c/d/e.md"), page("pages/a/b/x.md"), page("pages/a/y.md"), ...pages(2)],
};

describe("layoutOverview", () => {
  for (const [name, nodes] of Object.entries(SHAPES)) {
    it(`draws everything without collisions: ${name}`, () => {
      const model = buildGraphModel(nodes, [], "Project");
      const layout = layoutOverview(model);
      assert.equal(layout.nodes.length, model.byId.size, "every entity is placed");
      assert.deepEqual(overlaps(layout), []);
      for (const node of layout.nodes) {
        assert.ok(node.x - node.r >= 0 && node.x + node.r <= layout.world.w, `${node.id} is inside the world`);
        assert.ok(node.y - node.r >= 0 && node.y + node.r <= layout.world.h, `${node.id} is inside the world`);
      }
    });
  }

  it("is the same every time", () => {
    const model = () => buildGraphModel(SHAPES["many hubs of mixed size"]!, [], "Project");
    assert.deepEqual(layoutOverview(model()).nodes, layoutOverview(model()).nodes);
  });

  it("copes with an empty Project", () => {
    const layout = layoutOverview(buildGraphModel([], [], "Project"));
    assert.deepEqual(layout.nodes.map((node) => node.id), [GRAPH_ROOT_ID]);
    assert.ok(layout.world.w > 0);
  });

  it("names the second level of a small Project and dots it in a big one", () => {
    const small = layoutOverview(buildGraphModel(SHAPES["small with a folder"]!, [], "P"));
    assert.equal(small.byId.get("pages/customers/c0.md")?.mark, "named");
    const big = layoutOverview(buildGraphModel(SHAPES["just over the naming limit"]!, [], "P"));
    assert.equal(big.byId.get("pages/customers/c0.md")?.mark, "dot");
  });

  it("keeps a big branch's named children fanned behind it, not wrapped around the circle", () => {
    const model = buildGraphModel(
      [page("pages/a.md"), page("pages/b.md"), { path: "~t1", type: "Table", title: "T" }, ...Array.from({ length: 5 }, (_, i) => ({ path: `~t1/r${i}`, type: "Row", title: `R${i}` }))],
      [],
      "P",
    );
    const layout = layoutOverview(model);
    const center = layout.byId.get(GRAPH_ROOT_ID)!;
    const angleOf = (id: string) => {
      const node = layout.byId.get(id)!;
      return Math.atan2(node.y - center.y, node.x - center.x);
    };
    const hub = angleOf("~t1");
    for (let i = 0; i < 5; i += 1) {
      const apart = Math.abs(Math.atan2(Math.sin(angleOf(`~t1/r${i}`) - hub), Math.cos(angleOf(`~t1/r${i}`) - hub)));
      assert.ok(apart < 1.4, `row ${i} is ${apart.toFixed(2)} rad off its Table`);
    }
    assert.deepEqual(overlaps(layout), []);
  });

  it("draws a spoke to each thing inside a branch, and from the Project to each branch", () => {
    const layout = layoutOverview(buildGraphModel(SHAPES["small with a folder"]!, [], "P"));
    assert.ok(layout.spokes.some((s) => s.kind === "branch" && s.from === GRAPH_ROOT_ID && s.to === "pages/p0.md"));
    assert.ok(layout.spokes.some((s) => s.kind === "child" && s.from === "folder:pages/customers" && s.to === "pages/customers/c0.md"));
  });
});

describe("layoutFocus", () => {
  const edges: ProjectGraphEdge[] = [
    { from: "pages/hub.md", to: "pages/out.md", rel: "link" },
    { from: "pages/in.md", to: "pages/hub.md", rel: "link" },
  ];
  const nodes = [
    page("pages/hub.md"),
    page("pages/hub/a.md"),
    page("pages/hub/b.md"),
    page("pages/out.md"),
    page("pages/in.md"),
    ...pages(50),
  ];
  const model = buildGraphModel(nodes, edges, "P");
  const layout = layoutFocus(model, "pages/hub.md");
  const at = (id: string) => layout.byId.get(id)!;

  it("centers it, with the parent above and the children below", () => {
    const focus = at("pages/hub.md");
    assert.equal(focus.mark, "focus");
    assert.ok(at(GRAPH_ROOT_ID).y < focus.y);
    assert.ok(at("pages/hub/a.md").y > focus.y);
    assert.ok(at("pages/hub/b.md").y > focus.y);
    assert.equal(at("pages/hub/a.md").mark, "named");
  });

  it("names what it links to, and rings the rest as dots", () => {
    assert.equal(at("pages/out.md").mark, "named");
    assert.equal(at("pages/in.md").mark, "named");
    assert.equal(at("pages/p0.md").mark, "dot");
  });

  it("draws everything without collisions", () => {
    assert.equal(layout.nodes.length, model.byId.size);
    assert.deepEqual(overlaps(layout), []);
  });

  it("opens zoomed to the neighborhood, with the ring outside it", () => {
    const fit = layout.fit!;
    const inside = (id: string) => {
      const node = at(id);
      return node.x >= fit.x && node.x <= fit.x + fit.w && node.y >= fit.y && node.y <= fit.y + fit.h;
    };
    for (const id of ["pages/hub.md", GRAPH_ROOT_ID, "pages/hub/a.md", "pages/out.md", "pages/in.md"]) {
      assert.ok(inside(id), `${id} is in view`);
    }
    assert.ok(!inside("pages/p0.md"));
    assert.equal(layoutOverview(model).fit, null);
  });

  it("holds up with many children and many links", () => {
    const busyEdges = Array.from({ length: 40 }, (_, i) => ({ from: "pages/hub.md", to: `pages/p${i}.md`, rel: "link" }));
    const busy = buildGraphModel(
      [page("pages/hub.md"), ...pages(40), ...Array.from({ length: 30 }, (_, i) => page(`pages/hub/c${i}.md`))],
      busyEdges,
      "P",
    );
    assert.deepEqual(overlaps(layoutFocus(busy, "pages/hub.md")), []);
  });

  it("falls back to the overview for the Project or a vanished id", () => {
    assert.equal(layoutFocus(model, GRAPH_ROOT_ID).byId.get(GRAPH_ROOT_ID)?.mark, "root");
    assert.equal(layoutFocus(model, "pages/gone.md").byId.get(GRAPH_ROOT_ID)?.mark, "root");
  });
});

describe("wrapLabel", () => {
  it("leaves a short name alone", () => {
    assert.deepEqual(wrapLabel("Refunds", 11), ["Refunds"]);
  });

  it("breaks Latin at a space", () => {
    assert.deepEqual(wrapLabel("Refund policy", 11), ["Refund", "policy"]);
  });

  it("breaks Japanese anywhere, counting each character as two", () => {
    assert.deepEqual(wrapLabel("入金照合レポート", 8), ["入金照合", "レポート"]);
  });

  it("ends with an ellipsis when the name doesn't fit, within the width", () => {
    const lines = wrapLabel("A very long page title that goes on for a while", 11);
    assert.equal(lines.length, 2);
    assert.ok(lines[1]!.endsWith("…"));
    assert.ok(lines[1]!.length <= 11);
    const japanese = wrapLabel("二〇二六年七月の入金照合レポートの詳細", 8);
    assert.ok(japanese[1]!.endsWith("…"));
  });

  it("breaks a long word rather than overflowing", () => {
    assert.deepEqual(wrapLabel("abcdefghijklmnop", 8, 2), ["abcdefgh", "ijklmnop"]);
  });

  it("handles nothing", () => {
    assert.deepEqual(wrapLabel("   ", 8), []);
  });
});

describe("edgeBetween", () => {
  it("runs from circle edge to circle edge", () => {
    const line = edgeBetween({ x: 0, y: 0, r: 10 }, { x: 100, y: 0, r: 20 });
    assert.deepEqual(line, { x1: 10, y1: 0, x2: 77, y2: 0 });
  });

  it("offsets sideways so a link each way draws as two lines", () => {
    const line = edgeBetween({ x: 0, y: 0, r: 10 }, { x: 100, y: 0, r: 10 }, 3);
    assert.equal(line?.y1, 3);
    assert.equal(line?.y2, 3);
  });

  it("draws nothing between circles that touch", () => {
    assert.equal(edgeBetween({ x: 0, y: 0, r: 10 }, { x: 5, y: 0, r: 10 }), null);
  });
});
