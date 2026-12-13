import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

import { getProjectIndexStore } from "./store.js";
import { ProjectTablesStore } from "./tables.js";

const PROJECT = "query-test";

describe("Project Table SQL is read-only", () => {
  let root: string;
  let store: ProjectTablesStore;
  let tableId: string;
  let rowId: string;

  before(async () => {
    root = await mkdtemp(join(tmpdir(), "agent-os-tables-query-"));
    store = new ProjectTablesStore(root);
    const table = await store.createTableIn(PROJECT, { title: "Tasks" });
    tableId = table.id;
    const row = await store.addRowIn(PROJECT, tableId, { cells: { name: "Keep me", status: "open" } });
    rowId = row.id;
    await getProjectIndexStore(root).syncAgentMembership("viewer", [{ projectId: PROJECT, role: "viewer" }]);
  });

  after(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("preserves SELECT, JSON filters, joins, and CTE reads", async () => {
    const result = await store.queryIn(PROJECT, `
      WITH open_tasks AS (
        SELECT table_id, json_extract(cells, '$.name') AS name FROM rows
        WHERE json_extract(cells, '$.status') = 'open'
      )
      SELECT t.title, r.name FROM tables t JOIN open_tasks r ON r.table_id = t.id;
    `);
    assert.deepEqual(result.columns, ["title", "name"]);
    assert.deepEqual(result.rows, [["Tasks", "Keep me"]]);
    assert.deepEqual((await store.queryIn(PROJECT, "SELECT 'UPDATE DELETE INSERT' AS label")).rows, [["UPDATE DELETE INSERT"]]);
  });

  it("rejects CTE writes, including recursive and commented variants, without changing data", async () => {
    const beforeTables = await store.queryIn(PROJECT, "SELECT * FROM tables ORDER BY id");
    const beforeRows = await store.queryIn(PROJECT, "SELECT * FROM rows ORDER BY id");
    const attacks = [
      "WITH probe AS (SELECT 1) UPDATE tables SET title = 'Changed' RETURNING title",
      "with /* hidden write */ probe AS (SELECT 1) DELETE FROM rows RETURNING id",
      "WITH RECURSIVE probe(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM probe WHERE n < 2) UPDATE rows SET cells = '{}' WHERE (SELECT count(*) FROM probe) > 0 RETURNING id",
      "WITH payload(id) AS (SELECT 'injected') INSERT INTO rows (id, table_id, cells, created_at, updated_at) SELECT id, 'tasks', '{}', 'now', 'now' FROM payload RETURNING id",
      "WITH payload(id) AS (SELECT 'tasks') REPLACE INTO tables (id, title, fields, created_at, updated_at) SELECT id, 'Replaced', '[]', 'now', 'now' FROM payload RETURNING id",
    ];
    for (const sql of attacks) {
      await assert.rejects(store.queryIn(PROJECT, sql), /only SELECT queries are allowed/, sql);
      assert.deepEqual(await store.queryIn(PROJECT, "SELECT * FROM tables ORDER BY id"), beforeTables);
      assert.deepEqual(await store.queryIn(PROJECT, "SELECT * FROM rows ORDER BY id"), beforeRows);
    }
  });

  it("continues rejecting direct writes, DDL, pragmas, and stacked statements", async () => {
    for (const sql of [
      "UPDATE rows SET cells = '{}'",
      "DELETE FROM rows",
      "DROP TABLE rows",
      "CREATE TABLE injected (id TEXT)",
      "PRAGMA query_only = OFF",
      "SELECT 1; UPDATE rows SET cells = '{}'",
      "WITH probe AS (SELECT 1) SELECT * FROM probe; DELETE FROM rows",
    ]) {
      await assert.rejects(store.queryIn(PROJECT, sql), /only SELECT|multiple statements/, sql);
    }
  });

  it("enforces the same boundary for viewer agents and keeps project membership checks", async () => {
    const viewer = { agentSlug: "viewer", projectId: PROJECT };
    const result = await store.query({ ...viewer, sql: "SELECT COUNT(*) AS n FROM rows" });
    assert.deepEqual(result.rows, [[1]]);
    await assert.rejects(
      store.query({ ...viewer, sql: "WITH probe AS (SELECT 1) UPDATE rows SET cells = '{}'" }),
      /only SELECT queries are allowed/,
    );
    await assert.rejects(store.query({ ...viewer, projectId: "other-project", sql: "SELECT 1" }), /not a member/);
    await assert.rejects(store.query({ agentSlug: "outsider", projectId: PROJECT, sql: "SELECT 1" }), /not a member/);
  });

  it("keeps recursive queries and the existing result limits", async () => {
    const sql = "WITH RECURSIVE numbers(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM numbers WHERE n < 250) SELECT n FROM numbers ORDER BY n";
    assert.equal((await store.queryIn(PROJECT, sql)).rows.length, 200);
    assert.deepEqual((await store.queryIn(PROJECT, sql, 2)).rows, [[1], [2]]);
    assert.equal((await store.queryIn(PROJECT, sql, 500)).rows.length, 200);
  });

  it("leaves normal row writes usable during queries and after rejected SQL", async () => {
    await Promise.all([
      store.queryIn(PROJECT, "SELECT COUNT(*) FROM rows"),
      store.updateRowIn(PROJECT, tableId, rowId, { cells: { status: "done" } }),
      assert.rejects(store.queryIn(PROJECT, "WITH probe AS (SELECT 1) DELETE FROM rows"), /only SELECT/),
    ]);
    assert.deepEqual((await store.queryIn(PROJECT, "SELECT json_extract(cells, '$.status') FROM rows")).rows, [["done"]]);
    const added = await store.addRowIn(PROJECT, tableId, { cells: { name: "New row" } });
    await store.deleteRowIn(PROJECT, tableId, added.id);
    assert.deepEqual((await store.queryIn(PROJECT, "SELECT COUNT(*) FROM rows")).rows, [[1]]);
  });
});
