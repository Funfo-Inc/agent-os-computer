import assert from "node:assert/strict";
import { test } from "node:test";

// The agent computer's side of the contract. Read across the package boundary:
// that file is dependency-free precisely so this import works in the root CI
// job, which never installs the runtime's node_modules (see model-lanes.test.ts).
import {
  CODING_CLI_API_KEY_AUTH as RUNTIME_API_KEY_AUTH,
  CODING_CLI_AUTH_CONTEXT_KEY as RUNTIME_AUTH_KEY,
  CODING_CLI_CONTEXT_KEY as RUNTIME_CLI_KEY,
  CODING_CLI_EFFORTS as RUNTIME_EFFORTS,
  CODING_CLI_EFFORT_CONTEXT_KEY as RUNTIME_EFFORT_KEY,
  CODING_CLI_MODEL_CONTEXT_KEY as RUNTIME_MODEL_KEY,
  codingCliChoice,
} from "../../../apps/mastra-runtime/src/coding-cli-choice";
import {
  CODING_CLI_API_KEY_AUTH,
  CODING_CLI_AUTH_CONTEXT_KEY,
  CODING_CLI_CONTEXT_KEY,
  CODING_CLI_EFFORTS,
  CODING_CLI_EFFORT_CONTEXT_KEY,
  CODING_CLI_EFFORT_LABELS,
  CODING_CLI_EFFORT_LEVELS,
  CODING_CLI_MODEL_CONTEXT_KEY,
  codingCliEffortsFor,
  codingCliOptionsStorageKey,
  codingCliPickerForAgent,
  drivesCodingCli,
  codingCliRequestContext,
  codingCliRequestContextFromEntries,
  parseCodingCliOptions,
} from "./coding-cli-options";

const CODY = { tool_names: ["claude_code_pull_token", "github_pull_token", "task_manage"] };
const ADA = { tool_names: ["codex_pull_token", "github_pull_token"] };

test("the picker and the agent computer agree on effort levels and request-context keys", () => {
  assert.deepEqual(
    Object.fromEntries(Object.entries(CODING_CLI_EFFORTS).map(([cli, efforts]) => [cli, [...efforts]])),
    Object.fromEntries(Object.entries(RUNTIME_EFFORTS).map(([cli, efforts]) => [cli, [...efforts]])),
  );
  // Every level some CLI takes has a label, and nothing else does.
  assert.deepEqual([...new Set(Object.values(CODING_CLI_EFFORTS).flat())].sort(), [...CODING_CLI_EFFORT_LEVELS].sort());
  assert.deepEqual(Object.keys(CODING_CLI_EFFORT_LABELS), [...CODING_CLI_EFFORT_LEVELS]);
  assert.equal(CODING_CLI_CONTEXT_KEY, RUNTIME_CLI_KEY);
  assert.equal(CODING_CLI_MODEL_CONTEXT_KEY, RUNTIME_MODEL_KEY);
  assert.equal(CODING_CLI_EFFORT_CONTEXT_KEY, RUNTIME_EFFORT_KEY);
  assert.equal(CODING_CLI_AUTH_CONTEXT_KEY, RUNTIME_AUTH_KEY);
  assert.equal(CODING_CLI_API_KEY_AUTH, RUNTIME_API_KEY_AUTH);
});

test("the picker follows the CLI an agent drives, by its tools", () => {
  assert.equal(codingCliPickerForAgent(CODY)?.cli, "claude-code");
  assert.equal(codingCliPickerForAgent(ADA)?.cli, "codex");
  assert.equal(codingCliPickerForAgent({ tool_names: ["github_pull_token"] }), null);
  assert.equal(codingCliPickerForAgent({ tool_names: null }), null);
  assert.equal(codingCliPickerForAgent(null), null);
  // Both: nothing says which CLI a message is for.
  assert.equal(codingCliPickerForAgent({ tool_names: ["claude_code_pull_token", "codex_pull_token"] }), null);
});

test("an agent drives a coding CLI when it holds either tool, which is what gives its chat a Terminal", () => {
  assert.equal(drivesCodingCli(CODY), true);
  assert.equal(drivesCodingCli(ADA), true);
  // Both is still a coding agent, though no picker can say which a message is for.
  assert.equal(drivesCodingCli({ tool_names: ["claude_code_pull_token", "codex_pull_token"] }), true);
  // An agent that browses, or connects to GitHub, is not one.
  assert.equal(drivesCodingCli({ tool_names: ["browser_goto", "browser_snapshot", "github_pull_token"] }), false);
  assert.equal(drivesCodingCli({ tool_names: null }), false);
  assert.equal(drivesCodingCli(null), false);
});

test("every listed model names its version, and Luna has no Ultra", () => {
  for (const agent of [CODY, ADA]) {
    const picker = codingCliPickerForAgent(agent)!;
    for (const model of picker.models) {
      // A plain name with a version in it (`claude-opus-5-5`, `gpt-6.1-sol`), never a bare alias.
      assert.match(model.id, /^[a-z][a-z0-9.-]*-\d[a-z0-9.-]*$/, model.id);
      assert.match(model.label, /\d/, model.label);
    }
  }
  const codex = codingCliPickerForAgent(ADA)!;
  assert.deepEqual([...codingCliEffortsFor(codex, "gpt-6-luna")], ["low", "medium", "high", "xhigh", "max"]);
  assert.deepEqual([...codingCliEffortsFor(codex, undefined)], [...CODING_CLI_EFFORTS.codex]);
});

test("only what the agent's own CLI lists survives a request or browser storage", () => {
  const claude = codingCliPickerForAgent(CODY)!;
  assert.deepEqual(parseCodingCliOptions({ model: "claude-opus-5-5", effort: "max" }, claude), {
    model: "claude-opus-5-5",
    effort: "max",
  });
  // A Codex model on a Claude Code agent, an effort Claude Code doesn't take, junk.
  assert.deepEqual(parseCodingCliOptions({ model: "gpt-6.1-sol", effort: "ultra" }, claude), {});
  assert.deepEqual(parseCodingCliOptions("opus", claude), {});
  assert.deepEqual(parseCodingCliOptions(["claude-opus-5-5"], claude), {});
  // Luna with Ultra keeps the model and drops the level.
  const codex = codingCliPickerForAgent(ADA)!;
  assert.deepEqual(parseCodingCliOptions({ model: "gpt-6-luna", effort: "ultra" }, codex), { model: "gpt-6-luna" });
});

test("the chat request carries the CLI with the pick, and nothing at all otherwise", () => {
  assert.deepEqual(codingCliRequestContext(CODY, { model: "claude-sonnet-5-5", effort: "low" }), {
    coding_cli: "claude-code",
    coding_cli_model: "claude-sonnet-5-5",
    coding_cli_effort: "low",
  });
  assert.deepEqual(codingCliRequestContext(ADA, { effort: "ultra" }), { coding_cli: "codex", coding_cli_effort: "ultra" });
  assert.deepEqual(codingCliRequestContext(ADA, {}), {});
  assert.deepEqual(codingCliRequestContext(ADA, undefined), {});
  // An agent that drives no coding CLI never gets a note, whatever is sent.
  assert.deepEqual(codingCliRequestContext({ tool_names: ["task_manage"] }, { model: "claude-opus-5-5" }), {});
});

test("what the chat route sends is what the agent computer reads", () => {
  const values = codingCliRequestContext(ADA, { model: "gpt-6.1-terra", effort: "high" });
  assert.deepEqual(codingCliChoice({ get: (key) => values[key] }), { cli: "codex", model: "gpt-6.1-terra", effort: "high", apiKey: false });
  const apiKey = codingCliRequestContext(CODY, { auth: "api-key" });
  assert.deepEqual(codingCliChoice({ get: (key) => apiKey[key] }), { cli: "claude-code", model: null, effort: null, apiKey: true });
});

test("API key is Claude Code's switch alone, and is a choice by itself", () => {
  assert.deepEqual(codingCliRequestContext(CODY, { auth: "api-key" }), { coding_cli: "claude-code", coding_cli_auth: "api-key" });
  assert.deepEqual(codingCliRequestContext(CODY, { model: "claude-opus-5-5", auth: "api-key" }), {
    coding_cli: "claude-code",
    coding_cli_model: "claude-opus-5-5",
    coding_cli_auth: "api-key",
  });
  assert.deepEqual(codingCliRequestContext(CODY, { auth: "yes" }), {});
  assert.deepEqual(codingCliRequestContext(ADA, { auth: "api-key" }), {});
  assert.equal(codingCliPickerForAgent(CODY)?.apiKey, true);
  assert.equal(codingCliPickerForAgent(ADA)?.apiKey, false);
});

test("a follow-up turn gets back only what its picker accepts", () => {
  assert.deepEqual(
    codingCliRequestContextFromEntries({
      coding_cli: "claude-code",
      coding_cli_model: "claude-opus-5-5",
      coding_cli_effort: "ultra",
      coding_cli_auth: "api-key",
      user_id: "someone-else",
    }),
    { coding_cli: "claude-code", coding_cli_model: "claude-opus-5-5", coding_cli_auth: "api-key" },
  );
  assert.deepEqual(codingCliRequestContextFromEntries({ coding_cli: "codex", coding_cli_auth: "api-key" }), {});
  assert.deepEqual(codingCliRequestContextFromEntries({ coding_cli: "gemini", coding_cli_model: "x" }), {});
  assert.deepEqual(codingCliRequestContextFromEntries(null), {});
  assert.deepEqual(codingCliRequestContextFromEntries(["coding_cli"]), {});
});

test("the browser keeps one choice per agent computer and agent", () => {
  assert.equal(codingCliOptionsStorageKey("acme-dev", "codex-ada"), "agent-os:coding-cli-options:acme-dev:codex-ada");
  assert.equal(codingCliOptionsStorageKey(null, "codex-ada"), "agent-os:coding-cli-options::codex-ada");
});
