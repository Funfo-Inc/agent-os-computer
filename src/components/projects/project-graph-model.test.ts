import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  ancestorIds,
  buildGraphModel,
  GRAPH_ROOT_ID,
  GRAPH_SLOT_COUNT,
  neighborhood,
  searchGraph,
} from "./project-graph-model";
import type { ProjectGraphEdge, ProjectGraphNode } from "./types";

const page = (path: string, title = path, extra: Partial<ProjectGraphNode> = {}): ProjectGraphNode => ({
  path,
  type: "Page",
  title,
  ...extra,
});

describe("buildGraphModel", () => {
  it("hangs Pages off the Project, ignoring the pages/ folder itself", () => {
    const model = buildGraphModel([page("pages/a.md"), page("reports/q1.md")], [], "Sales");
    assert.equal(model.root.title, "Sales");
    assert.equal(model.byId.get("pages/a.md")?.parentId, GRAPH_ROOT_ID);
    assert.equal(model.byId.get("reports/q1.md")?.parentId, "folder:reports");
    assert.equal(model.byId.get("folder:reports")?.parentId, GRAPH_ROOT_ID);
    assert.equal(model.byId.get("folder:pages"), undefined);
  });

  it("makes folders from paths, nested as they are", () => {
    const model = buildGraphModel([page("pages/a/b/c.md")], [], "P");
    assert.equal(model.byId.get("pages/a/b/c.md")?.parentId, "folder:pages/a/b");
    assert.equal(model.byId.get("folder:pages/a/b")?.parentId, "folder:pages/a");
    assert.equal(model.byId.get("folder:pages/a")?.parentId, GRAPH_ROOT_ID);
    assert.equal(model.byId.get("folder:pages/a")?.title, "a");
    assert.equal(model.byId.get("pages/a/b/c.md")?.depth, 3);
    assert.equal(model.byId.get("folder:pages/a")?.descendants, 2);
    assert.equal(model.root.descendants, 3);
  });

  it("lets a Page named like a folder stand for that folder", () => {
    const model = buildGraphModel([page("pages/customers.md"), page("pages/customers/acme.md")], [], "P");
    assert.equal(model.byId.get("pages/customers/acme.md")?.parentId, "pages/customers.md");
    assert.equal(model.byId.get("folder:pages/customers"), undefined);
  });

  it("puts rows under their Table, and a row whose Table was cut off under the Project", () => {
    const model = buildGraphModel(
      [
        { path: "~t1", type: "Table", title: "Sales" },
        { path: "~t1/r1", type: "Row", title: "Row 1" },
        { path: "~gone/r2", type: "Row", title: "Row 2" },
      ],
      [{ from: "~t1/r1", to: "~t1", rel: "row" }],
      "P",
    );
    assert.equal(model.byId.get("~t1")?.kind, "table");
    assert.equal(model.byId.get("~t1/r1")?.kind, "row");
    assert.equal(model.byId.get("~t1/r1")?.parentId, "~t1");
    assert.equal(model.byId.get("~gone/r2")?.parentId, GRAPH_ROOT_ID);
  });

  it("counts links in both directions, once each, and not containment or self-links", () => {
    const edges: ProjectGraphEdge[] = [
      { from: "pages/a.md", to: "pages/b.md", rel: "link" },
      { from: "pages/a.md", to: "pages/b.md", rel: "related" },
      { from: "pages/a.md", to: "pages/a.md", rel: "link" },
      { from: "pages/b.md", to: "pages/missing.md", rel: "link" },
      { from: "~t1/r1", to: "~t1", rel: "row" },
    ];
    const model = buildGraphModel(
      [page("pages/a.md"), page("pages/b.md"), { path: "~t1", type: "Table", title: "T" }, { path: "~t1/r1", type: "Row", title: "R" }],
      edges,
      "P",
    );
    assert.deepEqual(model.byId.get("pages/a.md")?.linksOut, ["pages/b.md"]);
    assert.deepEqual(model.byId.get("pages/b.md")?.linksIn, ["pages/a.md"]);
    assert.deepEqual(model.byId.get("pages/b.md")?.linksOut, []);
    assert.deepEqual(model.byId.get("~t1")?.linksIn, []);
  });

  it("orders the intro first and Tables after Pages, with numbers in number order", () => {
    const model = buildGraphModel(
      [
        { path: "~t1", type: "Table", title: "Alpha table" },
        page("pages/z.md", "Zed"),
        page("pages/day-10.md", "Day 10"),
        page("pages/day-2.md", "Day 2"),
        page("pages/intro.md", "Welcome"),
      ],
      [],
      "P",
    );
    assert.deepEqual(model.root.childIds, ["pages/intro.md", "pages/day-2.md", "pages/day-10.md", "pages/z.md", "~t1"]);
  });

  it("carries the pin from the payload", () => {
    const model = buildGraphModel([page("pages/a.md", "A", { pinned: true }), page("pages/b.md")], [], "P");
    assert.equal(model.byId.get("pages/a.md")?.pinned, true);
    assert.equal(model.byId.get("pages/b.md")?.pinned, false);
  });
});

describe("branch colors", () => {
  const manyHubs = (count: number) =>
    Array.from({ length: count }, (_, i) => page(`pages/hub-${i}/child.md`, `Child ${i}`));

  it("gives every branch of a small Project its own color, descendants following", () => {
    const model = buildGraphModel([page("pages/a.md"), page("pages/b.md"), page("pages/c/d.md")], [], "P");
    const slots = model.root.childIds.map((id) => model.byId.get(id)?.slot);
    assert.equal(new Set(slots).size, 3);
    assert.ok(slots.every((slot) => slot !== null));
    assert.equal(model.byId.get("pages/c/d.md")?.slot, model.byId.get("folder:pages/c")?.slot);
  });

  it("leaves lone Pages neutral in a big Project and never repeats a color", () => {
    const leaves = Array.from({ length: 10 }, (_, i) => page(`pages/leaf-${i}.md`));
    const model = buildGraphModel([...manyHubs(3), ...leaves], [], "P");
    assert.equal(model.byId.get("pages/leaf-0.md")?.slot, null);
    const hubSlots = [0, 1, 2].map((i) => model.byId.get(`folder:pages/hub-${i}`)?.slot);
    assert.equal(new Set(hubSlots).size, 3);
  });

  it("stops at the palette size instead of cycling", () => {
    const model = buildGraphModel(manyHubs(GRAPH_SLOT_COUNT + 4), [], "P");
    const colored = model.root.childIds
      .map((id) => model.byId.get(id)?.slot)
      .filter((slot): slot is number => slot !== null && slot !== undefined);
    assert.equal(colored.length, GRAPH_SLOT_COUNT);
    assert.equal(new Set(colored).size, GRAPH_SLOT_COUNT);
  });

  it("doesn't repaint anyone when a Table's rows are hidden", () => {
    const pages = [...manyHubs(2), ...Array.from({ length: 8 }, (_, i) => page(`pages/leaf-${i}.md`))];
    const table = { path: "~t1", type: "Table", title: "T" };
    const withRows = buildGraphModel([...pages, table, { path: "~t1/r1", type: "Row", title: "R" }], [], "P");
    const withoutRows = buildGraphModel([...pages, table], [], "P");
    for (const id of ["~t1", "folder:pages/hub-0", "folder:pages/hub-1"]) {
      assert.equal(withRows.byId.get(id)?.slot, withoutRows.byId.get(id)?.slot);
    }
  });
});

describe("helpers", () => {
  const model = buildGraphModel(
    [page("pages/a/b.md", "Beta"), page("pages/c.md", "顧客リスト")],
    [{ from: "pages/c.md", to: "pages/a/b.md", rel: "link" }],
    "P",
  );

  it("lights a node's parent and links", () => {
    assert.deepEqual([...neighborhood(model, "pages/a/b.md")].sort(), ["folder:pages/a", "pages/a/b.md", "pages/c.md"].sort());
  });

  it("walks up to the Project", () => {
    assert.deepEqual(ancestorIds(model, "pages/a/b.md"), ["folder:pages/a", GRAPH_ROOT_ID]);
  });

  it("searches names and paths, Japanese and width-insensitive", () => {
    assert.deepEqual(searchGraph(model, "BETA").map((hit) => hit.id), ["pages/a/b.md"]);
    assert.deepEqual(searchGraph(model, "顧客").map((hit) => hit.id), ["pages/c.md"]);
    assert.deepEqual(searchGraph(model, "ｂｅｔａ").map((hit) => hit.id), ["pages/a/b.md"]);
    assert.deepEqual(searchGraph(model, "   "), []);
  });
});
