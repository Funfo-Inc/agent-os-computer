import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { createLimitedSandbox } from "./sandbox-exec-limit.js";

const dir = await mkdtemp(join(tmpdir(), "agent-os-before-command-"));
after(() => rm(dir, { recursive: true, force: true }));

test("a foreground command waits for beforeCommand, which sees the full line", async () => {
  const seen: string[] = [];
  let ready = false;
  const box = createLimitedSandbox({ workingDirectory: dir, isolation: "none" }, undefined, {
    beforeCommand: async (command) => {
      seen.push(command);
      await new Promise((resolve) => setTimeout(resolve, 50));
      ready = true;
    },
  });
  const result = await box.executeCommand!("echo", ["hi"]);
  assert.deepEqual(seen, ["echo hi"]);
  assert.ok(ready);
  assert.equal(result.stdout.trim(), "hi");
});

test("a failing beforeCommand never stops the command", async () => {
  const box = createLimitedSandbox({ workingDirectory: dir, isolation: "none" }, undefined, {
    beforeCommand: () => {
      throw new Error("mint failed");
    },
  });
  const result = await box.executeCommand!("echo ok");
  assert.equal(result.exitCode, 0);
  assert.equal(result.stdout.trim(), "ok");
});
