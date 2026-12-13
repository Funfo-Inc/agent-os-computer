import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

import type { supabaseAdmin } from "../supabase/server";

test("sidebar waits follow the runtime and only return sessions visible to this member", async () => {
  const require = createRequire(import.meta.url);
  const runtime = require.resolve("../runtime/client");
  let ids: string[] = [];
  let status = 200;
  let probes = 0;
  require.cache[runtime] = {
    id: runtime, filename: runtime, loaded: true, children: [], paths: [],
    exports: {
      tenantRuntimeFetch: async (_tenant: string, path: string, init: { passive?: boolean }) => {
        assert.equal(path, "/admin/process-follow-ups");
        assert.equal(init.passive, true);
        probes++;
        return { response: Response.json({ sessionIds: ids }, { status }), transport: {} };
      },
      isRuntimeAsleepResponse: () => false,
    },
  } as unknown as NodeModule;
  const { visibleProcessWaits } = await import("./process-follow-up-sessions");
  let revision = "first";
  const visibility = "user_id.eq.viewer,id.in.(shared)";
  const admin = {
    from(table: string) {
      const query = {
        select: () => query,
        eq: (field: string, value: string) => {
          assert.equal(field, "tenant_id");
          assert.equal(value, "tenant");
          return query;
        },
        is: (field: string, value: null) => {
          assert.equal(table, "chat_sessions");
          assert.equal(field, "channel_platform");
          assert.equal(value, null);
          return query;
        },
        order: () => query,
        limit: () => query,
        maybeSingle: () => {
          assert.equal(table, "background_agent_runs");
          return { data: { id: "run", updated_at: revision } };
        },
        or: (filter: string) => {
          assert.equal(filter, visibility);
          return { in: (field: string, requested: string[]) => {
            assert.equal(table, "chat_sessions");
            assert.equal(field, "id");
            assert.deepEqual(requested, ids);
            return { data: requested.filter(id => id !== "private").map(id => ({ id, agents: { slug: "cody" } })) };
          } };
        },
      };
      return query;
    },
  } as unknown as ReturnType<typeof supabaseAdmin>;
  const read = () => visibleProcessWaits(admin, "tenant", visibility);
  assert.deepEqual(await read(), {});
  assert.deepEqual(await read(), {});
  assert.equal(probes, 1, "idle polls should not contact the runtime again");
  revision = "second";
  ids = ["owned", "shared", "private"];
  assert.deepEqual(await read(), { owned: "cody", shared: "cody" });
  status = 503;
  assert.equal(await read(), null, "unavailable is distinct from finished");
  status = 200;
  ids = ["shared"];
  assert.deepEqual(await read(), { shared: "cody" });
  ids = [];
  assert.deepEqual(await read(), {});
  assert.deepEqual(await read(), {});
  assert.equal(probes, 5);
});
