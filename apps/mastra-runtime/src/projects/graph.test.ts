import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

import { rowDocTablePath, synthesizeRowEdges } from "./graph.js";
import { getProjectIndexStore, type ProjectIndexStore } from "./store.js";
import { rowDocPath, tableDocPath } from "./tables-index.js";
import { ProjectTablesStore } from "./tables.js";

const PROJECT = "p-graph";
const ACTOR = { actor: "tester", actorKind: "user" as const };

describe("row-edge synthesis (pure)", () => {
  it("derives the table path from a row-doc path only", () => {
    assert.equal(rowDocTablePath("~customers/r-1"), "~customers");
    assert.equal(rowDocTablePath("~customers"), null);
    assert.equal(rowDocTablePath("pages/a.md"), null);
  });

  it("emits row→table edges only when the table node is present", () => {
    const edges = synthesizeRowEdges(
      new Set(["~t1", "~t1/r-a", "~t1/r-b", "~orphan/r-c", "pages/a.md"]),
    );
    assert.deepEqual(
      edges.map((e) => `${e.from}→${e.to}:${e.rel}`).sort(),
      ["~t1/r-a→~t1:row", "~t1/r-b→~t1:row"],
    );
  });
});

describe("project graph read model", () => {
  let root: string;
  let index: ProjectIndexStore;
  let tables: ProjectTablesStore;
  let tableId: string;

  before(async () => {
    root = await mkdtemp(join(tmpdir(), "agent-os-graph-"));
    await mkdir(join(root, "data"), { recursive: true });
    index = getProjectIndexStore(root);
    tables = new ProjectTablesStore(root);

    const table = await tables.createTableIn(PROJECT, {
      title: "Customers",
      fields: [{ name: "name", type: "text" }],
    });
    tableId = table.id;
    await tables.addRowIn(PROJECT, tableId, { cells: { name: "Acme" } });
    await tables.addRowIn(PROJECT, tableId, { cells: { name: "Initech" } });

    await index.upsertPageIn(PROJECT, {
      path: "pages/a.md",
      frontmatter: { type: "doc" },
      body: `Links to [b](b.md) and embeds [customers](table:${tableId}).`,
      ...ACTOR,
    });
    await index.upsertPageIn(PROJECT, {
      path: "pages/b.md",
      frontmatter: { type: "doc" },
      body: `Points at a [missing page](missing.md).`,
      ...ACTOR,
    });
  });

  after(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("records a page→table 'embed' edge for table: links", async () => {
    const graph = await index.graphIn(PROJECT);
    const embed = graph.edges.find((e) => e.rel === "embed");
    assert.ok(embed, "embed edge should exist");
    assert.equal(embed.from, "pages/a.md");
    assert.equal(embed.to, tableDocPath(tableId));
  });

  it("excludes row docs by default and filters dangling edges", async () => {
    const graph = await index.graphIn(PROJECT);
    const paths = graph.nodes.map((n) => n.path);
    assert.ok(paths.includes("pages/a.md"));
    assert.ok(paths.includes(tableDocPath(tableId)));
    assert.ok(paths.every((p) => !rowDocTablePath(p)), "no row docs by default");

    assert.ok(
      graph.edges.some((e) => e.from === "pages/a.md" && e.to === "pages/b.md" && e.rel === "link"),
    );
    // b.md links to missing.md, which has no node — the edge must be dropped
    // (the renderer throws on unknown ids) without flagging truncation.
    assert.ok(graph.edges.every((e) => e.to !== "pages/missing.md"));
    assert.equal(graph.truncated.nodes, false);
    assert.equal(graph.truncated.edges, false);
    assert.equal(graph.totals.edges, graph.edges.length);
  });

  it("includes rows + synthesized row→table edges on demand", async () => {
    const graph = await index.graphIn(PROJECT, { includeRows: true });
    const rowNodes = graph.nodes.filter((n) => rowDocTablePath(n.path));
    assert.equal(rowNodes.length, 2);
    assert.ok(rowNodes.every((n) => n.type === "Row"));
    const rowEdges = graph.edges.filter((e) => e.rel === "row");
    assert.equal(rowEdges.length, 2);
    assert.ok(rowEdges.every((e) => e.to === tableDocPath(tableId)));
    assert.ok(rowEdges.some((e) => rowDocPath(tableId, e.from.split("/")[1] ?? "") === e.from));
  });

  it("flags truncation from real totals when capped", async () => {
    const graph = await index.graphIn(PROJECT, { includeRows: true, nodeLimit: 2, edgeLimit: 1 });
    assert.equal(graph.nodes.length, 2);
    assert.equal(graph.truncated.nodes, true);
    assert.ok(graph.totals.nodes > graph.nodes.length);
    assert.ok(graph.edges.length <= 1);
    assert.equal(graph.truncated.edges, true);
  });
});
