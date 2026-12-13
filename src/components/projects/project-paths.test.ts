import assert from "node:assert/strict";
import { test } from "node:test";

import { listProjectPages, pageFolder, projectAssetViewerUrl } from "./project-paths";
import type { TreeEntry } from "./types";

const file = (name: string, path: string, title?: string): TreeEntry => ({
  name,
  path,
  kind: "file",
  ...(title ? { title } : {}),
});

const dir = (name: string, path: string, children: TreeEntry[]): TreeEntry => ({
  name,
  path,
  kind: "dir",
  children,
});

test("lists pages depth-first and flattens the pages/ wrapper", () => {
  const entries: TreeEntry[] = [
    dir("pages", "pages", [
      file("overview.md", "pages/overview.md", "Project Overview"),
      dir("notes", "pages/notes", [file("kickoff.md", "pages/notes/kickoff.md", "Kickoff")]),
    ]),
    file("readme.md", "readme.md", "Readme"),
  ];
  assert.deepEqual(listProjectPages(entries), [
    { path: "pages/overview.md", title: "Project Overview", folder: null, type: null },
    { path: "pages/notes/kickoff.md", title: "Kickoff", folder: "notes", type: null },
    { path: "readme.md", title: "Readme", folder: null, type: null },
  ]);
});

test("carries authorship through, and leaves out what the runtime didn't send", () => {
  const entries: TreeEntry[] = [
    {
      ...file("plan.md", "pages/plan.md", "Plan"),
      type: "Page",
      created_at: "2026-08-01T09:00:00.000Z",
      created_by: "wei@example.com",
      created_by_kind: "user",
      updated_at: "2026-08-04T09:00:00.000Z",
    },
    // An older runtime image answers without any of it.
    file("legacy.md", "pages/legacy.md", "Legacy"),
  ];
  assert.deepEqual(listProjectPages(entries), [
    {
      path: "pages/plan.md",
      title: "Plan",
      folder: null,
      type: "Page",
      created_at: "2026-08-01T09:00:00.000Z",
      created_by: "wei@example.com",
      created_by_kind: "user",
      updated_at: "2026-08-04T09:00:00.000Z",
    },
    { path: "pages/legacy.md", title: "Legacy", folder: null, type: null },
  ]);
});

test("carries a page's preview excerpt, and omits an empty one", () => {
  const entries: TreeEntry[] = [
    { ...file("plan.md", "pages/plan.md", "Plan"), excerpt: "Ship the preview by Friday." },
    // A page with no prose, and an older runtime image, both answer without it.
    { ...file("blank.md", "pages/blank.md", "Blank"), excerpt: "" },
    file("legacy.md", "pages/legacy.md", "Legacy"),
  ];
  assert.deepEqual(listProjectPages(entries), [
    {
      path: "pages/plan.md",
      title: "Plan",
      folder: null,
      type: null,
      excerpt: "Ship the preview by Friday.",
    },
    { path: "pages/blank.md", title: "Blank", folder: null, type: null },
    { path: "pages/legacy.md", title: "Legacy", folder: null, type: null },
  ]);
});

test("carries a fixed page format, and reads anything else as a flowing page", () => {
  const entries: TreeEntry[] = [
    { ...file("report.md", "pages/report.md", "Report"), format: "a4" },
    { ...file("wide.md", "pages/wide.md", "Wide"), format: "a4-landscape" },
    // Declared flowing, retired (Markdown slides), unknown to this release, or from an older runtime.
    { ...file("deck.md", "pages/deck.md", "Deck"), format: "slides" },
    { ...file("notes.md", "pages/notes.md", "Notes"), format: "continuous" },
    { ...file("letter.md", "pages/letter.md", "Letter"), format: "letter" },
    file("legacy.md", "pages/legacy.md", "Legacy"),
  ];
  assert.deepEqual(
    listProjectPages(entries).map((page) => [page.title, page.format]),
    [
      ["Report", "a4"],
      ["Wide", "a4-landscape"],
      ["Deck", undefined],
      ["Notes", undefined],
      ["Letter", undefined],
      ["Legacy", undefined],
    ],
  );
  assert.equal("format" in listProjectPages([file("legacy.md", "pages/legacy.md", "Legacy")])[0]!, false);
});

test("drops reserved bundle files and empty folders", () => {
  const entries: TreeEntry[] = [
    dir("pages", "pages", [
      file("index.md", "pages/index.md"),
      file("log.md", "pages/log.md"),
      file("plan.md", "pages/plan.md", "Plan"),
    ]),
    dir("customers", "customers", [file("_schema.md", "customers/_schema.md")]),
  ];
  assert.deepEqual(listProjectPages(entries), [
    { path: "pages/plan.md", title: "Plan", folder: null, type: null },
  ]);
});

test("machine slugs report no title, on the filename and the frontmatter title", () => {
  const entries: TreeEntry[] = [
    file("untitled-m3k2.md", "pages/untitled-m3k2.md"),
    file("untitled-m3k9.md", "pages/untitled-m3k9.md", "untitled-m3k9"),
    file("row-m3k9.md", "customers/row-m3k9.md", "row-m3k9"),
  ];
  assert.deepEqual(
    listProjectPages(entries).map((page) => page.title),
    [null, null, null],
  );
});

test("folder label keeps nesting below the pages/ wrapper", () => {
  assert.equal(pageFolder("pages/overview.md"), null);
  assert.equal(pageFolder("pages/notes/2026/q3.md"), "notes/2026");
  assert.equal(pageFolder("customers/acme.md"), "customers");
  assert.equal(pageFolder("readme.md"), null);
});

test("dashboard viewer URL encodes the path and carries table subscriptions", () => {
  assert.equal(
    projectAssetViewerUrl("acme", "p1", "assets/report.html"),
    "/acme/projects/p1/dashboards/assets/report.html",
  );
  assert.equal(
    projectAssetViewerUrl("acme", "p1", "assets/report.html", ["sales", "はじめの一歩"]),
    `/acme/projects/p1/dashboards/assets/report.html?table=sales&table=${encodeURIComponent("はじめの一歩")}`,
  );
  // No workspace slug (legacy URLs) still resolves.
  assert.equal(
    projectAssetViewerUrl(null, "p1", "assets/report.html"),
    "/projects/p1/dashboards/assets/report.html",
  );
});
