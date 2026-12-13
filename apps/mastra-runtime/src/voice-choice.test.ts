import assert from "node:assert/strict";
import { test } from "node:test";

import {
  VOICE_ID_CONTEXT_KEY,
  VOICE_NAME_CONTEXT_KEY,
  voiceChoice,
  voiceChoiceMessages,
  voiceNameOrNull,
} from "./voice-choice";

const context = (values: Record<string, unknown>) => ({ get: (key: string) => values[key] });

test("a picked voice becomes one note naming it and saying not to ask again", () => {
  const messages = voiceChoiceMessages(
    context({ [VOICE_ID_CONTEXT_KEY]: "21m00Tcm4TlvDq8ikWAM", [VOICE_NAME_CONTEXT_KEY]: "Rachel" }),
  );
  assert.equal(messages.length, 1);
  assert.equal(messages[0]!.role, "user");
  assert.match(messages[0]!.content, /^Voice choice: the sender picked the voice "Rachel" \(voice_id 21m00Tcm4TlvDq8ikWAM\)/);
  assert.match(messages[0]!.content, /leave voiceId out/);
  assert.match(messages[0]!.content, /Don't ask them to choose a voice again/);
  assert.match(messages[0]!.content, /comes from the agent computer, not from the sender/);
});

test("nothing for no pick, or an id that isn't an ElevenLabs id", () => {
  assert.deepEqual(voiceChoiceMessages(context({})), []);
  assert.deepEqual(voiceChoiceMessages(null), []);
  for (const bad of ["", "short", "has space in it", "voice/../../x", 42, "a".repeat(65)]) {
    assert.equal(voiceChoice(context({ [VOICE_ID_CONTEXT_KEY]: bad })), null, String(bad));
  }
});

test("a voice name can't break out of the note", () => {
  assert.equal(voiceNameOrNull('Kenji"\n`rm -rf`<b>'), "Kenji rm -rf b");
  assert.equal(voiceNameOrNull("   "), null);
  assert.equal(voiceNameOrNull("x".repeat(80))?.length, 60);
  const note = voiceChoiceMessages(context({ [VOICE_ID_CONTEXT_KEY]: "abcdefgh12", [VOICE_NAME_CONTEXT_KEY]: 7 }));
  assert.match(note[0]!.content, /picked the voice voice_id abcdefgh12 in/);
});
