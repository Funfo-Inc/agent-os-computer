import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { KEEP_EXITED_MS, MAX_PER_SCOPE, carriedProcessCountForTests, carryProcesses, resetCarriedProcessesForTests, type CarriedProcesses } from "./process-carry.js";
import { createLimitedSandbox } from "./sandbox-exec-limit.js";

afterEach(() => resetCarriedProcessesForTests());

type Handle = { pid: string; exitCode?: number; stdout: string; wait: () => Promise<unknown> };
type Processes = {
  spawn: (command: string) => Promise<Handle>;
  get: (pid: string, options?: { release?: boolean }) => Promise<Handle | undefined>;
  list: () => Promise<Array<{ pid: string; running: boolean; exitCode?: number }>>;
  kill: (pid: string) => Promise<boolean>;
  release: (pid: string) => void;
};

/** A real sandbox of one agent's workspace for one person, as workspace.ts builds them. */
function sandboxFor(scope: string) {
  return createLimitedSandbox({ workingDirectory: process.cwd() }, undefined, { processScope: scope }).processes as unknown as Processes;
}

test("a background process started before a rebuild is read from the next sandbox of the same scope", async () => {
  const before = sandboxFor("cody\u0000person:ann");
  const handle = await before.spawn("sleep 0.2; echo audit done");
  // The agents are rebuilt: the same person's next turn gets a new sandbox.
  const after = sandboxFor("cody\u0000person:ann");

  const listed = await after.list();
  assert.deepEqual(listed.map((info) => [String(info.pid), info.running]), [[handle.pid, true]]);

  const running = await after.get(handle.pid);
  assert.equal(running?.pid, handle.pid);
  await running!.wait();

  const read = await after.get(handle.pid);
  assert.match(read!.stdout, /audit done/);
  // Read once after it ended, as in one sandbox: then gone from both.
  assert.equal(await after.get(handle.pid), undefined);
  assert.equal(await before.get(handle.pid), undefined);
  assert.equal(carriedProcessCountForTests("cody\u0000person:ann"), 0);
});

test("another person's or another agent's sandbox never reaches the process", async () => {
  const ann = sandboxFor("cody\u0000person:ann");
  const handle = await ann.spawn("sleep 5");
  try {
    for (const other of [sandboxFor("cody\u0000person:bob"), sandboxFor("ada\u0000person:ann")]) {
      assert.equal(await other.get(handle.pid), undefined);
      assert.deepEqual(await other.list(), []);
      assert.equal(await other.kill(handle.pid), false);
    }
  } finally {
    await ann.kill(handle.pid);
  }
});

test("the next sandbox stops a process the earlier one started", async () => {
  const before = sandboxFor("cody\u0000conversation:c1");
  const handle = await before.spawn("sleep 30");
  const after = sandboxFor("cody\u0000conversation:c1");
  assert.equal(await after.kill(handle.pid), true);
  assert.notEqual(handle.exitCode, undefined);
  assert.equal(await after.get(handle.pid), undefined);
  assert.equal(await before.get(handle.pid), undefined);
});

test("a read that leaves the process keeps it for later, in every sandbox", async () => {
  const before = sandboxFor("cody\u0000person:ann");
  const handle = await before.spawn("echo kept");
  await handle.wait();
  const after = sandboxFor("cody\u0000person:ann");
  assert.match((await after.get(handle.pid, { release: false }))!.stdout, /kept/);
  assert.match((await before.get(handle.pid, { release: false }))!.stdout, /kept/);
  // The sandbox that started it takes it: the others no longer find it.
  assert.ok(await before.get(handle.pid));
  assert.equal(await after.get(handle.pid), undefined);
});

test("a sandbox without a scope keeps its processes to itself", async () => {
  const plain = createLimitedSandbox({ workingDirectory: process.cwd() }).processes as unknown as Processes;
  const handle = await plain.spawn("echo alone");
  await handle.wait();
  assert.deepEqual(await sandboxFor("all").list(), []);
  assert.ok(await plain.get(handle.pid));
});

/** A process manager like Mastra's, with no real processes. */
function fakeManager(): CarriedProcesses & { tracked: Map<string, Handle>; released: string[]; start: () => Handle & { exit: () => void } } {
  const tracked = new Map<string, Handle>();
  const released: string[] = [];
  let next = 100;
  const manager = {
    tracked,
    released,
    start() {
      let exit = () => {};
      const done = new Promise<void>((resolve) => (exit = resolve));
      const handle = { pid: String(next++), stdout: "", exitCode: undefined as number | undefined, wait: () => done.then(() => ({})), exit: () => {
        handle.exitCode = 0;
        exit();
      } };
      return handle;
    },
    spawn: async () => {
      const handle = manager.start();
      tracked.set(handle.pid, handle);
      return handle;
    },
    get: async (pid: string, options?: { release?: boolean }) => {
      const handle = tracked.get(pid);
      if (handle?.exitCode !== undefined && options?.release !== false) tracked.delete(pid);
      return handle;
    },
    list: async () => [...tracked.values()].map((handle) => ({ pid: handle.pid, running: handle.exitCode === undefined })),
    kill: async (pid: string) => tracked.delete(pid),
    release: (pid: string) => {
      released.push(pid);
      tracked.delete(pid);
    },
  };
  return manager as never;
}

test("a finished process nobody reads is dropped after a while, and the sandbox that started it lets go of it", async () => {
  let clock = 1_000;
  resetCarriedProcessesForTests(() => clock);
  const before = fakeManager();
  carryProcesses(before, "scope");
  const handle = (await before.spawn()) as Handle & { exit: () => void };
  handle.exit();
  await new Promise((resolve) => setImmediate(resolve));
  const after = fakeManager();
  carryProcesses(after, "scope");
  assert.equal((await after.list()).length, 1);
  clock += KEEP_EXITED_MS + 1;
  assert.deepEqual(await after.list(), []);
  assert.deepEqual(before.released, [handle.pid]);
});

test("one scope keeps at most MAX_PER_SCOPE processes, finished ones going first", async () => {
  const manager = fakeManager();
  carryProcesses(manager, "busy");
  const first = (await manager.spawn()) as Handle & { exit: () => void };
  first.exit();
  await new Promise((resolve) => setImmediate(resolve));
  for (let index = 0; index < MAX_PER_SCOPE; index += 1) await manager.spawn();
  assert.equal(carriedProcessCountForTests("busy"), MAX_PER_SCOPE);
  assert.deepEqual(manager.released, [first.pid]);
});
