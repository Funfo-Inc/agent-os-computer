import assert from "node:assert/strict";
import { test } from "node:test";

// Import the runtime's dependency-free lanes module across the package
// boundary — the same rule as the voice parity tests: it must stay free of
// imports, because the root CI job never installs the runtime's node_modules.
import {
  MODEL_LANES,
  laneFallbackCandidates,
} from "../../../apps/mastra-runtime/src/model-lanes";
import { MODEL_GROUPS } from "./model-catalog";

// The picker owns the order (most capable first); the runtime walks that
// order when a model is overloaded (lane-fallback-model.ts). If they drift,
// a new tier is skipped by the fallback — or a retired one is retried.

test("every picker group is a lane on the runtime, in the picker's order", () => {
  const fromPicker: Record<string, string[]> = {};
  for (const group of MODEL_GROUPS) {
    const ids = group.options.map((o) => o.id);
    const lane = ids[0]?.split("/")[0];
    assert.ok(lane, `group ${group.provider} has no options`);
    fromPicker[lane] = ids;
  }
  const fromRuntime = Object.fromEntries(
    Object.entries(MODEL_LANES).map(([lane, models]) => [lane, [...models]]),
  );
  assert.deepEqual(fromRuntime, fromPicker);
});

test("a picker model's fallbacks are the rest of its group, strongest first", () => {
  for (const group of MODEL_GROUPS) {
    for (const option of group.options) {
      assert.deepEqual(
        laneFallbackCandidates(option.id),
        group.options.map((o) => o.id).filter((id) => id !== option.id),
        option.id,
      );
    }
  }
});
