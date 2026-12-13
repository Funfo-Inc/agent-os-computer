import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

// The module pulls in server-only helpers (runtime client, supabase server).
// Stub the `server-only` guard so it is importable under `node --test`, the
// same way `lib/tasks/background-run-reconcile.test.ts` does.
const require = createRequire(import.meta.url);
const serverOnlyPath = require.resolve("server-only");
require.cache[serverOnlyPath] = {
  id: serverOnlyPath,
  filename: serverOnlyPath,
  loaded: true,
  exports: {},
  children: [],
  paths: [],
} as unknown as NodeModule;

for (const [key, value] of Object.entries({
  RUNTIME_GATEWAY_SECRET: "test-secret",
  NEXT_PUBLIC_SUPABASE_URL: "https://test.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "test-service-role-key",
  R2_ACCOUNT_ID: "test",
  R2_ACCESS_KEY_ID: "test",
  R2_SECRET_ACCESS_KEY: "test",
  R2_BUCKET: "test",
  OPENAI_API_KEY: "test",
})) {
  process.env[key] ||= value;
}

// Type-only: importing the value at module scope would both run the module
// before the stub above and need top-level await, which the test transform
// does not support. Same shape as `lib/tasks/background-run-reconcile.test.ts`.
import type { shouldReapQueuedRun as ShouldReapQueuedRun } from "@/lib/api/background-runs-reconcile";

async function loadPredicate(): Promise<typeof ShouldReapQueuedRun> {
  const mod = await import("@/lib/api/background-runs-reconcile");
  return mod.shouldReapQueuedRun;
}

const NOW = Date.parse("2026-08-24T12:00:00Z");
const minutesAgo = (n: number) => new Date(NOW - n * 60_000).toISOString();

/**
 * A discussion run is written to Postgres before the runtime is told about it,
 * so "the runtime denies knowing this run" is a NORMAL state for a few
 * milliseconds. These guard the line between that and a run whose hand-off
 * never happened.
 */
test("a run still inside the hand-off window is kept", async () => {
  const shouldReapQueuedRun = await loadPredicate();
  assert.equal(
    shouldReapQueuedRun({ status: "queued", createdAt: minutesAgo(0), now: NOW }),
    false,
  );
  assert.equal(
    shouldReapQueuedRun({ status: "queued", createdAt: minutesAgo(9), now: NOW }),
    false,
  );
});

test("a run queued past the window is given up on", async () => {
  const shouldReapQueuedRun = await loadPredicate();
  assert.equal(
    shouldReapQueuedRun({ status: "queued", createdAt: minutesAgo(10), now: NOW }),
    true,
  );
  assert.equal(
    shouldReapQueuedRun({ status: "queued", createdAt: minutesAgo(90), now: NOW }),
    true,
  );
});

test("a run the runtime has already acknowledged is never reaped, however long it takes", async () => {
  const shouldReapQueuedRun = await loadPredicate();
  // The whole point: a deep-research run can work for hours. Only `queued` —
  // the status a run leaves the moment its first probe succeeds — is eligible.
  for (const status of ["running", "waiting_approval"]) {
    assert.equal(
      shouldReapQueuedRun({ status, createdAt: minutesAgo(600), now: NOW }),
      false,
      `${status} must survive`,
    );
  }
});

test("an unreadable created_at is not evidence — the row is kept", async () => {
  const shouldReapQueuedRun = await loadPredicate();
  assert.equal(
    shouldReapQueuedRun({ status: "queued", createdAt: "not-a-date", now: NOW }),
    false,
  );
});
