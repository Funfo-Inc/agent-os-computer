import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

// `notify` is server-only. Stub the guard the same way the repo's probe
// scripts do so the module is importable under `node --test`.
const require = createRequire(import.meta.url);
const serverOnlyPath = require.resolve("server-only");
require.cache[serverOnlyPath] = {
  id: serverOnlyPath,
  filename: serverOnlyPath,
  loaded: true,
  exports: {},
  children: [],
  paths: [],
} as unknown as NodeModule;

// `createInboxNotifications` reads `serverEnv()` after inserting, to decide
// whether to send notification email. Placeholders keep that lookup quiet —
// no RESEND_* here, so the fan-out returns before touching the network.
for (const [key, value] of Object.entries({
  RUNTIME_GATEWAY_SECRET: "test-secret",
  NEXT_PUBLIC_SUPABASE_URL: "https://test.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "test-service-role-key",
  R2_ACCOUNT_ID: "test",
  R2_ACCESS_KEY_ID: "test",
  R2_SECRET_ACCESS_KEY: "test",
  R2_BUCKET: "test",
  OPENAI_API_KEY: "test",
})) {
  process.env[key] ||= value;
}
delete process.env.RESEND_API_KEY;

// Type-only: importing the value here would run the module before the stub.
import type { createInboxNotifications as CreateInboxNotifications } from "./notify";

type Admin = Parameters<typeof CreateInboxNotifications>[0];

test("stores every column but the email-only message", async () => {
  const { createInboxNotifications } = await import("./notify");
  const inserted: unknown[] = [];
  const admin = {
    from: (table: string) => {
      assert.equal(table, "inbox_notifications");
      return {
        insert: async (rows: unknown[]) => {
          inserted.push(...rows);
          return { error: null };
        },
      };
    },
  } as unknown as Admin;

  const { error } = await createInboxNotifications(admin, {
    id: "n-1",
    tenant_id: "t-1",
    user_id: "u-1",
    kind: "feed_message_created",
    payload: { preview: "The first lines..." },
    emailMessage: "The first lines, and the rest of the message.",
  });

  assert.equal(error, null);
  assert.deepEqual(inserted, [
    {
      id: "n-1",
      tenant_id: "t-1",
      user_id: "u-1",
      kind: "feed_message_created",
      payload: { preview: "The first lines..." },
    },
  ]);
});
