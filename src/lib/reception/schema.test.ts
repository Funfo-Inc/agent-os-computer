import assert from "node:assert/strict";
import { test } from "node:test";

// The runtime's dependency-free schema module, NOT reception.ts: that pulls the
// runtime's own node_modules, which the root CI job never installs (same
// boundary rule as the realtime voices parity test).
import * as runtime from "../../../apps/mastra-runtime/src/voice/reception-schema";
import * as local from "./schema";

test("the control plane seeds exactly the shape the runtime reads and writes", () => {
  assert.equal(local.RECEPTION_MESSAGES_TABLE_ID, runtime.RECEPTION_MESSAGES_TABLE_ID);
  assert.equal(local.RECEPTION_GUIDE_PATH, runtime.RECEPTION_GUIDE_PATH);
  assert.deepEqual(local.RECEPTION_FIELD_NAMES, runtime.RECEPTION_FIELD_NAMES);
  assert.deepEqual(local.RECEPTION_URGENCY_LABELS, runtime.RECEPTION_URGENCY_LABELS);
  assert.deepEqual(local.RECEPTION_STATUS_LABELS, runtime.RECEPTION_STATUS_LABELS);
  assert.deepEqual(local.RECEPTION_TABLE_TITLE, runtime.RECEPTION_TABLE_TITLE);
  for (const locale of runtime.RECEPTION_LOCALES) {
    assert.deepEqual(local.receptionTableFields(locale), runtime.receptionTableFields(locale), locale);
  }
});

test("both planes derive the same Reception project id", () => {
  for (const [tenant, slug] of [
    ["5b0f3c1e-0000-4000-8000-000000000001", "receptionist-1a2b3c4d"],
    ["tenant", "sales--eu"],
  ] as const) {
    assert.equal(local.receptionProjectId(tenant, slug), runtime.receptionProjectId(tenant, slug));
  }
});
