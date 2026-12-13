import assert from "node:assert/strict";
import { test } from "node:test";

// The agent computer's side of the pick. That file is dependency-free precisely
// so this import works in the root CI job, which doesn't install the runtime's
// node_modules.
import * as runtime from "../../../apps/mastra-runtime/src/voice-choice";
import {
  VOICE_ID_CONTEXT_KEY,
  VOICE_NAME_CONTEXT_KEY,
  agentVoicesScripts,
  parseVoicePick,
  voiceChoiceRequestContext,
  voiceIdOrNull,
  voiceNameOrNull,
  voicePickStorageKey,
} from "./voice-choice";

const kai = { tool_names: ["voice_generate", "voice_list"] };

test("the control plane writes the keys the agent computer reads, checked the same way", () => {
  assert.equal(VOICE_ID_CONTEXT_KEY, runtime.VOICE_ID_CONTEXT_KEY);
  assert.equal(VOICE_NAME_CONTEXT_KEY, runtime.VOICE_NAME_CONTEXT_KEY);
  for (const id of ["21m00Tcm4TlvDq8ikWAM", "short", "a b c d e f g h", "../../etc", "a".repeat(64), "a".repeat(65), 5]) {
    assert.equal(voiceIdOrNull(id), runtime.voiceIdOrNull(id), String(id));
  }
  for (const name of ['Kenji"\n`x`<b>', "  ", "x".repeat(80), "日本語の声", null]) {
    assert.equal(voiceNameOrNull(name), runtime.voiceNameOrNull(name), String(name));
  }
  // What the route sets is what the note reads back.
  const context = voiceChoiceRequestContext(kai, { id: "21m00Tcm4TlvDq8ikWAM", name: "Rachel" });
  assert.deepEqual(runtime.voiceChoice({ get: (key: string) => context[key] }), { id: "21m00Tcm4TlvDq8ikWAM", name: "Rachel" });
});

test("only an agent that voices scripts gets the pick, and only a checked one", () => {
  assert.equal(agentVoicesScripts(kai), true);
  assert.equal(agentVoicesScripts({ tool_names: ["transcribe_meeting"] }), false);
  assert.equal(agentVoicesScripts(null), false);
  assert.deepEqual(voiceChoiceRequestContext({ tool_names: ["video_edit"] }, { id: "21m00Tcm4TlvDq8ikWAM", name: "R" }), {});
  assert.deepEqual(voiceChoiceRequestContext(kai, { id: "bad id", name: "R" }), {});
  assert.deepEqual(voiceChoiceRequestContext(kai, undefined), {});
  assert.deepEqual(voiceChoiceRequestContext(kai, { id: "21m00Tcm4TlvDq8ikWAM", name: "\n" }), {
    voice_id: "21m00Tcm4TlvDq8ikWAM",
    voice_name: "21m00Tcm4TlvDq8ikWAM",
  });
});

test("a stored pick survives only in its own shape", () => {
  assert.deepEqual(parseVoicePick({ id: "abcdefgh12", name: "Kenji" }), { id: "abcdefgh12", name: "Kenji" });
  assert.equal(parseVoicePick(["abcdefgh12"]), null);
  assert.equal(parseVoicePick("abcdefgh12"), null);
  assert.equal(voicePickStorageKey("acme-hq", "voice"), "agent-os:voice-pick:acme-hq:voice");
});
