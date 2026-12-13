import assert from "node:assert/strict";
import { test } from "node:test";

import { makeSpawnGate } from "./sandbox-exec-limit";

// Fake process handle whose exit we control. The gate holds a slot from spawn
// until `wait()` settles, so resolving/rejecting `exit` is how a test frees one.
function fakeHandle() {
  let exit!: () => void;
  let crash!: (err: Error) => void;
  const wait = new Promise<unknown>((resolve, reject) => {
    exit = () => resolve({ exitCode: 0 });
    crash = reject;
  });
  return { handle: { wait: () => wait }, exit, crash };
}

const tick = () => new Promise<void>((r) => setImmediate(r));

test("spawns pass through under the cap and hold a slot while live", async () => {
  const gate = makeSpawnGate(2);
  const a = fakeHandle();
  const spawn = gate.wrap(async (_cmd: string) => a.handle);
  await spawn("claude -p ...");
  assert.equal(gate.activeCount(), 1);
});

test("at the cap the spawn REJECTS with a retryable message and does not call base", async () => {
  const gate = makeSpawnGate(1);
  let calls = 0;
  const a = fakeHandle();
  const spawn = gate.wrap(async (_cmd: string) => {
    calls += 1;
    return a.handle;
  });
  await spawn("first");
  await assert.rejects(() => spawn("second"), /Background process limit reached \(1\/1/);
  assert.equal(calls, 1);
});

test("process exit frees the slot for the next spawn", async () => {
  const gate = makeSpawnGate(1);
  const a = fakeHandle();
  const b = fakeHandle();
  const handles = [a.handle, b.handle];
  const spawn = gate.wrap(async (_cmd: string) => handles.shift()!);
  await spawn("first");
  a.exit();
  await tick();
  assert.equal(gate.activeCount(), 0);
  await spawn("second"); // would reject if the slot leaked
  assert.equal(gate.activeCount(), 1);
});

test("a crashing process also frees its slot", async () => {
  const gate = makeSpawnGate(1);
  const a = fakeHandle();
  const spawn = gate.wrap(async (_cmd: string) => a.handle);
  await spawn("first");
  a.crash(new Error("boom"));
  await tick();
  assert.equal(gate.activeCount(), 0);
});

test("a failed spawn does not leak the reserved slot", async () => {
  const gate = makeSpawnGate(1);
  const a = fakeHandle();
  let fail = true;
  const spawn = gate.wrap(async (_cmd: string) => {
    if (fail) throw new Error("spawn ENOENT");
    return a.handle;
  });
  await assert.rejects(() => spawn("first"), /ENOENT/);
  assert.equal(gate.activeCount(), 0);
  fail = false;
  await spawn("retry");
  assert.equal(gate.activeCount(), 1);
});

test("interleaved spawns cannot overshoot the cap (slot reserved before the async spawn)", async () => {
  const gate = makeSpawnGate(1);
  const a = fakeHandle();
  // Base spawn yields to the event loop so both calls interleave at the await.
  const spawn = gate.wrap(async (_cmd: string) => {
    await tick();
    return a.handle;
  });
  const p1 = spawn("first");
  const p2 = spawn("second");
  const results = await Promise.allSettled([p1, p2]);
  const rejected = results.filter((r) => r.status === "rejected");
  assert.equal(rejected.length, 1);
  assert.match(String((rejected[0] as PromiseRejectedResult).reason), /Background process limit reached/);
  assert.equal(gate.activeCount(), 1);
});

// ---------------------------------------------------------------------------
// makeExecGate — the memory-aware admission gate under the exec count cap.
// A fake mutable memory reader stands in for the cgroup; timings are shrunk so
// the poll/deadline paths run in milliseconds. GIB-scale numbers keep the
// utilisation arithmetic honest.

import { makeExecGate } from "./sandbox-exec-limit";

const GIB = 1024 ** 3;

/** A command the test completes by hand; `run()` resolves it into the gate. */
function job(gate: ReturnType<typeof makeExecGate>) {
  let finish!: () => void;
  const body = new Promise<void>((r) => (finish = r));
  const done = gate.run(() => body);
  done.catch(() => {});
  return { finish, done };
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function gateWith(memory: { current: number }, over: Partial<Parameters<typeof makeExecGate>[0]> = {}) {
  return makeExecGate({
    countCap: 8,
    safeCap: 8,
    highPct: 0.8,
    step: 2,
    limitBytes: 4 * GIB,
    readCurrentBytes: () => memory.current,
    pollMs: 20,
    memWaitMs: 10_000,
    ...over,
  });
}

test("exec gate: grants immediately when memory and count both have room", async () => {
  const memory = { current: 1 * GIB };
  const gate = gateWith(memory);
  const a = job(gate);
  await tick();
  assert.equal(gate.activeCount(), 1);
  a.finish();
  await a.done;
  assert.equal(gate.activeCount(), 0);
});

test("exec gate: over the watermark with work in flight, new commands park until memory drains", async () => {
  const memory = { current: 1 * GIB };
  const gate = gateWith(memory);
  const a = job(gate);
  await tick();
  memory.current = 3.5 * GIB; // 87% — over the 80% watermark
  const b = job(gate);
  await tick();
  assert.equal(gate.activeCount(), 1, "b must park while memory is high");
  assert.equal(gate.queuedCount(), 1);
  memory.current = 1 * GIB; // pressure released
  await sleep(60); // > pollMs — the poll, not a slot release, re-admits
  assert.equal(gate.activeCount(), 2, "poll re-admits once memory drops");
  a.finish();
  b.finish();
  await Promise.all([a.done, b.done]);
});

test("exec gate: forward progress — nothing in flight admits one even over the watermark", async () => {
  const memory = { current: 3.9 * GIB }; // 97%
  const gate = gateWith(memory);
  const a = job(gate);
  await tick();
  assert.equal(gate.activeCount(), 1, "a lone command must never deadlock");
  const b = job(gate);
  await tick();
  assert.equal(gate.activeCount(), 1, "the second one parks");
  a.finish();
  await a.done;
  await sleep(60);
  assert.equal(gate.activeCount(), 1, "b admitted once it is the lone command");
  b.finish();
  await b.done;
});

test("exec gate: a burst ramps at `step` grants per poll window, not all at once", async () => {
  const memory = { current: 1 * GIB };
  const gate = gateWith(memory); // step 2, pollMs 20
  const jobs = Array.from({ length: 6 }, () => job(gate));
  await tick();
  // First window: forward-progress grant + up to step within the window.
  assert.ok(gate.activeCount() <= 3, `first window admitted ${gate.activeCount()}, want <= 3`);
  await sleep(120); // several windows
  assert.equal(gate.activeCount(), 6, "all admitted across later windows");
  for (const j of jobs) j.finish();
  await Promise.all(jobs.map((j) => j.done));
});

test("exec gate: a memory-held waiter is rejected after the deadline, count waits are not", async () => {
  const memory = { current: 1 * GIB };
  const gate = gateWith(memory, { memWaitMs: 50 });
  const a = job(gate);
  await tick();
  memory.current = 3.6 * GIB; // hold the line
  const b = job(gate);
  await sleep(150); // > memWaitMs, across several polls
  await assert.rejects(() => b.done, /memory limit right now/);
  assert.equal(gate.queuedCount(), 0);
  // Count-held waiters (memory fine) never expire.
  memory.current = 1 * GIB;
  const small = makeExecGate({
    countCap: 1, safeCap: 1, highPct: 0.8, step: 2, limitBytes: 4 * GIB,
    readCurrentBytes: () => memory.current, pollMs: 20, memWaitMs: 50,
  });
  const c = job(small);
  await tick();
  const d = job(small);
  await sleep(150);
  assert.equal(small.queuedCount(), 1, "count wait outlives the memory deadline");
  c.finish();
  await c.done;
  await sleep(60);
  d.finish();
  await d.done;
  a.finish();
  await a.done;
});

test("exec gate: memory unreadable clamps a raised cap to the fail-safe, not the override", async () => {
  const gate = makeExecGate({
    countCap: 6, // "operator raised it"
    safeCap: 2,  // what the box actually derives
    highPct: 0.8,
    step: 4,
    limitBytes: 4 * GIB,
    readCurrentBytes: () => null, // cgroup unreadable
    pollMs: 20,
    memWaitMs: 10_000,
  });
  const jobs = Array.from({ length: 4 }, () => job(gate));
  await sleep(80);
  assert.equal(gate.activeCount(), 2, "fail-safe holds at safeCap");
  assert.equal(gate.queuedCount(), 2);
  for (const j of jobs.slice(0, 2)) j.finish();
  await sleep(80);
  assert.equal(gate.activeCount(), 2, "freed slots go to the parked pair");
  for (const j of jobs) j.finish();
  await Promise.allSettled(jobs.map((j) => j.done));
});

test("exec gate: disabled (highPct >= 1) degenerates to the plain counted semaphore", async () => {
  const memory = { current: 3.9 * GIB }; // would throttle if the gate were on
  const gate = gateWith(memory, { highPct: 1, countCap: 3, safeCap: 3 });
  const jobs = Array.from({ length: 5 }, () => job(gate));
  await tick();
  assert.equal(gate.activeCount(), 3, "count cap only — memory ignored, no ramp");
  assert.equal(gate.queuedCount(), 2);
  const first = jobs[0];
  assert.ok(first);
  first.finish();
  await first.done;
  await tick();
  assert.equal(gate.activeCount(), 3, "freed slot handed straight to a waiter");
  for (const j of jobs) j.finish();
  await Promise.allSettled(jobs.map((j) => j.done));
});

test("exec gate: FIFO — a fresh call cannot jump parked waiters", async () => {
  const memory = { current: 1 * GIB };
  const gate = gateWith(memory, { countCap: 1, safeCap: 1 });
  const order: string[] = [];
  const a = job(gate);
  await tick();
  const b = gate.run(async () => { order.push("b"); });
  const c = gate.run(async () => { order.push("c"); });
  a.finish();
  await a.done;
  await sleep(60);
  await Promise.all([b, c]);
  assert.deepEqual(order, ["b", "c"]);
});

test("exec gate: throttle reporter fires while memory holds the queue", async () => {
  const memory = { current: 1 * GIB };
  const seen: Array<{ utilPct: number | null; active: number; queued: number }> = [];
  const gate = gateWith(memory, { onThrottle: (info) => seen.push(info) });
  const a = job(gate);
  await tick();
  memory.current = 3.6 * GIB;
  const b = job(gate);
  await sleep(60);
  const report = seen[0];
  assert.ok(report, "hold was reported");
  assert.equal(report.active, 1);
  assert.equal(report.queued, 1);
  assert.ok((report.utilPct ?? 0) >= 80);
  memory.current = 1 * GIB;
  await sleep(60);
  a.finish();
  b.finish();
  await Promise.all([a.done, b.done]);
});

// --- A visitor's commands: no background, a time limit (workspace.ts) ---

import { NO_BACKGROUND_MESSAGE, capForegroundTimeout, createLimitedSandbox } from "./sandbox-exec-limit";

test("a command's time limit is the hook's when it asks for more, or for none", () => {
  const hooks = { maxForegroundMs: 120_000 };
  assert.equal(capForegroundTimeout(hooks, undefined)?.timeout, 120_000);
  assert.equal(capForegroundTimeout(hooks, { timeout: 600_000 })?.timeout, 120_000);
  assert.equal(capForegroundTimeout(hooks, { timeout: 5_000 })?.timeout, 5_000);
  assert.equal(capForegroundTimeout(hooks, { timeout: 0 })?.timeout, 120_000);
  assert.equal(capForegroundTimeout(hooks, { timeout: 5_000, cwd: "x" })?.cwd, "x", "other options are kept");
  // Without the hook nothing changes, for a member's commands.
  const asked = { timeout: 600_000 };
  assert.equal(capForegroundTimeout({}, asked), asked);
  assert.equal(capForegroundTimeout({}, undefined), undefined);
});

test("a background command is refused where the hook says so, and a foreground one still runs", async () => {
  const sandbox = createLimitedSandbox({ workingDirectory: process.cwd() }, undefined, { noBackground: true });
  await assert.rejects(() => sandbox.processes!.spawn("echo hi"), new RegExp(NO_BACKGROUND_MESSAGE.slice(0, 30)));
  const result = await sandbox.executeCommand!("echo", ["foreground"]);
  assert.equal(result.exitCode, 0);
  assert.match(result.stdout, /foreground/);
  // A member's sandbox still starts background processes.
  const members = createLimitedSandbox({ workingDirectory: process.cwd() });
  const handle = await members.processes!.spawn("echo hi");
  await handle.wait();
});
