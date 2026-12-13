import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

import { getProjectIndexStore, type ProjectIndexStore } from "./store.js";
import { rowDocPath, tableDocPath } from "./tables-index.js";
import { ProjectTablesStore } from "./tables.js";

const PROJECT = "p-test";

describe("database-table search indexing", () => {
  let root: string;
  let tables: ProjectTablesStore;
  let index: ProjectIndexStore;

  before(async () => {
    root = await mkdtemp(join(tmpdir(), "agent-os-tables-index-"));
    await mkdir(join(root, "data"), { recursive: true });
    tables = new ProjectTablesStore(root);
    index = getProjectIndexStore(root);
  });

  after(async () => {
    await rm(root, { recursive: true, force: true });
  });

  async function hitPaths(query: string): Promise<string[]> {
    const { hits } = await index.searchIn([PROJECT], { query });
    return hits.map((h) => h.path);
  }

  it("indexes a created table and its rows, searchable by title and cells", async () => {
    const table = await tables.createTableIn(PROJECT, {
      title: "Customers",
      fields: [
        { name: "name", type: "text" },
        { name: "tier", type: "select", options: ["gold", "silver"] },
      ],
    });
    const row = await tables.addRowIn(PROJECT, table.id, {
      cells: { name: "Acme Corporation", tier: "gold" },
    });

    // The table doc matches its title; the row doc matches a cell value.
    assert.ok((await hitPaths("customers")).includes(tableDocPath(table.id)));
    const acmeHits = await index.searchIn([PROJECT], { query: "acme" });
    const rowHit = acmeHits.hits.find((h) => h.path === rowDocPath(table.id, row.id));
    assert.ok(rowHit, "row doc should match a cell value");
    assert.equal(rowHit.title, "Acme Corporation");
    assert.equal(rowHit.type, "Row");
  });

  it("reflects cell edits and field renames in the index", async () => {
    const table = await tables.createTableIn(PROJECT, {
      title: "Deals",
      fields: [
        { name: "name", type: "text" },
        { name: "stage", type: "text" },
      ],
    });
    const row = await tables.addRowIn(PROJECT, table.id, {
      cells: { name: "Umbrella renewal", stage: "prospect" },
    });

    await tables.updateRowIn(PROJECT, table.id, row.id, { cells: { stage: "negotiation" } });
    assert.ok((await hitPaths("negotiation")).includes(rowDocPath(table.id, row.id)));
    assert.ok(!(await hitPaths("prospect")).includes(rowDocPath(table.id, row.id)));

    // Renaming a field migrates cells; the row doc is rebuilt with the new key.
    await tables.updateTableIn(PROJECT, table.id, {
      fields: [
        { name: "name", type: "text" },
        { name: "phase", type: "text" },
      ],
      renames: [{ from: "stage", to: "phase" }],
    });
    const { rows } = await index.queryIn(
      [PROJECT],
      `SELECT frontmatter FROM nodes WHERE path = '${rowDocPath(table.id, row.id)}'`,
    );
    const cells = JSON.parse(String(rows[0]?.[0] ?? "{}")) as Record<string, unknown>;
    assert.equal(cells.phase, "negotiation");
    assert.ok(!("stage" in cells));
  });

  it("removes row and table docs on delete", async () => {
    const table = await tables.createTableIn(PROJECT, {
      title: "Vendors",
      fields: [{ name: "name", type: "text" }],
    });
    const row = await tables.addRowIn(PROJECT, table.id, { cells: { name: "Initech" } });

    await tables.deleteRowIn(PROJECT, table.id, row.id);
    assert.ok(!(await hitPaths("initech")).includes(rowDocPath(table.id, row.id)));

    await tables.deleteTableIn(PROJECT, table.id);
    assert.ok(!(await hitPaths("vendors")).includes(tableDocPath(table.id)));
  });

  it("rebuilds every doc from the tables DB on reindex", async () => {
    // Wipe the docs behind the store's back, then repair via the reindex path.
    await index.reindexDbTables(PROJECT, []);
    assert.equal((await hitPaths("acme")).length, 0);

    const stats = await tables.reindexSearchIndex(PROJECT);
    assert.ok(stats.tables >= 2, "customers + deals tables should be rebuilt");
    assert.ok((await hitPaths("acme")).length > 0);
    assert.ok((await hitPaths("negotiation")).length > 0);
  });

  it("keeps db-table docs out of the bundle tree", async () => {
    const { entries } = await index.tree(PROJECT);
    const walk = (list: typeof entries): string[] =>
      list.flatMap((e) => [e.path, ...walk(e.children ?? [])]);
    assert.ok(walk(entries).every((p) => !p.startsWith("~")));
  });
});
