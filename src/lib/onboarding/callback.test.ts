import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import type { NextRequest } from "next/server";
import type { supabaseAdmin } from "../supabase/server";
import { createWorkbookFixture } from "./__fixtures__/workbook-service";

const require = createRequire(import.meta.url);
function stub(path: string, exports: unknown) {
  const id = require.resolve(path);
  require.cache[id] = {
    id,
    filename: id,
    loaded: true,
    exports,
    children: [],
    paths: [],
  } as unknown as NodeModule;
}
stub("server-only", {});
let active: Awaited<ReturnType<typeof createWorkbookFixture>>;
let route: typeof import("../../app/api/admin/background-runs/reconcile/route");
async function prepared() {
  active = await createWorkbookFixture();
  await active.service.generate(
    active.db.row(),
    "3eaabf40-1ed7-4739-ab20-176186230909",
  );
  await active.service.reconcile(active.db.row());
  active.db.tables.member_onboardings[0]!.step = "dismissed";
  const runId = active.db.row().generation_run_id!;
  active.runs.get(runId)!.status = "succeeded";
  if (!route) {
    const workbook = await import("./workbook");
    stub("./workbook", {
      ...workbook,
      reconcileOnboardingWorkbookByRunId: (input: {
        tenantId: string;
        runId: string;
      }) =>
        workbook.reconcileOnboardingWorkbookByRunId(input, {
          admin: active.db.admin as unknown as ReturnType<typeof supabaseAdmin>,
          reconcile: active.service.reconcile,
        }),
    });
    stub("../supabase/server", { supabaseAdmin: () => active.db.admin });
    stub("../api/runtime-route-auth", {
      presentedRuntimeSecret: (request: Request) =>
        request.headers.get("authorization"),
      isRuntimeRequestAuthorized: async (request: Request, tenantId: string) =>
        request.headers.get("authorization") ===
        `Bearer secret-for-${tenantId}`,
    });
    stub("../discussion/run-registry", {
      reconcileDiscussionRunById: async () => {},
    });
    stub("../tasks/background-run-reconcile", {
      reconcileTaskTicketRunById: async () => {},
    });
    stub("../inbox/run-interrupted", {
      isRuntimeCrashError: () => false,
      notifyRunInterrupted: async () => {},
    });
    route = await import("../../app/api/admin/background-runs/reconcile/route");
  }
  const callback = (
    overrides: Record<string, unknown> = {},
    secret = "secret-for-tenant",
  ) =>
    route.POST(
      new Request("http://local/api/admin/background-runs/reconcile", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${secret}`,
        },
        body: JSON.stringify({
          runs: [
            {
              controlRunId: runId,
              runtimeRunId: runId,
              status: "succeeded",
              ...overrides,
            },
          ],
        }),
      }) as NextRequest,
    );
  return { fixture: active, runId, callback };
}

test("authenticated terminal callback publishes the actual workbook after the browser closes, once", async () => {
  const { fixture, callback } = await prepared();
  assert.equal((await callback()).status, 200);
  assert.equal(fixture.db.row().generation_state, "ready");
  assert.equal(fixture.db.row().step, "dismissed");
  assert.equal(fixture.db.tables.drive_objects.length, 1);
  assert.equal(fixture.db.tables.feed_messages.length, 1);
  assert.equal(fixture.puts, 1);
  assert.equal((await callback()).status, 200);
  assert.equal(fixture.puts, 1);
  assert.equal(fixture.db.tables.feed_messages.length, 1);
});

test("callback cannot publish another tenant's run or disagreeing runtime id", async () => {
  const { fixture, callback } = await prepared();
  assert.equal((await callback({}, "secret-for-other-tenant")).status, 401);
  assert.equal(fixture.db.tables.background_agent_runs[0]!.status, "queued");
  assert.equal(fixture.puts, 0);
  await callback({ runtimeRunId: "different-run" });
  assert.equal(fixture.puts, 0);
  assert.equal(fixture.db.row().generation_state, "running");
});

test("terminal callback ignores mismatched onboarding metadata and superseded generations", async () => {
  for (const field of ["metadata", "generation_run_id", "agent_id"] as const) {
    const { fixture, callback } = await prepared();
    if (field === "metadata")
      fixture.db.tables.background_agent_runs[0]!.metadata = {
        onboarding_id: "other-tour",
        agent_slug: "office",
      };
    if (field === "generation_run_id")
      fixture.db.tables.member_onboardings[0]!.generation_run_id = "newer-run";
    if (field === "agent_id")
      fixture.db.tables.background_agent_runs[0]!.agent_id = "other-agent";
    await callback();
    assert.equal(fixture.puts, 0);
    assert.equal(fixture.db.tables.feed_messages.length, 0);
  }
});
