import assert from "node:assert/strict";
import { test } from "node:test";

import { projectHomeContent } from "./project-home";
import type { TreeEntry } from "./types";

const file = (name: string, updated_at?: string): TreeEntry => ({
  name, path: `pages/${name}`, kind: "file", updated_at,
});

test("home counts actual pages/dashboards and links recent content to the right surfaces", () => {
  const home = projectHomeContent([
    { name: "pages", path: "pages", kind: "dir", children: [
      file("intro.md", "2026-10-24"), file("index.md"), file("log.md"), file("_schema.md"),
      file("notes.md", "2026-10-23"),
    ] },
  ], [{ id: "reply-queue", title: "Reply Queue", updated_at: "2026-10-22" }], [
    { path: "assets/daily-report.HTML", size: 10, updated_at: "2026-10-21" },
    { path: "assets/cover.png", size: 10, updated_at: "2026-10-24" },
    { path: "assets/actions.json", size: 10, updated_at: "2026-10-24" },
  ]);
  assert.equal(home.hasIntro, true);
  assert.equal(home.pages.length, 2);
  assert.equal(home.widgets.length, 1);
  assert.deepEqual(home.recent, [
    { tab: "pages", path: "pages/notes.md", title: "notes", updatedAt: "2026-10-23" },
    { tab: "tables", path: "~reply-queue", title: "Reply Queue", updatedAt: "2026-10-22" },
    { tab: "dashboards", path: "assets/daily-report.HTML", title: "Daily report", updatedAt: "2026-10-21" },
  ]);
});

test("recent content handles old undated records without inventing dates and caps its preview", () => {
  const home = projectHomeContent([
    file("old.md"), file("invalid.md", "bad-date"),
    { ...file("created.md"), created_at: "2026-10-24" },
    ...[15, 16, 17, 18, 19, 20, 21, 22, 23].map((day) => file(`${day}.md`, `2026-10-${day}`)),
  ], [], []);
  assert.equal(home.recent.length, 10);
  assert.equal(home.recent[0].path, "pages/created.md");
  assert.equal(home.recent.at(-1)?.path, "pages/15.md");
  assert.equal(home.hasIntro, false);
  const legacy = projectHomeContent([file("old.md")], [], []);
  assert.equal(legacy.recent[0].updatedAt, undefined);
});
