/**
 * Whole-project deletion (`deleteProjectIn` on both stores): the runtime half
 * of the control plane's DELETE /api/projects/:id. The point under test is
 * completeness — bundle files, Tables DB files, index rows, FTS docs, events,
 * and membership-mirror rows must all go — and containment: a sibling
 * Project's content must survive untouched.
 */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

import {
  getProjectIndexStore,
  projectBundleDir,
  type ProjectIndexStore,
} from "./store.js";
import { getProjectTablesStore, type ProjectTablesStore } from "./tables.js";

const PROJECT = "proj-doomed";
const SIBLING = "proj-survivor";

describe("deleteProjectIn", () => {
  let root: string;
  let index: ProjectIndexStore;
  let tables: ProjectTablesStore;

  before(async () => {
    root = await mkdtemp(join(tmpdir(), "agent-os-project-delete-"));
    await mkdir(join(root, "data"), { recursive: true });
    index = getProjectIndexStore(root);
    tables = getProjectTablesStore(root);

    for (const projectId of [PROJECT, SIBLING]) {
      await index.upsertPageIn(projectId, {
        path: "notes/plan.md",
        frontmatter: { type: "note", title: `Plan ${projectId}` },
        body: `The plan for ${projectId}.`,
        actor: "test",
        actorKind: "user",
      });
      await writeFile(
        join(projectBundleDir(root, projectId), "report.html"),
        "<h1>report</h1>",
        "utf8",
      );
      const table = await tables.createTableIn(projectId, {
        title: "Ledger",
        fields: [{ name: "amount", type: "number" }],
      });
      await tables.addRowIn(projectId, table.id, { cells: { amount: 42 } });
    }
    await index.syncAgentMembership("agent-a", [
      { projectId: PROJECT, role: "contributor" },
      { projectId: SIBLING, role: "viewer" },
    ]);

    await tables.deleteProjectIn(PROJECT);
    await index.deleteProjectIn(PROJECT);
  });

  after(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("removes the bundle directory from the volume", async () => {
    await assert.rejects(stat(projectBundleDir(root, PROJECT)), { code: "ENOENT" });
  });

  it("removes the Tables DB file", async () => {
    await assert.rejects(stat(join(root, "data", "project-tables", `${PROJECT}.db`)), {
      code: "ENOENT",
    });
  });

  it("empties the tree and the search index, table docs included", async () => {
    const { entries } = await index.tree(PROJECT);
    assert.deepEqual(entries, []);
    const { hits } = await index.searchIn([PROJECT], { query: "plan" });
    assert.deepEqual(hits, []);
    const { hits: tableHits } = await index.searchIn([PROJECT], { query: "Ledger" });
    assert.deepEqual(tableHits, []);
  });

  it("drops the project's membership-mirror rows but keeps the agent's others", async () => {
    assert.deepEqual(await index.agentMemberProjectIds("agent-a"), [SIBLING]);
  });

  it("leaves the sibling project fully intact", async () => {
    const page = await index.readIn(SIBLING, "notes/plan.md");
    assert.equal(page?.title, `Plan ${SIBLING}`);
    const asset = await index.readAssetIn(SIBLING, "report.html");
    assert.equal(asset.ok, true);
    const defs = await tables.listTablesIn(SIBLING);
    assert.equal(defs.length, 1);
    assert.equal(defs[0]?.rowCount, 1);
  });

  it("is idempotent — a second delete finds nothing and succeeds", async () => {
    await tables.deleteProjectIn(PROJECT);
    await index.deleteProjectIn(PROJECT);
  });

  it("a table re-created after deletion starts from an empty DB", async () => {
    const table = await tables.createTableIn(PROJECT, { title: "Ledger" });
    const rows = await tables.listRowsIn(PROJECT, table.id);
    assert.deepEqual(rows, []);
    await tables.deleteProjectIn(PROJECT);
    await index.deleteProjectIn(PROJECT);
  });
});
