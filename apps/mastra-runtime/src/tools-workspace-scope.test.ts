import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

test("every resolved tool runs inside its request's workspace scope", async () => {
  process.env.TENANT_ID ??= "test-tenant";
  process.env.FUNFO_GATEWAY_SECRET ??= "test-gateway-secret";
  process.env.MASTRA_ROOT ??= mkdtempSync(join(tmpdir(), "tool-scope-"));
  const { withWorkspaceScope } = await import("./tools.js");
  const { currentWorkspaceScope } = await import("./workspace-scope.js");

  const probe = { id: "probe", execute: async () => currentWorkspaceScope() };
  const wrapped = withWorkspaceScope(probe as unknown as Parameters<typeof withWorkspaceScope>[0]);
  const run = (values: Record<string, unknown>) =>
    wrapped.execute!({} as never, { requestContext: { get: (key: string) => values[key] } } as never);

  assert.equal((await run({ user_email: "a@x.co", session_id: "dm" }) as { key: string }).key, "p-a_x.co");
  assert.equal(
    (await run({ user_email: "a@x.co", session_id: "g1", trigger_kind: "feed_channel" }) as { key: string }).key,
    "c-g1--a_x.co",
  );
  // Outside a call there is no scope.
  assert.equal(currentWorkspaceScope(), undefined);
});
