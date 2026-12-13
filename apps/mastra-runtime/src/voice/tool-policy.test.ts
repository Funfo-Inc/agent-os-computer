import assert from "node:assert/strict";
import { test } from "node:test";

import {
  isBlockedForVoice,
  selectVoiceTools,
  withheldToolsInstruction,
} from "./tool-policy";

// This policy is the ONLY thing standing between a realtime voice session and
// an ungated tool call — the streaming pipeline that normally suspends on
// `requireApproval` does not run on this lane. So these tests are about failing
// closed, not about tidy filtering.

const ok = { description: "fine", execute: () => Promise.resolve("ok") };

test("a requireApproval tool never reaches a voice session", () => {
  const { allowed, withheld } = selectVoiceTools({
    read_file: ok,
    delete_file: { ...ok, requireApproval: true },
  });
  assert.deepEqual(Object.keys(allowed), ["read_file"]);
  assert.deepEqual(withheld, ["delete_file"]);
});

test("a CONDITIONAL approval gate is withheld too — we cannot evaluate it here", () => {
  // core allows `requireApproval: async ({ isDryRun }) => !isDryRun`. Whether
  // this particular call needs approval is unknowable without the arguments,
  // and "sometimes" is not safe on a lane that can never approve.
  const { allowed, withheld } = selectVoiceTools({
    risky: { ...ok, requireApproval: () => true },
  });
  assert.deepEqual(Object.keys(allowed), []);
  assert.deepEqual(withheld, ["risky"]);
});

test("requireApproval: false is honoured rather than treated as a declaration", () => {
  const { allowed } = selectVoiceTools({ safe: { ...ok, requireApproval: false } });
  assert.deepEqual(Object.keys(allowed), ["safe"]);
});

test("externally visible writes are blocked — a misheard word must not mail a customer", () => {
  for (const id of ["send_email", "line_notify", "freee_receipt_upload", "gbp_reply_review"]) {
    assert.equal(isBlockedForVoice(id, ok), true, id);
  }
});

test("suspend/resume tools are blocked — nothing on a call can resolve them", () => {
  for (const id of ["ask_user", "lark_auth_confirm", "request_connection", "request_channel"]) {
    assert.equal(isBlockedForVoice(id, ok), true, id);
  }
});

test("channel reaction tools are blocked — they act on a chat thread a call does not have", () => {
  for (const id of ["add_reaction", "remove_reaction"]) {
    assert.equal(isBlockedForVoice(id, ok), true, id);
  }
});

test("a suspend-capable tool is withheld even under an unknown id", () => {
  // Execution-time conversion stamps `hasSuspendSchema`; suspension waits for
  // a resume no caller can deliver. `false` (the stamp on ordinary tools) must
  // NOT trip it, or the entire roster disappears.
  const { allowed, withheld } = selectVoiceTools({
    suspendy: { ...ok, hasSuspendSchema: true },
    fine: { ...ok, hasSuspendSchema: false },
  });
  assert.deepEqual(Object.keys(allowed), ["fine"]);
  assert.deepEqual(withheld, ["suspendy"]);
});

test("a tool with no execute is dropped rather than offered", () => {
  // The model would emit a function call we could never answer, and the call
  // would sit in silence waiting for a result that never comes.
  const { allowed, withheld } = selectVoiceTools({
    broken: { description: "no execute" },
    fine: ok,
  });
  assert.deepEqual(Object.keys(allowed), ["fine"]);
  assert.deepEqual(withheld, ["broken"]);
});

test("ordinary read-only tools still get through — the policy is not a blanket ban", () => {
  const { allowed, withheld } = selectVoiceTools({
    read_file: ok,
    web_search: ok,
    project_get: ok,
  });
  assert.deepEqual(Object.keys(allowed).sort(), ["project_get", "read_file", "web_search"]);
  assert.deepEqual(withheld, []);
});

test("an empty or missing roster is not an error", () => {
  assert.deepEqual(selectVoiceTools(undefined), { allowed: {}, withheld: [] });
  assert.deepEqual(selectVoiceTools({}), { allowed: {}, withheld: [] });
});

test("the model is told what is missing, so it does not invent success", () => {
  const text = withheldToolsInstruction(["delete_file", "send_email"]);
  assert.match(text, /delete_file, send_email/);
  assert.match(text, /Never claim you have done it/);
  // Nothing withheld → nothing appended, so an unrestricted agent's prompt is
  // untouched.
  assert.equal(withheldToolsInstruction([]), "");
});
