import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

/**
 * The manual update's refusal has to happen BEFORE the route stamps
 * `runtime_update_status = "running"` and redeploys — after that point the
 * container is already being replaced and every run on it is already lost.
 * The decision itself is pure and tested in update-guard.test.ts; this is the
 * source tripwire for its placement, in the spirit of public-page-view.test.ts.
 */
const ROUTE = "src/app/api/admin/tenants/[tenantId]/runtime/update/route.ts";

test("the update route refuses busy tenants before it stamps and redeploys", () => {
  const source = readFileSync(ROUTE, "utf8");
  const gate = source.indexOf("shouldBlockUpdate(");
  const stamp = source.indexOf('runtime_update_status: "running"');
  const redeploy = source.indexOf("redeployRuntimeToImage(");
  assert.notEqual(gate, -1, `${ROUTE}: the active-work gate is gone`);
  assert.notEqual(stamp, -1, `${ROUTE}: no running stamp`);
  assert.ok(gate < stamp && gate < redeploy, `${ROUTE}: the gate must precede the stamp and the redeploy`);
  // And it must answer with the numbers, not a bare error — the dialog turns
  // the 409 into "N runs in progress … update anyway".
  const refusal = source.slice(gate, stamp);
  assert.ok(/blocked:\s*true/.test(refusal) && /activeWork/.test(refusal), `${ROUTE}: the refusal must carry blocked + activeWork`);
  assert.ok(/status:\s*409/.test(refusal), `${ROUTE}: the refusal must be a 409`);
});

test("only a serving box is gated — scaled to zero, the redeploy ends nothing", () => {
  const source = readFileSync(ROUTE, "utf8");
  const gate = source.indexOf("shouldBlockUpdate(");
  const before = source.slice(0, gate);
  assert.ok(/if \(serving\)/.test(before), `${ROUTE}: the gate must sit under the serving check`);
});
