import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { Hono } from "hono";

import { agentActivity } from "./agent-activity.js";
import type { RuntimeState } from "./agents.js";
import { readRunSurface } from "./agent-request-context.js";
import { progressRunId, readRunProgress, withBackgroundRunIdentity, writeRunProgress } from "./background-run-progress.js";
import { registerBackgroundRunRoutes } from "./background-runs.js";
import { backgroundRunPath } from "./background-runs-util.js";

const reader = (entries: Record<string, unknown>) => ({ get: (key: string) => entries[key] });

test("background identity is owned by the executor without changing streaming chat capabilities", () => {
  const values = withBackgroundRunIdentity({ user_id: "user", session_id: "session", runtime_background_run_id: "spoofed", runtime_background_agent_slug: "other" }, "run", "agent");
  assert.equal(readRunSurface(reader(values)), "web");
  assert.equal(progressRunId(reader(values), "agent"), null);
  assert.equal(values.runtime_background_run_id, "run");
  for (const extra of [{ trigger_kind: "project_artifact" }, { trigger_kind: "scheduled" }, { background_run_id: "control-run" }]) {
    const context = reader({ ...values, ...extra });
    assert.equal(progressRunId(context, "agent"), "run");
    assert.equal(progressRunId(context, "child"), null);
    assert.equal(progressRunId(reader({ ...values, ...extra, assessment_mode: true }), "agent"), null);
  }
  assert.equal(progressRunId(reader({ trigger_kind: "dispatch" }), "agent"), null);
  assert.equal(progressRunId(reader({ ...values, channel: { platform: "lark" } }), "agent"), null);
});

test("one durable notice survives concurrent calls and later milestones replace it", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "progress-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  assert.equal(await readRunProgress(root, "run"), null);
  assert.deepEqual(await Promise.all([
    writeRunProgress(root, "run", "  Reading files  ", 100_000),
    writeRunProgress(root, "run", "Too soon", 100_001),
  ]), [true, false]);
  assert.deepEqual(await readRunProgress(root, "run"), { message: "Reading files", updatedAt: 100_000 });
  assert.equal(await writeRunProgress(root, "run", "Reading files", 150_000), false);
  assert.equal(await writeRunProgress(root, "run", "Checked 20 files; preparing the summary", 150_000), true);
  assert.equal((await readRunProgress(root, "run"))?.message, "Checked 20 files; preparing the summary");
  assert.equal(await writeRunProgress(root, "run", " ", 200_000), false);
  assert.equal(await writeRunProgress(root, "run", "x".repeat(2_000), 200_000), true);
  assert.equal((await readRunProgress(root, "run"))?.message.length, 1_000);
  await writeRunProgress(root, "../different", "Separate run", 100_000);
  assert.equal((await readRunProgress(root, "../different"))?.message, "Separate run");
  assert.equal(await readRunProgress(root, ".._different"), null);
});

test("the busy check counts a channel turn, which has no run record, and doesn't count a run twice", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "busy-check-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const state = { env: { root } } as unknown as RuntimeState;
  const app = new Hono();
  registerBackgroundRunRoutes(app, state);
  const active = async () => ((await (await app.request("/admin/active-runs")).json()) as { active: number }).active;
  assert.equal(await active(), 0);

  let endTurn!: () => void;
  agentActivity().track("lark-bot", new Promise<void>((resolve) => { endTurn = resolve; }));
  assert.equal(await active(), 1);

  // The same work seen from both sides: a run on disk and its stream.
  const runFile = backgroundRunPath(state, "run");
  await mkdir(dirname(runFile), { recursive: true });
  await writeFile(runFile, JSON.stringify({ version: 2, runId: "run", status: "running" }));
  assert.equal(await active(), 1);

  endTurn();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(await active(), 1, "the run on disk is still going");
  await rm(runFile);
  assert.equal(await active(), 0);
});

test("status polling reads durable progress and clears it for terminal runs", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "progress-status-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const record = { runId: "run", status: "running" };
  const state = { env: { root }, runRecords: new Map([["run", record]]) } as unknown as RuntimeState;
  const app = new Hono();
  registerBackgroundRunRoutes(app, state);
  await writeRunProgress(root, "run", "Checking the files");
  for (const status of ["queued", "running", "waiting_approval", "succeeded", "failed", "cancelled"]) {
    record.status = status;
    const response = await app.request("/admin/background-runs/run");
    assert.equal(response.status, 200);
    const body = await response.json() as { run: { progress: string | null } };
    assert.equal(body.run.progress, ["queued", "running", "waiting_approval"].includes(status) ? "Checking the files" : null);
  }
  assert.equal((await app.request("/admin/background-runs/missing")).status, 404);
});
