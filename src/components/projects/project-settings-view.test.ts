import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

// Source tripwire: the settings cards are keyed by project so their form
// state resets when the reader moves to another Project, and three siblings
// once shared the bare `key={project.id}` — React warned "two children with
// the same key" on every render of the Settings tab. Each card's key must
// carry its own prefix.
const src = readFileSync(new URL("./project-settings-view.tsx", import.meta.url), "utf8");

test("no two settings cards share a key", () => {
  assert.doesNotMatch(src, /key=\{project\.id\}/);
  const keys = [...src.matchAll(/key=\{`([a-z]+):\$\{project\.id\}`\}/g)].map((m) => m[1]);
  assert.deepEqual(keys, ["general", "archive", "danger"]);
  assert.equal(new Set(keys).size, keys.length);
});
