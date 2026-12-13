/**
 * Exercise the Projects write path end-to-end against the seed bundle
 * (docs/architecture/projects.md §7.2 write-path contract, §9). No key needed.
 *
 *   cd apps/mastra-runtime
 *   pnpm exec tsx scripts/test-project-writes.ts
 */

import { cp, mkdir, readFile, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { createClient } from "@libsql/client";

import { setAgentMembership } from "../src/projects/membership.js";
import { getProjectIndexStore, ProjectWriteConflictError } from "../src/projects/store.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const SEED = join(HERE, "..", "test-fixtures", "projects-seed");
const ROOT = join(HERE, "..", ".tmp-project-writes");
const PID = "seed";
const WRITER = "editor-agent";
const READER = "viewer-agent";

let failures = 0;
function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "  ok  " : " FAIL "} ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures++;
}

async function main(): Promise<void> {
  await rm(ROOT, { recursive: true, force: true });
  await mkdir(join(ROOT, "data"), { recursive: true });
  await cp(SEED, join(ROOT, "projects", PID), { recursive: true });

  const store = getProjectIndexStore(ROOT);
  const db = createClient({ url: `file:${ROOT}/data/mastra.db` });
  await setAgentMembership(db, WRITER, [{ projectId: PID, role: "contributor" }]);
  await setAgentMembership(db, READER, [{ projectId: PID, role: "viewer" }]);
  await store.reindex(PID);

  // create a new Page
  const created = await store.upsertPage({
    agentSlug: WRITER,
    path: "pages/holiday-hours.md",
    frontmatter: { type: "Page", title: "年末年始の営業時間", tags: ["サポート"] },
    body: "# 年末年始の営業時間\n\n12月29日から1月3日まで休業します。",
  });
  check("create returns created=true + hash", created.created && created.hash.length === 64);

  const onDisk = await readFile(join(ROOT, "projects", PID, "pages/holiday-hours.md"), "utf8").catch(() => "");
  check("new Page written to the volume", onDisk.includes("年末年始") && onDisk.startsWith("---"));

  // it is immediately searchable (index updated in the same write)
  const found = await store.search({ agentSlug: WRITER, query: "年末年始", limit: 5 });
  check("new Page is searchable right away", found.hits.some((h) => h.path === "pages/holiday-hours.md"));

  // update with the correct base hash succeeds
  const updated = await store.upsertPage({
    agentSlug: WRITER,
    path: "pages/holiday-hours.md",
    frontmatter: { type: "Page", title: "年末年始の営業時間", tags: ["サポート"] },
    body: "# 年末年始の営業時間\n\n12月29日から1月4日まで休業します。",
    expectedHash: created.hash,
  });
  check("update with correct base hash succeeds (created=false)", !updated.created);

  // stale update (old hash) is rejected with a conflict
  let conflict = false;
  try {
    await store.upsertPage({
      agentSlug: WRITER,
      path: "pages/holiday-hours.md",
      frontmatter: { type: "Page", title: "x" },
      body: "stale",
      expectedHash: created.hash, // now out of date
    });
  } catch (err) {
    conflict = err instanceof ProjectWriteConflictError;
  }
  check("stale update raises ProjectWriteConflictError (LWW)", conflict);

  // creating over an existing file (expect-new) conflicts
  let createConflict = false;
  try {
    await store.upsertPage({
      agentSlug: WRITER,
      path: "pages/holiday-hours.md",
      frontmatter: { type: "Page", title: "dup" },
      body: "dup",
      expectedHash: null,
    });
  } catch (err) {
    createConflict = err instanceof ProjectWriteConflictError;
  }
  check("expect-new over existing file conflicts", createConflict);

  // reserved files cannot be edited
  let reservedBlocked = false;
  try {
    await store.upsertPage({ agentSlug: WRITER, path: "log.md", frontmatter: { type: "Log" }, body: "x" });
  } catch {
    reservedBlocked = true;
  }
  check("reserved log.md cannot be edited", reservedBlocked);

  // add a Table row, validated against the collection schema
  const row = await store.addRow({
    agentSlug: WRITER,
    collection: "customers",
    cells: { customer_id: "CUST-0099", tier: "standard", owner: "hanada", mrr: 12000 },
    body: "# 新規顧客\n\nトライアルから本契約に移行。",
  });
  check("addRow creates customers/cust-0099.md from the id cell", row.path === "customers/cust-0099.md", row.path);

  const rowSearch = await store.search({ agentSlug: WRITER, query: "CUST-0099", limit: 5 });
  check("new row is searchable by its id", rowSearch.hits.some((h) => h.path === "customers/cust-0099.md"));

  const rows = await store.collectionRows(PID, "customers");
  check("collection now has 6 rows", rows.length === 6, `${rows.length} rows`);

  // events recorded + log.md rendered from them
  const events = await db.execute({ sql: "SELECT verb, path FROM knowledge_events WHERE project_id = ? ORDER BY seq", args: [PID] });
  check("events recorded (create + update + create row)", events.rows.length === 3, `${events.rows.length} events`);
  const log = await readFile(join(ROOT, "projects", PID, "log.md"), "utf8").catch(() => "");
  check("log.md re-rendered from events", log.includes("# Change history") && log.includes("pages/holiday-hours.md"));

  // role enforcement: a viewer cannot write
  let viewerBlocked = false;
  try {
    await store.upsertPage({ agentSlug: READER, path: "pages/x.md", frontmatter: { type: "Page" }, body: "x" });
  } catch {
    viewerBlocked = true;
  }
  check("viewer role cannot write (contributor+ required)", viewerBlocked);

  // non-member cannot write at all
  let strangerBlocked = false;
  try {
    await store.upsertPage({ agentSlug: "nobody", path: "pages/x.md", frontmatter: { type: "Page" }, body: "x" });
  } catch {
    strangerBlocked = true;
  }
  check("non-member cannot write", strangerBlocked);

  db.close();
  await rm(ROOT, { recursive: true, force: true });
  console.log(`\n${failures === 0 ? "ALL PASS" : `${failures} FAILED`}`);
  if (failures > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
