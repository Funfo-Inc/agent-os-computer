import assert from "node:assert/strict";
import { test } from "node:test";

import { forbiddenSubagentSlugs, runnableSubagentSlugs } from "./subagent-access";

// The loophole this closes: agent config is workspace-readable, so anyone who
// may edit an agent could otherwise attach a teammate's private agent as a
// subagent and read through the delegation tool.
test("adding an agent the caller can't run is refused", () => {
  const denied = forbiddenSubagentSlugs({
    requested: ["mine", "theirs"],
    current: ["mine"],
    runnable: new Set(["mine"]),
  });
  assert.deepEqual(denied, ["theirs"]);
});

test("runnable agents pass", () => {
  const denied = forbiddenSubagentSlugs({
    requested: ["mine", "shared"],
    current: [],
    runnable: new Set(["mine", "shared"]),
  });
  assert.deepEqual(denied, []);
});

// An inherited roster must stay saveable, or every unrelated edit to a shared
// agent (the Subagents tab echoes the full list back on each toggle) would
// dead-end on a pick the current editor can't run.
test("a restricted slug already saved is grandfathered", () => {
  const denied = forbiddenSubagentSlugs({
    requested: ["theirs", "mine"],
    current: ["theirs"],
    runnable: new Set(["mine"]),
  });
  assert.deepEqual(denied, []);
});

test("removing a restricted slug is allowed; re-adding it is not", () => {
  const runnable = new Set(["mine"]);
  assert.deepEqual(
    forbiddenSubagentSlugs({ requested: ["mine"], current: ["theirs", "mine"], runnable }),
    [],
  );
  assert.deepEqual(
    forbiddenSubagentSlugs({ requested: ["mine", "theirs"], current: ["mine"], runnable }),
    ["theirs"],
  );
});

// A just-created agent has no control-plane row until the next mirror, so run
// access can't be decided for it — the runtime still rejects slugs that don't exist.
test("slugs with no control-plane row are not this rule's call", () => {
  const denied = forbiddenSubagentSlugs({
    requested: ["just-created", "theirs"],
    current: [],
    runnable: new Set(),
    unknown: new Set(["just-created"]),
  });
  assert.deepEqual(denied, ["theirs"]);
});

// Clones copy the roster by REFERENCE — each slug resolves to the live agent
// in the runtime — so a copied delegation to someone else's private agent runs
// the original. The copy keeps only what its new owner may run.
test("a copied roster keeps only what the new owner can run", () => {
  const kept = runnableSubagentSlugs({
    requested: ["shared", "theirs", "mine"],
    runnable: new Set(["shared", "mine"]),
  });
  assert.deepEqual(kept, ["shared", "mine"]);
});

test("a copied roster keeps order and undecidable slugs", () => {
  const kept = runnableSubagentSlugs({
    requested: ["draft-only", "theirs", "shared"],
    runnable: new Set(["shared"]),
    unknown: new Set(["draft-only"]),
  });
  assert.deepEqual(kept, ["draft-only", "shared"]);
});

test("a duplicated forbidden slug is reported once", () => {
  const denied = forbiddenSubagentSlugs({
    requested: ["theirs", "theirs"],
    current: [],
    runnable: new Set(),
  });
  assert.deepEqual(denied, ["theirs"]);
});
