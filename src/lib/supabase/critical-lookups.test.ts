import assert from "node:assert/strict";
import { test } from "node:test";

import { CRITICAL_LOOKUPS } from "./critical-lookups";

/** Every `table (` or `table!hint (` that opens a join in a select string. */
function joins(select: string): string[] {
  return [...select.matchAll(/([a-z_]+(?:![a-z_]+)*)\s*\(/g)].map((m) => m[1]);
}

test("every join in a critical lookup names its foreign key", () => {
  for (const lookup of CRITICAL_LOOKUPS) {
    const found = joins(lookup.select);
    assert.ok(found.length > 0, `${lookup.name}: expected at least one join`);
    for (const join of found) {
      // A join that names no key ("tenants (…)", "tenants!inner (…)") fails for
      // everyone the day a second route appears between the two tables.
      assert.match(
        join,
        /^[a-z_]+![a-z_]+_fkey(?:!inner)?$/,
        `${lookup.name}: "${join}" must name its foreign key, e.g. tenants!tenant_members_tenant_id_fkey`,
      );
    }
  }
});

test("critical lookups have distinct names", () => {
  const names = CRITICAL_LOOKUPS.map((lookup) => lookup.name);
  assert.equal(new Set(names).size, names.length);
});
