/**
 * Exercise the runtime HTTP surface for Projects (docs/architecture/projects.md
 * §10.6) via Hono's in-process `app.request()` — no listener, no key needed.
 *
 *   cd apps/mastra-runtime
 *   pnpm exec tsx scripts/test-project-routes.ts
 */

import { cp, mkdir, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { Hono } from "hono";

import { registerProjectRoutes } from "../src/routes/projects.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const SEED = join(HERE, "..", "test-fixtures", "projects-seed");
const ROOT = join(HERE, "..", ".tmp-project-routes");
const PID = "seed";

let failures = 0;
function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "  ok  " : " FAIL "} ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures++;
}

async function json(app: Hono, path: string, init?: RequestInit): Promise<{ status: number; body: any }> {
  const res = await app.request(path, init);
  const body = await res.json().catch(() => null);
  return { status: res.status, body };
}

async function main(): Promise<void> {
  await rm(ROOT, { recursive: true, force: true });
  await mkdir(join(ROOT, "data"), { recursive: true });
  await cp(SEED, join(ROOT, "projects", PID), { recursive: true });

  const app = new Hono();
  registerProjectRoutes(app as never, { root: ROOT });

  // reindex
  const reindex = await json(app, `/v1/projects/${PID}/reindex`, { method: "POST" });
  check("POST reindex builds the index", reindex.status === 200 && reindex.body.files === 19, `files=${reindex.body?.files}`);

  // search
  const search = await json(app, `/v1/projects/${PID}/search?q=${encodeURIComponent("顧客")}&limit=5`);
  check(
    "GET search returns member results",
    search.status === 200 && search.body.results.some((r: any) => r.path === "customers/_schema.md"),
    (search.body?.results ?? []).map((r: any) => r.path).join(", "),
  );

  const missingQ = await json(app, `/v1/projects/${PID}/search`);
  check("GET search without q → 400", missingQ.status === 400);

  // tree
  const tree = await json(app, `/v1/projects/${PID}/tree`);
  const topNames = (tree.body?.entries ?? []).map((e: any) => e.name).sort();
  check(
    "GET tree nests by directory",
    tree.status === 200 && topNames.includes("pages") && topNames.includes("customers"),
    topNames.join(", "),
  );

  // read a page/row
  const page = await json(app, `/v1/projects/${PID}/pages/customers/sakura-foods.md`);
  check(
    "GET pages/*path returns body + links",
    page.status === 200 && page.body.body.includes("さくら食品") &&
      page.body.outgoing.some((e: any) => e.path === "invoices/inv-2026-0113.md"),
  );
  check(
    "GET pages/*path returns the LWW content hash",
    typeof page.body.hash === "string" && page.body.hash.length === 64,
  );
  const missing = await json(app, `/v1/projects/${PID}/pages/nope/missing.md`);
  check("GET pages/*path 404 for missing", missing.status === 404);

  // collection schema + rows
  const schema = await json(app, `/v1/projects/${PID}/collections/customers/schema`);
  check(
    "GET collections/:c/schema returns columns",
    schema.status === 200 && Array.isArray(schema.body.schema.columns) && schema.body.schema.row_type === "Customer",
  );
  const rows = await json(app, `/v1/projects/${PID}/collections/customers/rows`);
  check(
    "GET collections/:c/rows returns rows (excludes _schema)",
    rows.status === 200 && rows.body.rows.length === 5 &&
      !rows.body.rows.some((r: any) => r.path.endsWith("_schema.md")),
    `${rows.body?.rows?.length} rows`,
  );
  check(
    "rows expose frontmatter as cells",
    rows.body.rows.some((r: any) => r.cells?.customer_id === "CUST-0042"),
  );

  // neighbors
  const neigh = await json(app, `/v1/projects/${PID}/neighbors/customers/sakura-foods.md?depth=1`);
  check(
    "GET neighbors traverses edges",
    neigh.status === 200 && neigh.body.neighbors.some((n: any) => n.path === "invoices/inv-2026-0113.md"),
  );

  // read-only query
  const q = await json(app, `/v1/projects/${PID}/query`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ sql: "SELECT count(*) AS n FROM nodes WHERE type = 'Invoice'" }),
  });
  check("POST query runs read-only SQL", q.status === 200 && Number(q.body.rows?.[0]?.[0]) === 4, JSON.stringify(q.body?.rows));

  const badQ = await json(app, `/v1/projects/${PID}/query`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ sql: "DELETE FROM nodes" }),
  });
  check("POST query rejects non-SELECT → 400", badQ.status === 400);

  // PUT a Page (create) then a stale update → 409
  const put = await json(app, `/v1/projects/${PID}/pages/pages/faq.md`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ frontmatter: { type: "Page", title: "FAQ" }, body: "# FAQ\n\nよくある質問。", actor: "alice", expected_hash: null }),
  });
  check("PUT pages/*path creates a Page", put.status === 200 && put.body.created === true, JSON.stringify(put.body));
  const putStale = await json(app, `/v1/projects/${PID}/pages/pages/faq.md`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ frontmatter: { type: "Page", title: "FAQ" }, body: "stale", expected_hash: "deadbeef" }),
  });
  check("PUT with stale hash → 409", putStale.status === 409 && typeof putStale.body.current_hash === "string");

  // POST a row
  const postRow = await json(app, `/v1/projects/${PID}/collections/customers/rows`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ cells: { customer_id: "CUST-0100", tier: "trial", owner: "tajima" }, actor: "alice" }),
  });
  check("POST rows creates a row from its id cell", postRow.status === 200 && postRow.body.path === "customers/cust-0100.md", JSON.stringify(postRow.body));

  // the written content is searchable through the same app
  const afterWrite = await json(app, `/v1/projects/${PID}/search?q=CUST-0100`);
  check("row written via POST is searchable", afterWrite.body.results.some((r: any) => r.path === "customers/cust-0100.md"));

  await rm(ROOT, { recursive: true, force: true });
  console.log(`\n${failures === 0 ? "ALL PASS" : `${failures} FAILED`}`);
  if (failures > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
