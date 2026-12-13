/**
 * Exercise the Project index store + membership scoping end-to-end against the
 * seed bundle (docs/architecture/projects.md §5, §9). No API key needed —
 * search runs on the lexical lane.
 *
 *   cd apps/mastra-runtime
 *   pnpm exec tsx scripts/test-project-tools.ts
 */

import { cp, mkdir, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { createClient } from "@libsql/client";

import { setAgentMembership } from "../src/projects/membership.js";
import { getProjectIndexStore } from "../src/projects/store.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const SEED = join(HERE, "..", "test-fixtures", "projects-seed");
const ROOT = join(HERE, "..", ".tmp-project-tools");
const PROJECT_ID = "seed";
const MEMBER = "tester";
const STRANGER = "outsider";

let failures = 0;
function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "  ok  " : " FAIL "} ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures++;
}

async function main(): Promise<void> {
  await rm(ROOT, { recursive: true, force: true });
  await mkdir(join(ROOT, "data"), { recursive: true });
  await cp(SEED, join(ROOT, "projects", PROJECT_ID), { recursive: true });

  const store = getProjectIndexStore(ROOT);

  // Seed the membership mirror the way the control-plane push will.
  const db = createClient({ url: `file:${ROOT}/data/mastra.db` });
  await setAgentMembership(db, MEMBER, [{ projectId: PROJECT_ID, role: "viewer" }]);

  const stats = await store.reindex(PROJECT_ID);
  check("reindex builds the index", stats.files === 19, `${stats.files} files, ${stats.edges} edges`);

  // search — a member sees results
  const search = await store.search({ agentSlug: MEMBER, query: "顧客", limit: 5 });
  const searchPaths = search.hits.map((h) => h.path);
  check(
    "search 顧客 → customers/_schema.md",
    searchPaths.includes("customers/_schema.md"),
    searchPaths.join(", "),
  );
  check("search hits carry projectId + title", search.hits.every((h) => h.projectId === PROJECT_ID && h.title.length > 0));

  const idSearch = await store.search({ agentSlug: MEMBER, query: "CUST-0042", limit: 5 });
  check(
    "search CUST-0042 → sakura-foods (identifier)",
    idSearch.hits.some((h) => h.path === "customers/sakura-foods.md"),
    idSearch.hits.map((h) => h.path).join(", "),
  );

  // read — body + edges
  const doc = await store.read({ agentSlug: MEMBER, path: "customers/sakura-foods.md" });
  check("read returns the body", !!doc && doc.body.includes("さくら食品"));
  check(
    "read surfaces outgoing link to the invoice",
    !!doc && doc.outgoing.some((e) => e.path === "invoices/inv-2026-0113.md"),
    doc?.outgoing.map((e) => `${e.rel}:${e.path}`).join(", "),
  );

  // read with omitted project_id (agent has exactly one project)
  const docNoPid = await store.read({ agentSlug: MEMBER, path: "pages/billing.md" });
  check("read resolves the single project when project_id omitted", !!docNoPid && docNoPid.title.length > 0);

  // neighbors
  const neigh = await store.neighbors({ agentSlug: MEMBER, path: "customers/sakura-foods.md", depth: 1 });
  check(
    "neighbors reaches the linked invoice",
    neigh.some((n) => n.path === "invoices/inv-2026-0113.md"),
    neigh.map((n) => `${n.direction}:${n.path}`).join(", "),
  );

  // query — JSON1 over frontmatter, scoped to member projects
  const q = await store.query({
    agentSlug: MEMBER,
    sql: "SELECT path, json_extract(frontmatter,'$.tier') AS tier FROM nodes WHERE type = 'Customer' ORDER BY path",
  });
  check("query returns Customer rows via json_extract", q.rows.length === 5, `${q.rows.length} rows, cols=${q.columns.join("/")}`);

  // query rejects non-SELECT
  let rejected = false;
  try {
    await store.query({ agentSlug: MEMBER, sql: "DELETE FROM nodes" });
  } catch {
    rejected = true;
  }
  check("query rejects non-SELECT", rejected);

  // fail closed — a non-member sees nothing and cannot read/query
  const strangerSearch = await store.search({ agentSlug: STRANGER, query: "顧客", limit: 5 });
  check("non-member search returns nothing", strangerSearch.hits.length === 0);
  const strangerRead = await store.read({ agentSlug: STRANGER, path: "customers/sakura-foods.md" });
  check("non-member read returns not-found", strangerRead === null);
  let strangerBlocked = false;
  try {
    await store.query({ agentSlug: STRANGER, sql: "SELECT * FROM nodes" });
  } catch {
    strangerBlocked = true;
  }
  check("non-member query is denied", strangerBlocked);

  db.close();
  await rm(ROOT, { recursive: true, force: true });

  console.log(`\n${failures === 0 ? "ALL PASS" : `${failures} FAILED`}`);
  if (failures > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
