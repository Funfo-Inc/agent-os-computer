/**
 * Structured search filters (docs/architecture/projects.md §6.2): type / tags /
 * frontmatter-date window, composing with the keyword lane or standing alone
 * as a listing. Seeded through the real write path so what's asserted is the
 * full round trip — frontmatter object → YAML on disk → parse → index rows —
 * including that a YAML `date:` survives as a comparable string.
 */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

import { getProjectIndexStore, type ProjectIndexStore } from "./store.js";

const ACTOR = { actor: "tester", actorKind: "user" as const };
const P = "p-search-filters";

describe("project search filters", () => {
  let root: string;
  let index: ProjectIndexStore;

  before(async () => {
    root = await mkdtemp(join(tmpdir(), "agent-os-search-filters-"));
    await mkdir(join(root, "data"), { recursive: true });
    index = getProjectIndexStore(root);

    const seed = async (
      path: string,
      frontmatter: Record<string, unknown>,
      body: string,
    ): Promise<void> => {
      await index.upsertPageIn(P, { path, frontmatter, body, ...ACTOR });
    };

    // A dated series sharing one vocabulary — the shape BM25 can't rank …
    await seed(
      "pages/digest-2026-07-28.md",
      { type: "Page", title: "Digest 2026-07-28", tags: ["lark", "daily"], date: "2026-07-28" },
      "配信障害が発生し、当日中に復旧した。",
    );
    await seed(
      "pages/digest-2026-07-31.md",
      { type: "Page", title: "Digest 2026-07-31", tags: ["lark", "daily"], date: "2026-07-31" },
      "SQLタイムアウトとデータ上限が主な論点。",
    );
    // … an undated page of a different type …
    await seed(
      "pages/refund-policy.md",
      { type: "Policy", title: "返金ポリシー", tags: ["policy"] },
      "解約時の返金条件を定める。",
    );
    // … and a datetime-valued date, which must truncate to its day.
    await seed(
      "pages/incident-report.md",
      { type: "Report", title: "障害報告", tags: ["daily"], date: "2026-07-28T09:30:00" },
      "配信障害の詳細な原因分析。",
    );
  });

  after(async () => {
    await rm(root, { recursive: true, force: true });
  });

  const paths = (hits: { path: string }[]): string[] => hits.map((h) => h.path);

  it("filters a keyword search by type", async () => {
    const { hits } = await index.searchIn([P], {
      query: "配信障害",
      filters: { type: "Page" },
    });
    assert.deepEqual(paths(hits), ["pages/digest-2026-07-28.md"]);
    assert.ok(typeof hits[0]?.score === "number", "keyword hits keep a numeric score");
  });

  it("requires every listed tag", async () => {
    const both = await index.searchIn([P], { filters: { tags: ["lark", "daily"] } });
    assert.deepEqual(
      paths(both.hits).sort(),
      ["pages/digest-2026-07-28.md", "pages/digest-2026-07-31.md"],
    );
    const none = await index.searchIn([P], { filters: { tags: ["lark", "policy"] } });
    assert.deepEqual(none.hits, []);
  });

  it("bounds by the frontmatter date window, excluding undated pages", async () => {
    const { hits } = await index.searchIn([P], {
      filters: { dateFrom: "2026-07-29", dateTo: "2026-07-31" },
    });
    // refund-policy has no date → out; 07-28 pages → out of window.
    assert.deepEqual(paths(hits), ["pages/digest-2026-07-31.md"]);
  });

  it("truncates datetime `date` values to their day", async () => {
    const { hits } = await index.searchIn([P], {
      filters: { dateTo: "2026-07-28" },
    });
    assert.deepEqual(
      paths(hits).sort(),
      ["pages/digest-2026-07-28.md", "pages/incident-report.md"],
    );
  });

  it("lists filter-only results newest-first with null scores", async () => {
    const { hits } = await index.searchIn([P], {
      filters: { tags: ["daily"] },
    });
    assert.deepEqual(paths(hits), [
      "pages/digest-2026-07-31.md",
      "pages/digest-2026-07-28.md", // same day as the incident report; path breaks the tie
      "pages/incident-report.md",
    ]);
    assert.ok(hits.every((h) => h.score === null));
  });

  it("composes a query with a date window", async () => {
    const inWindow = await index.searchIn([P], {
      query: "配信障害",
      filters: { dateTo: "2026-07-28", type: "Page" },
    });
    assert.deepEqual(paths(inWindow.hits), ["pages/digest-2026-07-28.md"]);

    const outOfWindow = await index.searchIn([P], {
      query: "配信障害",
      filters: { dateFrom: "2026-07-29", type: "Page" },
    });
    assert.deepEqual(outOfWindow.hits, []);
  });

  it("returns nothing when neither query nor filters are given", async () => {
    const { hits } = await index.searchIn([P], { query: "  " });
    assert.deepEqual(hits, []);
  });
});
