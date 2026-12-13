import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { describe, it } from "node:test";

// `run-interrupted` is marked `server-only`, which throws on import under
// `node --test`. Stub the guard the way the repo's other server-module tests
// do (see feed/access.test.ts), then pull the module in dynamically.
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

async function load(): Promise<typeof import("./run-interrupted")> {
  return await import("./run-interrupted");
}

/**
 * The exact string the runtime writes today. If a runtime change ever reworded
 * the leading clause, this test is the thing that should fail — the match is a
 * cross-plane contract, not an implementation detail of either side.
 */
const RUNTIME_TEXT = "runtime restarted before run completed (fail-fast crash recovery)";

describe("isRuntimeCrashError", () => {
  it("matches the string the runtime's boot recovery actually writes", async () => {
    const { isRuntimeCrashError } = await load();
    assert.equal(isRuntimeCrashError(RUNTIME_TEXT), true);
  });

  it("still matches if the trailing parenthetical is reworded", async () => {
    const { isRuntimeCrashError } = await load();
    assert.equal(
      isRuntimeCrashError("runtime restarted before run completed (crash recovery)"),
      true,
    );
    assert.equal(isRuntimeCrashError("Runtime restarted before run completed"), true);
  });

  it("ignores ordinary run failures, which the agent already reported itself", async () => {
    const { isRuntimeCrashError } = await load();
    for (const other of [
      "context_length_exceeded",
      "Error: tool `browser_click` failed: element not found",
      "OpenAI API returned 503",
      "cancelled by user",
      // Near-misses: a restart that did NOT kill a run must not notify.
      "runtime restarted",
      "runtime is restarting",
    ]) {
      assert.equal(isRuntimeCrashError(other), false, other);
    }
  });

  it("treats absent errors as not-a-crash", async () => {
    const { isRuntimeCrashError } = await load();
    assert.equal(isRuntimeCrashError(null), false);
    assert.equal(isRuntimeCrashError(undefined), false);
    assert.equal(isRuntimeCrashError(""), false);
  });

  it("exposes the kind the migration's check constraint allows", async () => {
    const { RUN_INTERRUPTED_KIND } = await load();
    assert.equal(RUN_INTERRUPTED_KIND, "agent_run_interrupted");
  });
});
