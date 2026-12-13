import assert from "node:assert/strict";
import { test } from "node:test";

import { projectUpdatePatch } from "./project-update-patch";

test("changes only the fields sent, trimmed", () => {
  assert.deepEqual(projectUpdatePatch({ projectId: "p1", name: "  Q4 Marketing " }), {
    ok: true,
    patch: { name: "Q4 Marketing" },
  });
  assert.deepEqual(projectUpdatePatch({ description: "planning", icon: "📣", name: null }), {
    ok: true,
    patch: { description: "planning", icon: "📣" },
  });
});

test("keeps the Settings page's length limits", () => {
  const result = projectUpdatePatch({ name: "x".repeat(200), description: "y".repeat(2_000), icon: "z".repeat(40) });
  assert.ok(result.ok);
  assert.equal(result.patch.name?.length, 80);
  assert.equal(result.patch.description?.length, 1_000);
  assert.equal(result.patch.icon?.length, 16);
});

test("refuses a blank field instead of clearing it", () => {
  assert.deepEqual(projectUpdatePatch({ name: "   " }), { ok: false, error: "name cannot be empty" });
  assert.deepEqual(projectUpdatePatch({ name: "Ok", description: 42 }), {
    ok: false,
    error: "description cannot be empty",
  });
});

test("refuses a call with nothing to change", () => {
  for (const body of [null, {}, { projectId: "p1" }, { name: null, description: undefined }]) {
    assert.deepEqual(projectUpdatePatch(body), {
      ok: false,
      error: "pass at least one of name, description, or icon",
    });
  }
});

test("never carries other columns through", () => {
  const result = projectUpdatePatch({ name: "Ok", archived_at: "2026-11-17", tenant_id: "t2", color: "red" });
  assert.deepEqual(result, { ok: true, patch: { name: "Ok" } });
});
