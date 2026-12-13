import assert from "node:assert/strict";
import test from "node:test";

import {
  SpecialistUpdateStore,
  type SpecialistUpdateJob,
  type SpecialistUpdateRunSummary,
} from "./specialist-update-store";
import type { SpecialistTemplate } from "@/lib/specialists/types";

function template(slug: string, version = "2.0.0"): SpecialistTemplate {
  return { slug, version } as unknown as SpecialistTemplate;
}

/** A job whose update finishes (or fails) only when the test says so. */
function controlledJob(slug: string, workspaceSlug = "hq", startedFrom: string | null = "1.0.0") {
  let resolve!: () => void;
  let reject!: (err: Error) => void;
  let started = 0;
  const job: SpecialistUpdateJob = {
    workspaceSlug,
    template: template(slug),
    startedFrom,
    run: () => {
      started += 1;
      return new Promise<void>((res, rej) => {
        resolve = res;
        reject = rej;
      });
    },
  };
  return {
    job,
    get started() {
      return started;
    },
    finish: () => resolve(),
    fail: (message: string) => reject(new Error(message)),
  };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

test("runs one update at a time, in order, and reports the run once", async () => {
  const runs: SpecialistUpdateRunSummary[] = [];
  const store = new SpecialistUpdateStore({ onRunEnd: (summary) => void runs.push(summary) });
  const cody = controlledJob("claude-code");
  const ada = controlledJob("codex");

  store.enqueue([cody.job, ada.job]);
  assert.equal(store.entries("hq")["claude-code"]?.state, "updating");
  assert.equal(store.entries("hq").codex?.state, "queued");
  assert.equal(ada.started, 0, "the second waits for the first");
  assert.equal(store.busy(), true);

  cody.finish();
  await tick();
  assert.equal(store.entries("hq")["claude-code"]?.state, "done");
  assert.equal(store.entries("hq").codex?.state, "updating");

  ada.finish();
  await tick();
  assert.equal(store.entries("hq").codex?.state, "done");
  assert.equal(store.busy(), false);
  assert.deepEqual(runs, [{ workspaceSlugs: ["hq"], updated: 2, failed: 0 }]);
});

test("keeps going and keeps its progress with no Talent pool open", async () => {
  // What the page used to lose: it leaves mid-run, the line goes on, and the
  // page that comes back reads the same entries.
  let now = 1_000;
  const store = new SpecialistUpdateStore({ now: () => now });
  const cody = controlledJob("claude-code");
  const ada = controlledJob("codex");
  store.enqueue([cody.job, ada.job]);

  store.leave("hq");
  now = 2_000;
  cody.finish();
  await tick();
  assert.equal(ada.started, 1, "the next update starts with nobody watching");

  // Back on the page: the finished row and the running one are both there.
  store.settle("hq", store.lastLeftAt("hq"));
  assert.equal(store.entries("hq")["claude-code"]?.state, "done");
  assert.equal(store.entries("hq").codex?.state, "updating");
});

test("a visit drops only the rows the previous visit already showed finished", async () => {
  let now = 100;
  const store = new SpecialistUpdateStore({ now: () => now });
  const lark = controlledJob("lark");
  store.enqueue([lark.job]);
  lark.finish();
  await tick();
  assert.equal(store.entries("hq").lark?.finishedAt, 100);

  // Seen finished on the page, which then closes; the next visit starts clean.
  now = 200;
  store.leave("hq");
  const line = controlledJob("line");
  store.enqueue([line.job]);
  now = 300;
  line.finish();
  await tick();

  const visitStart = store.lastLeftAt("hq");
  store.settle("hq", visitStart);
  assert.equal(store.entries("hq").lark, undefined, "shown before leaving: dropped");
  assert.equal(store.entries("hq").line?.state, "done", "finished while away: kept");

  // A mount effect that runs twice settles to the same thing.
  const before = store.entries("hq");
  store.leave("hq");
  store.settle("hq", visitStart);
  assert.equal(store.entries("hq"), before);
});

test("skips one already asked for, and a retry keeps the version it started from", async () => {
  const failures: string[] = [];
  const store = new SpecialistUpdateStore({ onFailed: (job, reason) => void failures.push(`${job.template.slug}: ${reason}`) });
  const first = controlledJob("browser", "hq", "1.17.0");
  store.enqueue([first.job]);
  store.enqueue([controlledJob("browser", "hq", "9.9.9").job]);
  assert.equal(first.started, 1);

  first.fail("the agent computer is asleep");
  await tick();
  assert.equal(store.entries("hq").browser?.state, "failed");
  assert.equal(store.entries("hq").browser?.error, "the agent computer is asleep");
  assert.deepEqual(failures, ["browser: the agent computer is asleep"]);

  // The agent row may already read a newer version by now; the row still
  // says what the update started from.
  const retry = controlledJob("browser", "hq", "2.0.0");
  store.enqueue([retry.job]);
  assert.equal(store.entries("hq").browser?.state, "updating");
  assert.equal(store.entries("hq").browser?.error, null);
  assert.equal(store.entries("hq").browser?.startedFrom, "1.17.0");
  retry.finish();
  await tick();

  store.enqueue([controlledJob("browser").job]);
  assert.equal(store.entries("hq").browser?.state, "done", "a done one is not asked again");
});

test("keeps each agent computer's rows apart", async () => {
  const runs: SpecialistUpdateRunSummary[] = [];
  const store = new SpecialistUpdateStore({ onRunEnd: (summary) => void runs.push(summary) });
  const hq = controlledJob("claude-code", "hq");
  const other = controlledJob("claude-code", "dev");
  store.enqueue([hq.job]);
  store.enqueue([other.job]);
  assert.equal(store.entries("dev")["claude-code"]?.state, "queued", "not skipped: another computer's");
  assert.equal(store.entries("hq")["claude-code"]?.state, "updating");

  hq.finish();
  await tick();
  other.finish();
  await tick();
  assert.deepEqual(runs, [{ workspaceSlugs: ["hq", "dev"], updated: 2, failed: 0 }]);
});

test("an entry list keeps its identity until it changes", () => {
  const store = new SpecialistUpdateStore();
  assert.equal(store.entries("hq"), store.entries("hq"));
  let calls = 0;
  const unsubscribe = store.subscribe(() => {
    calls += 1;
  });
  const before = store.entries("hq");
  store.enqueue([controlledJob("lark").job]);
  assert.notEqual(store.entries("hq"), before);
  assert.ok(calls > 0);
  unsubscribe();
});
