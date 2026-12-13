import assert from "node:assert/strict";
import { test } from "node:test";

// Import the runtime's dependency-free models module, NOT realtime-session:
// that file pulls the runtime's own node_modules (`ai`, `openai`), which the
// root CI job never installs — importing it here fails CI with
// MODULE_NOT_FOUND while passing on any machine that has run the runtime's
// `npm ci`. Same boundary rule as the voices and voice-token parity tests.
import {
  DEFAULT_REALTIME_MODEL as RUNTIME_DEFAULT,
  REALTIME_MODELS as RUNTIME_MODELS,
} from "../../../apps/mastra-runtime/src/voice/models";
import { DEFAULT_REALTIME_MODEL, isRealtimeModel, REALTIME_MODELS } from "./realtime-models";

// The runtime owns the real list; this copy only covers the runtime being
// unreachable. If they drift, the fallback UI offers models the session will
// then reject (or hides ones it would accept) — same two-package parity
// problem as the voice list, solved the same way.

test("the fallback list matches the runtime's, in order", () => {
  assert.deepEqual([...REALTIME_MODELS], [...RUNTIME_MODELS]);
  assert.equal(DEFAULT_REALTIME_MODEL, RUNTIME_DEFAULT);
});

test("the default is offered, and junk is not a model", () => {
  assert.ok(isRealtimeModel(DEFAULT_REALTIME_MODEL));
  assert.equal(isRealtimeModel("gpt-5.4"), false);
  assert.equal(isRealtimeModel(null), false);
});
