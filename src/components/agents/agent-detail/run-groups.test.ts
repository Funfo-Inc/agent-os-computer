import assert from "node:assert/strict";
import { test } from "node:test";

import { groupRunsBySession, runTimestamp, type AgentRun } from "./run-groups";

function run(over: Partial<AgentRun> & { id: string }): AgentRun {
  return {
    triggerKind: "project_artifact",
    taskTriggerKind: null,
    artifactAnchorKind: "page",
    status: "succeeded",
    sessionId: null,
    taskTicketId: null,
    title: null,
    createdAt: "2026-08-25T10:00:00.000Z",
    startedAt: null,
    completedAt: null,
    lastError: null,
    ...over,
  };
}

test("runs of one discussion collapse into a single group", () => {
  const groups = groupRunsBySession([
    run({ id: "d", sessionId: "s1", createdAt: "2026-08-25T13:00:00.000Z" }),
    run({ id: "c", sessionId: "s1", createdAt: "2026-08-25T12:00:00.000Z" }),
    run({ id: "b", sessionId: "s1", createdAt: "2026-08-25T11:00:00.000Z" }),
    run({ id: "a", sessionId: "s1", createdAt: "2026-08-25T10:00:00.000Z" }),
  ]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].id, "session:s1");
  assert.deepEqual(
    groups[0].runs.map((r) => r.id),
    ["d", "c", "b", "a"],
  );
});

test("task runs keep one row each — they rotate their session every run", () => {
  const groups = groupRunsBySession([
    run({ id: "tue", triggerKind: "task_ticket", sessionId: "s2", taskTicketId: "t" }),
    run({ id: "mon", triggerKind: "task_ticket", sessionId: "s1", taskTicketId: "t" }),
  ]);
  assert.deepEqual(
    groups.map((g) => g.runs.length),
    [1, 1],
  );
});

test("a run that never got a session stands alone", () => {
  const groups = groupRunsBySession([
    run({ id: "crashed", sessionId: null }),
    run({ id: "also-crashed", sessionId: null }),
    run({ id: "ok", sessionId: "s1" }),
  ]);
  assert.deepEqual(
    groups.map((g) => g.id),
    ["run:crashed", "run:also-crashed", "session:s1"],
  );
});

test("a group reads by its newest run, not by its first", () => {
  // The long run was created first but settled last, so the API returns it
  // second — the group must still sort by the later time.
  const groups = groupRunsBySession([
    run({
      id: "quick",
      sessionId: "s1",
      createdAt: "2026-08-25T12:00:00.000Z",
      completedAt: "2026-08-25T12:00:30.000Z",
    }),
    run({
      id: "long",
      sessionId: "s1",
      createdAt: "2026-08-25T11:00:00.000Z",
      completedAt: "2026-08-25T13:00:00.000Z",
    }),
  ]);
  assert.equal(groups[0].at, "2026-08-25T13:00:00.000Z");
});

test("a run still going reads by when it started", () => {
  const pending = run({
    id: "running",
    status: "running",
    createdAt: "2026-08-25T10:00:00.000Z",
    startedAt: "2026-08-25T10:00:05.000Z",
  });
  assert.equal(runTimestamp(pending), "2026-08-25T10:00:05.000Z");
});

test("separate anchors stay separate rows", () => {
  const groups = groupRunsBySession([
    run({ id: "page-b", sessionId: "s2" }),
    run({ id: "page-a", sessionId: "s1" }),
  ]);
  assert.equal(groups.length, 2);
});
