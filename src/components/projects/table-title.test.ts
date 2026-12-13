import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

// Source tripwires: the table title is a heading, and the only way into the
// rename input is the header menu — not a live input that lights the whole
// row up on hover (the shape it had before 2026-09-14).
const title = readFileSync(new URL("./table-title.tsx", import.meta.url), "utf8");
const view = readFileSync(new URL("./project-db-table-view.tsx", import.meta.url), "utf8");

test("the table title renders as a heading until a rename is in progress", () => {
  assert.match(title, /if \(!editing\) \{\s*return <h2/);
  assert.doesNotMatch(title, /canWrite/, "writers get a heading too; the menu gates the rename");
});

test("Rename table lives in the header menu and waits for the menu to finish closing", () => {
  assert.match(view, /t\("Rename table"\)/);
  assert.match(view, /onOpenChangeComplete=\{\(open\) =>/);
  assert.match(view, /editing=\{renaming\}/);
});
