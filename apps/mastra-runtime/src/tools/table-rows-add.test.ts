/**
 * `table_rows_add`: many rows in one call, inline or from a .json file the
 * agent wrote, in the order given, all or nothing.
 */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";

import { getProjectIndexStore } from "../projects/store.js";
import { getProjectTablesStore, MAX_ROWS_PER_ADD } from "../projects/tables.js";
import { tableRowsAddTool } from "./projects.js";

const PROJECT = "p-batch";
const ENV_KEYS = ["MASTRA_ROOT", "TENANT_ID", "FUNFO_GATEWAY_SECRET"] as const;

type Result = { project_id: string; table_id: string; added: number; first_row_id: string | null; last_row_id: string | null };

describe("table_rows_add", () => {
  let root: string;
  let tableId: string;
  const saved: Record<string, string | undefined> = {};

  const run = (input: Record<string, unknown>, slug = "pm") =>
    (tableRowsAddTool.execute as unknown as (i: unknown, c: unknown) => Promise<Result>)(input, {
      agent: { agentId: slug },
      requestContext: { get: () => undefined },
    });
  const rows = () => getProjectTablesStore(root).listRowsIn(PROJECT, tableId);

  before(async () => {
    for (const key of ENV_KEYS) saved[key] = process.env[key];
    root = await mkdtemp(join(tmpdir(), "agent-os-table-rows-add-"));
    await mkdir(join(root, "data"), { recursive: true });
    await mkdir(join(root, "agents", "pm"), { recursive: true });
    process.env.MASTRA_ROOT = root;
    process.env.TENANT_ID = "t_test";
    process.env.FUNFO_GATEWAY_SECRET = "secret";
    const index = getProjectIndexStore(root);
    await index.syncAgentMembership("pm", [{ projectId: PROJECT, role: "contributor" }]);
    await index.syncAgentMembership("reader", [{ projectId: PROJECT, role: "viewer" }]);
  });

  beforeEach(async () => {
    const table = await getProjectTablesStore(root).createTableIn(PROJECT, {
      title: `Budget ${Math.random()}`,
      fields: [
        { name: "area", type: "text" },
        { name: "month", type: "number" },
        { name: "amount", type: "number" },
      ],
    });
    tableId = table.id;
  });

  after(async () => {
    for (const key of ENV_KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
    await rm(root, { recursive: true, force: true });
  });

  it("adds inline rows in one call, in the order given, with their types and the agent as author", async () => {
    const input = Array.from({ length: 78 }, (_, i) => ({ area: "防府", month: (i % 12) + 1, amount: i * 1000 }));
    const result = await run({ table_id: tableId, project_id: PROJECT, rows: input });
    assert.equal(result.added, 78);
    const stored = await rows();
    assert.equal(stored.length, 78);
    assert.deepEqual(stored.map((row) => row.cells), input);
    assert.equal(result.first_row_id, stored[0]!.id);
    assert.equal(result.last_row_id, stored.at(-1)!.id);
    assert.ok(stored.every((row) => row.createdBy === "pm" && row.createdByKind === "agent"));
  });

  it("reads the rows from a .json file in the agent's folder, as an array or under `rows`", async () => {
    await writeFile(join(root, "agents", "pm", "rows.json"), JSON.stringify([{ area: "西条市", amount: 1 }, { area: "上越市", amount: 2 }]));
    await writeFile(join(root, "agents", "pm", "wrapped.json"), JSON.stringify({ rows: [{ area: "京都市", amount: 3 }] }));
    assert.equal((await run({ table_id: tableId, project_id: PROJECT, path: "rows.json" })).added, 2);
    assert.equal((await run({ table_id: tableId, project_id: PROJECT, path: "wrapped.json" })).added, 1);
    assert.deepEqual((await rows()).map((row) => row.cells.area), ["西条市", "上越市", "京都市"]);
  });

  it("adds nothing when one row names a field the Table doesn't have, and says which", async () => {
    await assert.rejects(
      run({ table_id: tableId, project_id: PROJECT, rows: [{ area: "防府", amount: 1 }, { area: "防府", amonut: 2 }] }),
      /no field named "amonut".*"area", "month", "amount".*Nothing was added/,
    );
    assert.equal((await rows()).length, 0);
  });

  it("adds nothing when a row in the file is not an object", async () => {
    await writeFile(join(root, "agents", "pm", "bad.json"), JSON.stringify([{ area: "防府" }, "oops"]));
    await assert.rejects(run({ table_id: tableId, project_id: PROJECT, path: "bad.json" }), /row 2 is not an object/);
    assert.equal((await rows()).length, 0);
  });

  it("wants exactly one of `rows` and `path`", async () => {
    await assert.rejects(run({ table_id: tableId, project_id: PROJECT }), /either inline as `rows` or as a .json file `path`/);
    await assert.rejects(
      run({ table_id: tableId, project_id: PROJECT, rows: [{ area: "a" }], path: "rows.json" }),
      /either inline as `rows` or as a .json file `path`/,
    );
  });

  it("refuses a path outside the agent's folder, a file that is not .json, and a missing file", async () => {
    await assert.rejects(run({ table_id: tableId, project_id: PROJECT, path: "../../data/x.json" }), /escapes the workspace root/);
    await assert.rejects(run({ table_id: tableId, project_id: PROJECT, path: "rows.csv" }), /must be a .json file/);
    await assert.rejects(run({ table_id: tableId, project_id: PROJECT, path: "missing.json" }), /no file at missing.json/);
  });

  it("refuses an empty batch and one over the limit", async () => {
    const store = getProjectTablesStore(root);
    await assert.rejects(store.addRowsIn(PROJECT, tableId, { rows: [] }), /rows is empty/);
    const tooMany = Array.from({ length: MAX_ROWS_PER_ADD + 1 }, () => ({ area: "x" }));
    await assert.rejects(store.addRowsIn(PROJECT, tableId, { rows: tooMany }), /more than one call takes/);
    assert.equal((await rows()).length, 0);
  });

  it("needs the contributor role, like table_row_add", async () => {
    await assert.rejects(
      run({ table_id: tableId, project_id: PROJECT, rows: [{ area: "a" }] }, "reader"),
      /contributor role/,
    );
  });

  it("makes the rows findable in search", async () => {
    await run({ table_id: tableId, project_id: PROJECT, rows: [{ area: "Zebrafjord", amount: 1 }] });
    const { hits } = await getProjectIndexStore(root).search({ agentSlug: "pm", query: "Zebrafjord" });
    assert.ok(hits.length > 0 && JSON.stringify(hits).includes("Zebrafjord"));
  });
});
