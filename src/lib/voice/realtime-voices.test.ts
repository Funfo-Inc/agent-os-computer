import assert from "node:assert/strict";
import { test } from "node:test";

// Import the runtime's dependency-free voices module, NOT realtime-session:
// that file pulls the runtime's own node_modules (`ai`, `openai`), which the
// root CI job never installs — importing it here fails CI with
// MODULE_NOT_FOUND while passing on any machine that has run the runtime's
// `npm ci`. Same boundary rule as the voice-token parity test.
import {
  DEFAULT_REALTIME_VOICE as RUNTIME_DEFAULT,
  REALTIME_VOICES as RUNTIME_VOICES,
} from "../../../apps/mastra-runtime/src/voice/voices";
import { DEFAULT_REALTIME_VOICE, isRealtimeVoice, REALTIME_VOICES } from "./realtime-voices";

// The runtime owns the real list; this copy only covers the runtime being
// unreachable. If they drift, the fallback UI offers voices the session will
// then reject (or hides ones it would accept) — same two-package parity
// problem as the voice token, solved the same way.

test("the fallback list matches the runtime's, in order", () => {
  assert.deepEqual([...REALTIME_VOICES], [...RUNTIME_VOICES]);
  assert.equal(DEFAULT_REALTIME_VOICE, RUNTIME_DEFAULT);
});

test("the default is offered, and junk is not a voice", () => {
  assert.ok(isRealtimeVoice(DEFAULT_REALTIME_VOICE));
  assert.equal(isRealtimeVoice("hal9000"), false);
  assert.equal(isRealtimeVoice(null), false);
});
