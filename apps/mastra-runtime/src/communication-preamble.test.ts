import assert from "node:assert/strict";
import { test } from "node:test";

import {
  composeSystemPrompt,
  RUNTIME_CHANNEL_COMMUNICATION_INSTRUCTIONS,
  RUNTIME_BACKGROUND_COMMUNICATION_INSTRUCTIONS,
  RUNTIME_COMMUNICATION_INSTRUCTIONS,
  RUNTIME_SHARED_COMMUNICATION_LINES,
} from "./agents.js";

/**
 * The communication preamble is two variants of one thing, and the split is
 * per-surface PACING — never per-surface safety. Nothing else asserts that:
 * the variants are plain arrays, so a rule appended to the one that reads like
 * "the closing rules" reaches web turns only, and every channel turn silently
 * goes without it. Same failure the locale-parity tests guard against for
 * seed copy (AGENTS.md).
 */

test("a channel turn gets the channel preamble, a web turn the web one", () => {
  const web = composeSystemPrompt({
    storedInstructions: "STORED",
    toolSystemPrompts: null,
  });
  const channel = composeSystemPrompt({
    storedInstructions: "STORED",
    toolSystemPrompts: null,
    channelTurn: true,
  });

  assert.ok(web.includes(RUNTIME_COMMUNICATION_INSTRUCTIONS));
  assert.ok(!web.includes(RUNTIME_CHANNEL_COMMUNICATION_INSTRUCTIONS));
  assert.ok(channel.includes(RUNTIME_CHANNEL_COMMUNICATION_INSTRUCTIONS));
  assert.ok(!channel.includes(RUNTIME_COMMUNICATION_INSTRUCTIONS));
  // The stored prompt rides along either way — the variant swaps the preamble,
  // never the agent's own instructions.
  assert.ok(web.includes("STORED") && channel.includes("STORED"));
});

test("both variants carry every shared line", () => {
  for (const line of RUNTIME_SHARED_COMMUNICATION_LINES) {
    assert.ok(
      RUNTIME_COMMUNICATION_INSTRUCTIONS.includes(line),
      `web variant dropped a shared line: ${line.slice(0, 60)}…`,
    );
    assert.ok(
      RUNTIME_CHANNEL_COMMUNICATION_INSTRUCTIONS.includes(line),
      `channel variant dropped a shared line: ${line.slice(0, 60)}…`,
    );
  }
});

test("both variants forbid ending the turn while the task is still in progress", () => {
  // The web preamble asks for progress narration; without this rule a model
  // treats its own progress note as a stopping point on a long batch and the
  // user has to send "continue" (seven such stops on one freee thread,
  // 2026-09-05..08, every one a voluntary `stop`, none a runtime cap). It is
  // about finishing the job, so a channel turn carries it too.
  for (const variant of [
    RUNTIME_COMMUNICATION_INSTRUCTIONS,
    RUNTIME_CHANNEL_COMMUNICATION_INSTRUCTIONS,
  ]) {
    assert.match(variant, /Do not end your turn while the work the user asked for is still in progress/);
    assert.match(variant, /A progress update is not a stopping point/);
  }
});

test("the destructive-tool safety rules are shared, not web-only", () => {
  for (const variant of [
    RUNTIME_COMMUNICATION_INSTRUCTIONS,
    RUNTIME_CHANNEL_COMMUNICATION_INSTRUCTIONS,
  ]) {
    assert.match(variant, /Never parallelize `mastra_workspace_delete`/);
    assert.match(variant, /deletion is irreversible/);
  }
});

test("neither variant claims tool calls are invisible", () => {
  // Only Lark and LINE suppress tool cards; Slack and Teams render a trail on
  // purpose (channels.ts). A blanket claim would be false on half the fleet's
  // channels — and is the kind of thing a model repeats to the user.
  for (const variant of [
    RUNTIME_COMMUNICATION_INSTRUCTIONS,
    RUNTIME_CHANNEL_COMMUNICATION_INSTRUCTIONS,
  ]) {
    assert.doesNotMatch(variant, /tool calls (themselves )?are invisible/i);
  }
});

test("the channel variant never points at the Agent computer context block", () => {
  // Channel turns carry only `channel` in the request context, so `session_id`
  // is absent and that block is never emitted — a rule referencing it would be
  // an instruction the agent cannot follow.
  assert.doesNotMatch(
    RUNTIME_CHANNEL_COMMUNICATION_INSTRUCTIONS,
    /Agent computer context block/,
  );
  assert.match(RUNTIME_COMMUNICATION_INSTRUCTIONS, /Agent computer context block/);
});

test("the channel heads-up points at progress_update, and only on channels", () => {
  // A plain text segment written before a slow tool call is buffered until
  // that step finishes — delivered exactly too late to be a heads-up. The
  // channel preamble must steer the model to the tool that posts immediately
  // (auto-attached to every channel-enabled agent in agents.ts).
  assert.match(RUNTIME_CHANNEL_COMMUNICATION_INSTRUCTIONS, /`progress_update`/);
  // A rough wait in words, never a promised finish time the model can miss.
  assert.match(RUNTIME_CHANNEL_COMMUNICATION_INSTRUCTIONS, /never an exact finish time/);
  // The explicit negative: models over-call available tools, and a wait
  // notice in front of a ten-second answer doubles the turn's notifications —
  // the exact spam this preamble exists to prevent.
  assert.match(RUNTIME_CHANNEL_COMMUNICATION_INSTRUCTIONS, /skip the heads-up entirely/);
  // Web turns stream progress into a visible view; the tool no-ops there and
  // the web preamble must not tell agents to reach for it.
  assert.doesNotMatch(RUNTIME_COMMUNICATION_INSTRUCTIONS, /progress_update/);
});

test("the channel closing rule leaves room for agents that post reports", () => {
  // Collector and digest agents are configured to post a table into the chat;
  // an absolute "not a report" would contradict their own instructions, which
  // follow this preamble in the same prompt.
  assert.match(RUNTIME_CHANNEL_COMMUNICATION_INSTRUCTIONS, /Default to chat-sized/);
  assert.match(
    RUNTIME_CHANNEL_COMMUNICATION_INSTRUCTIONS,
    /your own instructions below define what you post/,
  );
});

/**
 * A channel turn is told not to paste workspace file paths, because a
 * messaging app renders them as dead text. Agents generalized that into "don't
 * send links" and swallowed the `url` a Project write handed back — the thing
 * the reader needed most. The carve-out has to live in the CHANNEL variant
 * (the web one never had the path rule to be confused by), so pin it there.
 */
test("the channel preamble tells an agent to pass on a link a tool gave it", () => {
  assert.match(
    RUNTIME_CHANNEL_COMMUNICATION_INSTRUCTIONS,
    /about file paths, NOT links/,
    "the path rule needs its links carve-out, or a tool-returned url gets withheld",
  );
  assert.match(RUNTIME_CHANNEL_COMMUNICATION_INSTRUCTIONS, /Never withhold a link a tool gave you/);
});


test("background runs deliver progress through the tool, then one complete reply", () => {
  const prompt = composeSystemPrompt({ storedInstructions: "STORED", toolSystemPrompts: null, backgroundTurn: true });
  assert.ok(prompt.includes(RUNTIME_BACKGROUND_COMMUNICATION_INSTRUCTIONS));
  assert.ok(!prompt.includes(RUNTIME_COMMUNICATION_INSTRUCTIONS));
  assert.match(prompt, /`progress_update`/);
  assert.match(prompt, /Skip it for quick requests/);
  assert.match(prompt, /at least 30 seconds apart/);
  for (const line of RUNTIME_SHARED_COMMUNICATION_LINES) assert.ok(prompt.includes(line));
  assert.ok(prompt.includes("STORED"));
  const channel = composeSystemPrompt({ storedInstructions: "", toolSystemPrompts: null, backgroundTurn: true, channelTurn: true });
  assert.ok(channel.includes(RUNTIME_CHANNEL_COMMUNICATION_INSTRUCTIONS));
});
