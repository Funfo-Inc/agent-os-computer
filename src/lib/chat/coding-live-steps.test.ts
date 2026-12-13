import assert from "node:assert/strict";
import { test } from "node:test";

import { commandLiveSteps, commandWentToBackground, withoutLiveStepsLine } from "./coding-live-steps";

const id = "5b0f3c1e-2a4d-4e8f-9c7a-1d2e3f4a5b6c";
const moved = `Claude Code is still running after 30 seconds, so it goes on in the background (PID 41).\nEnd your turn now.\n[live steps: claude ${id}]`;

test("a command's result names the run whose steps the chat shows, as text or as a JSON string", () => {
  assert.deepEqual(commandLiveSteps(moved), { id, cli: "claude" });
  assert.deepEqual(commandLiveSteps(JSON.stringify(moved)), { id, cli: "claude" });
  assert.deepEqual(commandLiveSteps(`{"type":"result"}\n[live steps: codex ${id.toUpperCase()}]\n`), { id, cli: "codex" });
  assert.equal(commandLiveSteps("npm test passed"), null);
  assert.equal(commandLiveSteps("[live steps: claude not-an-id]"), null);
});

test("the person reads the result without the line meant for the chat", () => {
  assert.equal(
    withoutLiveStepsLine(moved),
    "Claude Code is still running after 30 seconds, so it goes on in the background (PID 41).\nEnd your turn now.",
  );
  assert.equal(withoutLiveStepsLine(`{"type":"result"}\n[live steps: codex ${id}]\n`), `{"type":"result"}\n`);
  assert.equal(
    JSON.parse(withoutLiveStepsLine(JSON.stringify(moved))),
    "Claude Code is still running after 30 seconds, so it goes on in the background (PID 41).\nEnd your turn now.",
  );
  assert.equal(withoutLiveStepsLine("npm test passed"), "npm test passed");
});

test("a command's result says whether its run went on in the background or ended within the turn", () => {
  assert.equal(commandWentToBackground(moved), true);
  assert.equal(commandWentToBackground(JSON.stringify(moved)), true);
  assert.equal(commandWentToBackground(`Codex is still running after 30 seconds, so it goes on in the background (PID 7). No time limit stops it.`), true);
  assert.equal(commandWentToBackground(`{"type":"result","result":"done"}\n[live steps: claude ${id}]\n`), false);
});
