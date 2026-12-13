/**
 * Measure the Projects search index against the golden set
 * (docs/architecture/projects.md §6.2; procedure in
 * apps/mastra-runtime/test-fixtures/README.md).
 *
 *   cd apps/mastra-runtime
 *   pnpm exec tsx scripts/eval-projects-search.ts
 *
 * Indexes the seed bundle into an in-memory LibSQL store, runs every golden
 * query at k=10 through the one lane that exists — field-weighted BM25 — and
 * prints a recall@10 matrix plus a false-positive report over the negative
 * controls. No keys, no network: the semantic lane was removed 2026-07-21.
 *
 * The golden set predates that removal, so each entry still carries the
 * `lane_expectation` it was written under. Entries marked `semantic` were
 * authored to be reachable *only* by embeddings, so they are measured and
 * printed but held out of the headline number — a miss there is the documented
 * shape of the corpus, not a regression. `lexical` + `either` are the lane's
 * actual remit and the number to watch.
 */

import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { createClient } from "@libsql/client";

import { indexBundle } from "../src/projects/indexer.js";
import { searchProject, type SearchHit } from "../src/projects/search.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(HERE, "..", "test-fixtures");
const BUNDLE_DIR = join(FIXTURES, "projects-seed");
const GOLDEN_PATH = join(FIXTURES, "golden-set.json");

const K = 10;
const PROJECT_ID = "seed";

type LaneExpectation = "lexical" | "semantic" | "either";

type GoldenEntry = {
  id: string;
  query: string;
  locale: "ja" | "en";
  quadrant: "identifier" | "conceptual";
  expect: string[];
  lane_expectation: LaneExpectation;
  notes: string;
};

/** Reported groups: the lane's remit first, then the held-out semantic rows. */
const GROUPS: { key: string; label: string; expectations: LaneExpectation[] }[] = [
  { key: "in-remit", label: "lexical+either", expectations: ["lexical", "either"] },
  { key: "lexical", label: "  lexical", expectations: ["lexical"] },
  { key: "either", label: "  either", expectations: ["either"] },
  { key: "semantic", label: "semantic*", expectations: ["semantic"] },
];

/** recall@K for one positive entry: fraction of expected paths in the top K. */
function recallAt(expect: string[], hits: SearchHit[], k: number): number {
  if (expect.length === 0) return 1;
  const top = new Set(hits.slice(0, k).map((h) => h.path));
  const found = expect.filter((p) => top.has(p)).length;
  return found / expect.length;
}

function quadrantKey(entry: GoldenEntry): string {
  return `${entry.locale.toUpperCase()}-${entry.quadrant}`;
}

const QUADRANTS = ["JA-identifier", "EN-identifier", "JA-conceptual", "EN-conceptual"] as const;

function mean(values: number[]): number {
  if (values.length === 0) return Number.NaN;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

function pct(value: number): string {
  return Number.isNaN(value) ? "  –  " : `${(value * 100).toFixed(0).padStart(3)}%`;
}

async function main(): Promise<void> {
  const db = createClient({ url: ":memory:" });
  const stats = await indexBundle(db, {
    projectId: PROJECT_ID,
    bundleDir: BUNDLE_DIR,
    now: "2026-07-02T00:00:00.000Z",
  });
  console.log(`Indexed ${stats.files} files, ${stats.edges} edges (lexical lane only).`);

  const golden = JSON.parse(await readFile(GOLDEN_PATH, "utf8")) as GoldenEntry[];
  const positives = golden.filter((e) => e.expect.length > 0);
  const negatives = golden.filter((e) => e.expect.length === 0);

  const hitsById = new Map<string, SearchHit[]>();
  for (const entry of golden) {
    const { hits } = await searchProject(db, {
      projectIds: [PROJECT_ID],
      query: entry.query,
      limit: K,
    });
    hitsById.set(entry.id, hits);
  }

  const recallOf = (entry: GoldenEntry): number =>
    recallAt(entry.expect, hitsById.get(entry.id) ?? [], K);

  // ── Group × quadrant recall@10 matrix ────────────────────────────────────
  console.log(`\nrecall@${K}  (positives: ${positives.length})\n`);
  const header = [
    "group".padEnd(14),
    ...QUADRANTS.map((q) => q.padStart(14)),
    "overall".padStart(9),
  ];
  console.log(header.join(" "));
  console.log("-".repeat(header.join(" ").length));

  for (const group of GROUPS) {
    const inGroup = positives.filter((e) => group.expectations.includes(e.lane_expectation));
    const cells = QUADRANTS.map((q) =>
      pct(mean(inGroup.filter((e) => quadrantKey(e) === q).map(recallOf))).padStart(14),
    );
    const overall = pct(mean(inGroup.map(recallOf)));
    console.log([group.label.padEnd(14), ...cells, overall.padStart(9)].join(" "));
  }
  console.log("\n* semantic = written for the removed embedding lane; held out of the headline.");

  // ── Per-query misses ─────────────────────────────────────────────────────
  console.log(`\nPer-query misses (recall@${K} < 1):`);
  let anyMiss = false;
  for (const entry of positives) {
    const recall = recallOf(entry);
    if (recall === 1) continue;
    anyMiss = true;
    console.log(
      `  ${entry.id.padEnd(10)} [${entry.lane_expectation.padEnd(8)}] ${entry.query}` +
        `\n      recall=${pct(recall).trim()}  → expect ${JSON.stringify(entry.expect)}`,
    );
  }
  if (!anyMiss) console.log("  (none)");

  // ── Negative controls: false-positive report ─────────────────────────────
  console.log(`\nNegative controls (should surface nothing confident):`);
  for (const entry of negatives) {
    const hits = (hitsById.get(entry.id) ?? []).slice(0, 3);
    const shown = hits.map((h) => `${h.path}(${h.score.toFixed(3)})`).join(", ") || "—";
    console.log(`  ${entry.id.padEnd(10)} "${entry.query}"\n      ${shown}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
