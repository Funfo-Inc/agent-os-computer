import assert from "node:assert/strict";
import { test } from "node:test";

import {
  CODING_CLI_CHOICE_LABEL,
  codingCliChoice,
  codingCliChoiceMessages,
  codingCliContextEntries,
  codingCliFlags,
  codingCliUsesApiKey,
} from "./coding-cli-choice.js";

const context = (values: Record<string, unknown>) => ({ get: (key: string) => values[key] });

test("a Claude Code pick becomes one note with the flags for every `claude` command of this message", () => {
  const messages = codingCliChoiceMessages(
    context({ coding_cli: "claude-code", coding_cli_model: "claude-opus-5-5", coding_cli_effort: "high" }),
  );
  assert.equal(messages.length, 1);
  assert.equal(messages[0]?.role, "user");
  const note = messages[0]!.content;
  assert.ok(note.startsWith(`${CODING_CLI_CHOICE_LABEL}: `));
  assert.match(note, /model claude-opus-5-5 and reasoning effort high for Claude Code/);
  assert.match(note, /Add `--model claude-opus-5-5 --effort high` to every `claude` command/);
  assert.match(note, /not from the sender/);
});

test("a Codex pick puts its flags right after `codex exec`", () => {
  const choice = codingCliChoice(context({ coding_cli: "codex", coding_cli_model: "gpt-6.1-sol", coding_cli_effort: "ultra" }));
  assert.deepEqual(choice, { cli: "codex", model: "gpt-6.1-sol", effort: "ultra", apiKey: false });
  assert.equal(codingCliFlags(choice!), '-m gpt-6.1-sol -c model_reasoning_effort="ultra"');
  assert.match(codingCliChoiceMessages(context({ coding_cli: "codex", coding_cli_effort: "low" }))[0]!.content, /right after `codex exec`/);
});

test("only what was picked is named: a model alone, or an effort alone", () => {
  assert.equal(codingCliFlags({ cli: "claude-code", model: "claude-haiku-5-5", effort: null, apiKey: false }), "--model claude-haiku-5-5");
  assert.equal(codingCliFlags({ cli: "codex", model: null, effort: "medium", apiKey: false }), '-c model_reasoning_effort="medium"');
  const note = codingCliChoiceMessages(context({ coding_cli: "claude-code", coding_cli_effort: "max" }))[0]!.content;
  assert.match(note, /picked reasoning effort max for Claude Code/);
  assert.doesNotMatch(note, /--model/);
});

test("nothing unchecked reaches the note", () => {
  // No pick, or no CLI named: no note.
  assert.deepEqual(codingCliChoiceMessages(context({})), []);
  assert.deepEqual(codingCliChoiceMessages(context({ coding_cli_model: "claude-opus-5-5" })), []);
  assert.deepEqual(codingCliChoiceMessages(context({ coding_cli: "gemini", coding_cli_model: "x" })), []);
  // An effort the CLI doesn't take, or a model that isn't a plain name, is dropped.
  assert.equal(codingCliChoice(context({ coding_cli: "claude-code", coding_cli_effort: "ultra" })), null);
  assert.equal(
    codingCliChoice(context({ coding_cli: "claude-code", coding_cli_model: "opus; rm -rf ~", coding_cli_effort: "low" }))?.model,
    null,
  );
  assert.equal(codingCliChoice(context({ coding_cli: "codex", coding_cli_model: "gpt `x`" })), null);
  assert.deepEqual(codingCliChoiceMessages(null), []);
});

test("API key on: a note that the message runs on the agent computer's key, with or without a model", () => {
  const alone = codingCliChoiceMessages(context({ coding_cli: "claude-code", coding_cli_auth: "api-key" }));
  assert.equal(alone.length, 1);
  assert.match(alone[0]!.content, /^Coding tool choice: the sender turned on API key: the `claude` commands you start for this message run on this agent computer's Anthropic API key/);
  assert.match(alone[0]!.content, /never set ANTHROPIC_API_KEY or ANTHROPIC_BASE_URL yourself/);
  assert.doesNotMatch(alone[0]!.content, /--model/);

  const both = codingCliChoiceMessages(
    context({ coding_cli: "claude-code", coding_cli_model: "claude-opus-5-5", coding_cli_auth: "api-key" }),
  )[0]!.content;
  assert.match(both, /Add `--model claude-opus-5-5` to every `claude` command/);
  assert.match(both, /The sender also turned on API key/);
  assert.ok(codingCliUsesApiKey(context({ coding_cli: "claude-code", coding_cli_auth: "api-key" })));
});

test("API key is Claude Code's only, and only the one value turns it on", () => {
  assert.equal(codingCliUsesApiKey(context({ coding_cli: "codex", coding_cli_auth: "api-key" })), false);
  assert.deepEqual(codingCliChoiceMessages(context({ coding_cli: "codex", coding_cli_auth: "api-key" })), []);
  assert.equal(codingCliUsesApiKey(context({ coding_cli: "claude-code", coding_cli_auth: "yes" })), false);
  assert.equal(codingCliUsesApiKey(context({ coding_cli_auth: "api-key" })), false);
  assert.equal(codingCliUsesApiKey(null), false);
});

test("a follow-up turn carries on only what the choice accepts", () => {
  assert.deepEqual(
    codingCliContextEntries(
      context({ coding_cli: "claude-code", coding_cli_model: "claude-opus-5-5", coding_cli_effort: "ultra", coding_cli_auth: "api-key", other: "x" }),
    ),
    { coding_cli: "claude-code", coding_cli_model: "claude-opus-5-5", coding_cli_auth: "api-key" },
  );
  assert.equal(codingCliContextEntries(context({ coding_cli: "codex" })), null);
  assert.equal(codingCliContextEntries(undefined), null);
});
