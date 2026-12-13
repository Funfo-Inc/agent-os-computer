import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

// One background-process slot, room for several foreground commands. Set
// before the import: the caps are read once at module load. (`node --test`
// runs each file in its own process, so this doesn't leak.)
process.env.MASTRA_SANDBOX_BG_PROCESS_CONCURRENCY = "1";
process.env.MASTRA_SANDBOX_EXEC_CONCURRENCY = "4";
const { createLimitedSandbox } = await import("./sandbox-exec-limit.js");

const dir = await mkdtemp(join(tmpdir(), "agent-os-fg-slots-"));
after(() => rm(dir, { recursive: true, force: true }));

const sandbox = () => createLimitedSandbox({ workingDirectory: dir, isolation: "none" });

test("concurrent foreground commands don't take background-process slots", async () => {
  // Mastra's executeCommand spawns through processes.spawn, so before the fix
  // the 2nd of these was rejected "Background process limit reached (1/1)".
  const box = sandbox();
  const results = await Promise.all([1, 2, 3].map(() => box.executeCommand!("sleep 0.3")));
  assert.deepEqual(
    results.map((result) => result.exitCode),
    [0, 0, 0],
  );
});

test("detached background processes are still capped", async () => {
  const box = sandbox();
  const first = await box.processes!.spawn("sleep 5");
  try {
    await assert.rejects(box.processes!.spawn("sleep 5"), /Background process limit reached/);
    // A foreground command still runs while the only background slot is taken.
    const result = await box.executeCommand!("echo ok");
    assert.equal(result.exitCode, 0);
  } finally {
    await first.kill();
  }
});
