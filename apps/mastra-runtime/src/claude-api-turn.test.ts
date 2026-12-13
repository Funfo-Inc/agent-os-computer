// The API key switch for one message (claude-api-turn.ts): which turns get a
// relay key, and that the sandbox hands it to that turn's commands only.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { claudeApiRelayAgent } from "./claude-api-relay.js";
import {
  CLAUDE_AUTH_ENV,
  CLAUDE_KEY_ENV,
  claudeApiKeyTurnEnv,
  runWithTurnCommandEnv,
  turnUsesClaudeApiKey,
} from "./claude-api-turn.js";
import { createLimitedSandbox } from "./sandbox-exec-limit.js";

const SECRET = "gateway-secret";
const dir = await mkdtemp(join(tmpdir(), "agent-os-claude-api-turn-"));
after(() => rm(dir, { recursive: true, force: true }));

const context = (values: Record<string, unknown>) => ({ get: (key: string) => values[key] });
const ON = { coding_cli: "claude-code", coding_cli_auth: "api-key" };
const CODY = ["claude_code_pull_token", "background_follow_up"];

test("only a message sent with API key on, to an agent that runs Claude Code, gets a relay key", () => {
  const env = claudeApiKeyTurnEnv({ gatewaySecret: SECRET, agentSlug: "cody", toolNames: CODY, requestContext: context(ON) });
  assert.equal(env?.[CLAUDE_AUTH_ENV], "api-key");
  assert.equal(claudeApiRelayAgent([SECRET], env?.[CLAUDE_KEY_ENV] ?? ""), "cody");

  for (const [why, toolNames, values] of [
    ["switch off", CODY, { coding_cli: "claude-code", coding_cli_model: "claude-opus-5-5" }],
    ["no choice at all", CODY, {}],
    ["Codex Ada", ["codex_pull_token"], { coding_cli: "codex", coding_cli_auth: "api-key" }],
    ["not a Claude Code agent", ["task_manage"], ON],
    ["no tools", null, ON],
  ] as const) {
    assert.equal(
      claudeApiKeyTurnEnv({ gatewaySecret: SECRET, agentSlug: "cody", toolNames, requestContext: context(values) }),
      null,
      why,
    );
  }
});

test("the sandbox gives a switched-on turn's commands the relay key, foreground and background, and no other turn's", async () => {
  const box = createLimitedSandbox({ workingDirectory: dir, isolation: "none" });
  const env = claudeApiKeyTurnEnv({ gatewaySecret: SECRET, agentSlug: "cody", toolNames: CODY, requestContext: context(ON) });
  const print = `echo "auth=$${CLAUDE_AUTH_ENV} key=$${CLAUDE_KEY_ENV}"`;

  const on = await runWithTurnCommandEnv(env, async () => {
    assert.equal(turnUsesClaudeApiKey(), true);
    // A command cannot name a key of its own over the turn's.
    const foreground = await box.executeCommand!(print, undefined, { env: { [CLAUDE_KEY_ENV]: "mine" } });
    const handle = await box.processes!.spawn(print, {});
    await handle.wait();
    return { foreground: foreground.stdout.trim(), background: handle.stdout.trim() };
  });
  const expected = `auth=api-key key=${env![CLAUDE_KEY_ENV]}`;
  assert.equal(on.foreground, expected);
  assert.equal(on.background, expected);

  assert.equal(turnUsesClaudeApiKey(), false);
  const off = await box.executeCommand!(print);
  assert.equal(off.stdout.trim(), "auth= key=");
});
