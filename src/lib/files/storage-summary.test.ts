import assert from "node:assert/strict";
import test from "node:test";
import { storageSummary } from "./storage-summary";
import { groupFileAgents } from "./owner-groups";
import type { FileAgent } from "./browser-types";

test("storage metadata drops private paths and marks bounded measurements as lower bounds", () => {
  const summary = storageSummary(
    {
      agents: [
        { slug: "one", totalBytes: 123, staleThreadDirs: 7 },
        { slug: "bad", totalBytes: -2 },
      ],
      topFiles: [{ path: "users/someone/private.pdf" }],
      truncated: true,
    },
    "2026-10-26T00:00:00Z",
  );
  assert.deepEqual(summary, {
    agents: [{ slug: "one", bytes: 123 }],
    checkedAt: "2026-10-26T00:00:00Z",
    partial: true,
  });
  assert.throws(() => storageSummary({ error: "unavailable" }));
});

test("owner totals count each agent once and never turn an unknown measurement into zero", () => {
  const a: FileAgent = {
    id: "1",
    slug: "one",
    name: "One",
    ownerUserId: "owner",
    canRun: true,
  };
  const b: FileAgent = {
    id: "2",
    slug: "two",
    name: "Two",
    ownerUserId: null,
    canRun: false,
  };
  const c: FileAgent = {
    id: "3",
    slug: "three",
    name: "Three",
    ownerUserId: "other",
    canRun: false,
  };
  const groups = groupFileAgents(
    [a, { ...a }, b, c],
    storageSummary({
      agents: [
        { slug: "one", totalBytes: 100 },
        { slug: "two", totalBytes: 0 },
      ],
    }),
  );
  assert.equal(groups.length, 3);
  assert.equal(groups[0]?.bytes, 100);
  assert.equal(groups[0]?.agents.length, 1);
  assert.equal(groups[1]?.bytes, 0);
  assert.equal(groups[2]?.bytes, null);
});
