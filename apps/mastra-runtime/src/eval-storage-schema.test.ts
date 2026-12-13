import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { createClient } from "@libsql/client";
import { migrateEvalExperimentSchema } from "./eval-storage-schema.js";

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "eval-schema-"));
  const path = join(root, "mastra.db");
  const db = createClient({ url: `file:${path}` });
  t.after(async () => {
    db.close();
    await rm(root, { recursive: true, force: true });
  });
  return { db, path };
}

test("legacy targets become nullable without changing history, results, indexes or triggers", async (t) => {
  const { db, path } = await fixture(t);
  await db.executeMultiple(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE mastra_experiments (
      id TEXT PRIMARY KEY, targetType TEXT NOT NULL, targetId TEXT NOT NULL,
      metadata TEXT, status TEXT NOT NULL
    );
    CREATE INDEX experiment_target ON mastra_experiments(targetType, targetId);
    CREATE TABLE mastra_experiment_results (
      id TEXT PRIMARY KEY, experimentId TEXT REFERENCES mastra_experiments(id), output TEXT
    );
    CREATE TABLE experiment_updates (id TEXT);
    CREATE TRIGGER track_experiment_update AFTER UPDATE ON mastra_experiments
      BEGIN INSERT INTO experiment_updates VALUES (new.id); END;
    INSERT INTO mastra_experiments VALUES ('old', 'agent', 'support', '{"report":"saved"}', 'completed');
    INSERT INTO mastra_experiment_results VALUES ('result', 'old', '{"answer":"kept"}');
  `);
  const history = (await db.execute("SELECT * FROM mastra_experiments")).rows;
  const results = (await db.execute("SELECT * FROM mastra_experiment_results")).rows;
  const indexes = (await db.execute("PRAGMA index_list(mastra_experiments)")).rows;
  const triggers = (await db.execute("SELECT sql FROM sqlite_schema WHERE type = 'trigger'")).rows;
  await assert.rejects(
    db.execute("INSERT INTO mastra_experiments VALUES ('new', NULL, NULL, '{}', 'running')"),
    /NOT NULL constraint failed: mastra_experiments.targetType/,
  );

  assert.equal(await migrateEvalExperimentSchema(path), 2);
  assert.deepEqual((await db.execute("SELECT * FROM mastra_experiments")).rows, history);
  assert.deepEqual((await db.execute("SELECT * FROM mastra_experiment_results")).rows, results);
  assert.deepEqual((await db.execute("PRAGMA index_list(mastra_experiments)")).rows, indexes);
  assert.deepEqual((await db.execute("SELECT sql FROM sqlite_schema WHERE type = 'trigger'")).rows, triggers);
  assert.deepEqual((await db.execute("PRAGMA foreign_key_check")).rows, []);
  await db.execute("INSERT INTO mastra_experiments VALUES ('new', NULL, NULL, '{}', 'running')");
  // Targeted legacy experiments are still supported, and other constraints stay enforced.
  await db.execute("INSERT INTO mastra_experiments VALUES ('targeted', 'agent', 'support', '{}', 'running')");
  await assert.rejects(db.execute("INSERT INTO mastra_experiments (id) VALUES ('invalid')"), /NOT NULL/);
  await db.execute("UPDATE mastra_experiments SET status = 'completed' WHERE id = 'new'");
  assert.equal((await db.execute("SELECT id FROM experiment_updates")).rows[0]?.id, "new");
  assert.equal(await migrateEvalExperimentSchema(path), 0);
});

test("new and current databases need no changes", async (t) => {
  const { db, path } = await fixture(t);
  assert.equal(await migrateEvalExperimentSchema(path), 0);
  assert.equal((await db.execute("SELECT name FROM sqlite_schema WHERE type = 'table'")).rows.length, 0);
  await db.execute("CREATE TABLE mastra_experiments (targetType TEXT, targetId TEXT)");
  const before = (await db.execute("PRAGMA schema_version")).rows;
  assert.equal(await migrateEvalExperimentSchema(path), 0);
  assert.deepEqual((await db.execute("PRAGMA schema_version")).rows, before);
});

test("an already nullable targetType does not skip a legacy targetId", async (t) => {
  const { db, path } = await fixture(t);
  await db.execute("CREATE TABLE mastra_experiments (targetType TEXT, targetId TEXT NOT NULL)");
  assert.equal(await migrateEvalExperimentSchema(path), 1);
  await db.execute("INSERT INTO mastra_experiments VALUES (NULL, NULL)");
});

test("a failed migration rolls back earlier constraint changes", async (t) => {
  const { db, path } = await fixture(t);
  await db.execute("CREATE TABLE mastra_experiments (targetType TEXT NOT NULL, targetId INTEGER NOT NULL)");
  const before = (await db.execute("PRAGMA table_info(mastra_experiments)")).rows;
  await assert.rejects(migrateEvalExperimentSchema(path), /Unexpected experiment column definition: targetId/);
  assert.deepEqual((await db.execute("PRAGMA table_info(mastra_experiments)")).rows, before);
});
