import assert from "node:assert/strict";
import test from "node:test";

import {
  AGENT_SLUG_TABLES,
  agentScopedSecretKeys,
  conversationRowIds,
  deletionDueAt,
  isOverdue,
  remainingStores,
  retryDelayMs,
  runtimeMode,
  runtimeSelector,
  stepsFor,
  withFoundIds,
  type DeletionJob,
  type DeletionStep,
} from "./plan";
import { StepFailure, runDeletionJob, type JobPatch, type StepHandler } from "./runner";

function job(overrides: Partial<DeletionJob> = {}): DeletionJob {
  return {
    id: "job-1",
    tenantId: "tenant-1",
    tenantSlug: "acme",
    scope: "agent",
    reason: "agent_deleted",
    target: { agentSlug: "yara", agentId: "agent-1", threadIds: ["t1"] },
    status: "pending",
    steps: {},
    attempts: 0,
    dueAt: "2026-11-17T00:00:00.000Z",
    createdAt: "2026-11-10T00:00:00.000Z",
    ...overrides,
  };
}

function harness(handlers: Partial<Record<DeletionStep, StepHandler>>, startMs = Date.parse("2026-11-10T00:00:00Z")) {
  const saves: JobPatch[] = [];
  let clock = startMs;
  const done: StepHandler = async () => ({ status: "done" });
  return {
    saves,
    tick: (ms: number) => {
      clock += ms;
    },
    deps: {
      handlers: {
        runtime: done,
        runtime_secrets: done,
        central_rows: done,
        cloud_files: done,
        archives: done,
        verify: done,
        ...handlers,
      },
      store: { save: async (_id: string, patch: JobPatch) => void saves.push(patch) },
      now: () => new Date(clock),
    },
  };
}

test("each scope ends with a check, and a deleted agent computer only owes its cloud storage", () => {
  assert.deepEqual(stepsFor("agent", {}), ["runtime", "runtime_secrets", "central_rows", "cloud_files", "archives", "verify"]);
  assert.deepEqual(stepsFor("connection", {}), ["runtime", "central_rows", "archives", "verify"]);
  assert.deepEqual(stepsFor("user", { skipArchives: true }), ["runtime", "central_rows", "verify"]);
  assert.deepEqual(stepsFor("tenant", {}), ["cloud_files", "verify"]);
  for (const scope of ["agent", "connection", "threads", "user", "tenant"] as const) {
    assert.equal(stepsFor(scope, {}).at(-1), "verify");
  }
});

test("a deletion is owed in 7 days, 30 when the revocation was only found out later", () => {
  const from = new Date("2026-11-10T00:00:00Z");
  assert.equal(deletionDueAt("agent_deleted", from).toISOString(), "2026-11-17T00:00:00.000Z");
  assert.equal(deletionDueAt("disconnect", from).toISOString(), "2026-11-17T00:00:00.000Z");
  assert.equal(deletionDueAt("revoked_at_provider", from).toISOString(), "2026-12-10T00:00:00.000Z");
  assert.equal(isOverdue({ status: "pending", dueAt: "2026-11-17T00:00:00Z" }, new Date("2026-11-18T00:00:00Z")), true);
  assert.equal(isOverdue({ status: "done", dueAt: "2026-11-17T00:00:00Z" }, new Date("2026-11-18T00:00:00Z")), false);
});

test("retries slow down but never stop", () => {
  assert.deepEqual([1, 2, 3, 4, 5, 50].map((n) => retryDelayMs(n) / 60_000), [5, 15, 60, 180, 360, 360]);
});

test("a reused slug is never selected by name, only by what was recorded", () => {
  const target = { agentSlug: "yara", threadIds: ["t1"], runIds: ["r1"] };
  assert.deepEqual(runtimeSelector("agent", target, { bySlug: true }), {
    agentSlug: "yara",
    threadIds: ["t1"],
    runIds: ["r1"],
  });
  assert.deepEqual(runtimeSelector("agent", target, { bySlug: false }), { threadIds: ["t1"], runIds: ["r1"] });
  assert.equal(runtimeSelector("agent", { agentSlug: "yara" }, { bySlug: false }), null, "nothing recorded: nothing to delete");
});

test("a connection is redacted by tool prefix; without one there is nothing to do", () => {
  assert.equal(runtimeMode("connection"), "redact");
  assert.equal(runtimeMode("agent"), "purge");
  assert.equal(runtimeSelector("connection", { agentSlug: "yara" }, { bySlug: true }), null);
  assert.deepEqual(runtimeSelector("connection", { agentSlug: "yara", toolPrefixes: ["youtube_"] }, { bySlug: true }), {
    agentSlug: "yara",
    toolPrefixes: ["youtube_"],
  });
});

test("a person is selected by their id, their names on chat channels, and their folders", () => {
  assert.deepEqual(
    runtimeSelector(
      "user",
      { userId: "u1", resourceIds: ["line:U123", "u1"], wsUsers: ["a_b.com", "line-U123"], threadIds: ["t1"] },
      { bySlug: false },
    ),
    { threadIds: ["t1"], userIds: ["u1", "line:U123"], wsUsers: ["a_b.com", "line-U123"] },
  );
});

test("once a slug is seen in use, the mark alone keeps every later step off it", () => {
  // The steps pass `bySlug: false` whenever `slugInUse` is set; what is left is only what was recorded.
  const target = { agentSlug: "yara", agentId: "a1", slugInUse: true, threadIds: ["t1"] };
  assert.deepEqual(runtimeSelector("agent", target, { bySlug: false }), { threadIds: ["t1"] });
});

test("ids the agent computer found are kept for the archive pass and the retries", () => {
  const merged = withFoundIds({ agentSlug: "yara", threadIds: ["t1"] }, { threadIds: ["t1", "t2"], runIds: ["r1", 7, ""] });
  assert.deepEqual(merged, { agentSlug: "yara", threadIds: ["t1", "t2"], runIds: ["r1"] });
});

test("an agent's own keys end in its slug, upper-cased", () => {
  const keys = ["X_API_KEY__YOUTUBE_AB12", "X_API_KEY__YOUTUBE_AB12_OLD", "X_API_KEY", "EXA_API_KEY__LINE_C639", "__YOUTUBE_AB12"];
  assert.deepEqual(agentScopedSecretKeys(keys, "youtube-ab12"), ["X_API_KEY__YOUTUBE_AB12"]);
  assert.deepEqual(agentScopedSecretKeys(keys, "---"), []);
});

test("another agent's website sign-in is not taken for a deleted agent's key", () => {
  // `BROWSER_CRED__<SLUG>__<LABEL>`: the label of Ben's sign-in spells the slug of the agent being deleted.
  const keys = ["BROWSER_CRED__BROWSER_BEN_AB12__NOTE", "BROWSER_META__BROWSER_BEN_AB12__NOTE", "EXA_API_KEY__NOTE"];
  assert.deepEqual(agentScopedSecretKeys(keys, "note"), ["EXA_API_KEY__NOTE"]);
});

test("only ids that can be conversation rows are sent to the database", () => {
  const ids = ["0b57905f-3ecb-464c-adb3-799e5eed2f93", "agent-run-0b57905f-3ecb-464c-adb3-799e5eed2f93", "test:yara:1", "lark-thread"];
  assert.deepEqual(conversationRowIds(ids), ["0b57905f-3ecb-464c-adb3-799e5eed2f93"]);
  assert.deepEqual(conversationRowIds(undefined), []);
});

test("what is left is counted from a plan's finds, or a purge's shortfall", () => {
  assert.deepEqual(remainingStores({ mode: "plan", stores: { threads: { found: 2, removed: 0 }, messages: { found: 0, removed: 0 } } }), {
    threads: 2,
  });
  assert.deepEqual(remainingStores({ mode: "purge", stores: { threads: { found: 2, removed: 2 }, run_logs: { found: 3, removed: 1 } } }), {
    run_logs: 2,
  });
});

test("the slug-keyed tables an agent delete has to clear by hand", () => {
  assert.ok(AGENT_SLUG_TABLES.includes("line_followers"));
  assert.ok(AGENT_SLUG_TABLES.includes("channel_connections"));
  // Shared links are deliberately not here: they outlive the agent unless asked for.
  assert.ok(!(AGENT_SLUG_TABLES as readonly string[]).includes("agent_file_links"));
});

test("runs every step in order and finishes with the check's result", async () => {
  const order: string[] = [];
  const record =
    (name: DeletionStep): StepHandler =>
    async () => {
      order.push(name);
      return { status: "done", result: name === "verify" ? { leftovers: {} } : { n: 1 } };
    };
  const h = harness({
    runtime: record("runtime"),
    runtime_secrets: record("runtime_secrets"),
    central_rows: record("central_rows"),
    cloud_files: record("cloud_files"),
    archives: record("archives"),
    verify: record("verify"),
  });
  const after = await runDeletionJob(job(), h.deps);
  assert.deepEqual(order, ["runtime", "runtime_secrets", "central_rows", "cloud_files", "archives", "verify"]);
  assert.equal(after.status, "done");
  const last = h.saves.at(-1);
  assert.equal(last?.status, "done");
  assert.deepEqual(last?.verification, { leftovers: {} });
  assert.equal(last?.leaseUntil, null);
  assert.ok(last?.completedAt);
});

test("a failed step stops the attempt, keeps what it learned, and schedules a retry", async () => {
  const ran: string[] = [];
  const h = harness({
    runtime: async () => {
      throw new StepFailure("run_logs: disk error", { target: { agentSlug: "yara", threadIds: ["t1", "t2"] }, result: { planned: true } });
    },
    central_rows: async () => {
      ran.push("central_rows");
      return { status: "done" };
    },
  });
  const after = await runDeletionJob(job(), h.deps);
  assert.deepEqual(ran, [], "later steps wait for the one that failed");
  assert.equal(after.status, "pending");
  assert.equal(after.attempts, 1);
  assert.deepEqual(after.target.threadIds, ["t1", "t2"]);
  assert.deepEqual(after.steps.runtime, {
    status: "failed",
    attempts: 1,
    error: "run_logs: disk error",
    result: { planned: true },
    at: "2026-11-10T00:00:00.000Z",
  });
  const saved = h.saves.at(-1);
  assert.equal(saved?.lastError, "runtime: run_logs: disk error");
  assert.equal(saved?.nextAttemptAt, "2026-11-10T00:05:00.000Z");
  assert.equal(saved?.leaseUntil, null);
});

test("a retry skips what is done and resumes at the failed step", async () => {
  const ran: string[] = [];
  const note =
    (name: DeletionStep): StepHandler =>
    async () => {
      ran.push(name);
      return { status: "done" };
    };
  const h = harness({ runtime: note("runtime"), runtime_secrets: note("runtime_secrets"), central_rows: note("central_rows") });
  await runDeletionJob(
    job({
      attempts: 2,
      steps: { runtime: { status: "done", attempts: 1 }, runtime_secrets: { status: "failed", attempts: 2, error: "asleep" } },
    }),
    h.deps,
  );
  assert.deepEqual(ran, ["runtime_secrets", "central_rows"]);
});

test("a long step runs in rounds, and a spent budget hands the job back without a penalty", async () => {
  let rounds = 0;
  const h = harness({});
  h.deps.handlers.archives = async (_job, state) => {
    rounds += 1;
    h.tick(40_000);
    const day = Number(state?.result?.day ?? 0) + 1;
    return { status: day >= 10 ? "done" : "pending", result: { day } };
  };
  const after = await runDeletionJob(job(), { ...h.deps, budgetMs: 100_000 });
  assert.equal(rounds, 3, "stops starting rounds once the budget is spent");
  assert.equal(after.status, "pending");
  assert.equal(after.attempts, 0, "running out of time is not a failure");
  assert.deepEqual(after.steps.archives?.result, { day: 3 });
  assert.equal(h.saves.at(-1)?.nextAttemptAt, new Date(Date.parse("2026-11-10T00:00:00Z") + 120_000).toISOString());

  const resumed = await runDeletionJob(after, { ...h.deps, budgetMs: 10 * 60_000 });
  assert.equal(resumed.status, "done");
  assert.equal(rounds, 10);
});

test("when the check finds something left, the steps that own it run again", async () => {
  let runtimeRuns = 0;
  let checks = 0;
  const h = harness({
    runtime: async () => {
      runtimeRuns += 1;
      return { status: "done" };
    },
    verify: async () => {
      checks += 1;
      return checks === 1
        ? { status: "pending", result: { leftovers: { agent_computer: { threads: 1 } } }, redo: ["runtime"] }
        : { status: "done", result: { leftovers: {} } };
    },
  });
  const first = await runDeletionJob(job(), h.deps);
  assert.equal(first.status, "pending", "not done while something is left");
  assert.equal(first.steps.runtime?.status, "pending");
  assert.equal(first.steps.central_rows?.status, "done", "steps the check did not fault stay done");
  assert.deepEqual(h.saves.at(-1)?.verification, { leftovers: { agent_computer: { threads: 1 } } });
  assert.equal(h.saves.at(-1)?.lastError, "verify: something was left behind");

  const second = await runDeletionJob(first, h.deps);
  assert.equal(second.status, "done");
  assert.equal(runtimeRuns, 2);
  assert.equal(checks, 2);
});

test("skipped steps count as finished", async () => {
  const h = harness({ runtime_secrets: async () => ({ status: "skipped", result: { reason: "another agent uses these key names" } }) });
  const after = await runDeletionJob(job(), h.deps);
  assert.equal(after.status, "done");
  assert.equal(after.steps.runtime_secrets?.status, "skipped");
});
