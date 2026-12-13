import assert from "node:assert/strict";
import { test } from "node:test";

import {
  summarizeFailedRuns,
  type FailedRunRow,
} from "./run-failure-summary";

function row(overrides: Partial<FailedRunRow> & { tenant_id: string }): FailedRunRow {
  return {
    agent_id: null,
    trigger_kind: "chat",
    last_error: "boom",
    id: `run-${Math.abs(hash(JSON.stringify(overrides)))}`,
    ...overrides,
  };
}

function hash(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i += 1) h = (h * 31 + s.charCodeAt(i)) | 0;
  return h;
}

test("empty input yields an empty, non-platform-wide summary", () => {
  const summary = summarizeFailedRuns([]);
  assert.equal(summary.totalFailed, 0);
  assert.equal(summary.tenantsAffected, 0);
  assert.equal(summary.platformWide, false);
  assert.deepEqual(summary.tenants, []);
});

test("groups failures by tenant, most-affected first", () => {
  const summary = summarizeFailedRuns([
    row({ tenant_id: "t-a", id: "1" }),
    row({ tenant_id: "t-b", id: "2" }),
    row({ tenant_id: "t-b", id: "3" }),
  ]);
  assert.equal(summary.totalFailed, 3);
  assert.equal(summary.tenantsAffected, 2);
  assert.deepEqual(
    summary.tenants.map((t) => [t.tenantId, t.failedCount]),
    [
      ["t-b", 2],
      ["t-a", 1],
    ],
  );
});

test("platformWide flips at the multi-tenant threshold", () => {
  const rows = [
    row({ tenant_id: "t-a", id: "1" }),
    row({ tenant_id: "t-b", id: "2" }),
    row({ tenant_id: "t-c", id: "3" }),
  ];
  assert.equal(summarizeFailedRuns(rows).platformWide, true);
  assert.equal(
    summarizeFailedRuns(rows, { multiTenantThreshold: 4 }).platformWide,
    false,
  );
  assert.equal(summarizeFailedRuns(rows.slice(0, 2)).platformWide, false);
});

test("sample errors are distinct, capped at 3, and truncated", () => {
  const long = "x".repeat(500);
  const summary = summarizeFailedRuns([
    row({ tenant_id: "t-a", id: "1", last_error: "err-1" }),
    row({ tenant_id: "t-a", id: "2", last_error: "err-1" }),
    row({ tenant_id: "t-a", id: "3", last_error: "err-2" }),
    row({ tenant_id: "t-a", id: "4", last_error: long }),
    row({ tenant_id: "t-a", id: "5", last_error: "err-4" }),
    row({ tenant_id: "t-a", id: "6", last_error: null }),
    row({ tenant_id: "t-a", id: "7", last_error: "   " }),
  ]);
  const [tenant] = summary.tenants;
  assert.equal(tenant.failedCount, 7);
  assert.equal(tenant.sampleErrors.length, 3);
  assert.deepEqual(tenant.sampleErrors.slice(0, 2), ["err-1", "err-2"]);
  assert.equal(tenant.sampleErrors[2].length, 300);
});
