import assert from "node:assert/strict";
import { test } from "node:test";
import { createClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/types";
import { latestSurfaceSession } from "./latest-surface-session";

test("a shared Ivy only shows setup progress from the viewer's own private setup chat", async () => {
  const admin = createClient<Database>("https://example.invalid", "fixture", {
    global: {
      fetch: async (input) => {
        const query = new URL(String(input)).searchParams;
        assert.match(query.get("select") ?? "", /chat_sessions!background_agent_runs_session_id_fkey!inner/);
        assert.equal(query.get("tenant_id"), "eq.team");
        assert.equal(query.get("agent_id"), "eq.ivy");
        assert.equal(query.get("created_by"), "eq.viewer");
        assert.equal(query.get("trigger_kind"), "eq.chat");
        assert.equal(query.get("metadata->>surface"), "eq.specialist-setup");
        assert.equal(query.get("chat_sessions.tenant_id"), "eq.team");
        assert.equal(query.get("chat_sessions.user_id"), "eq.viewer");
        assert.equal(query.get("chat_sessions.channel_platform"), "is.null");
        assert.equal(query.get("order"), "created_at.desc");
        assert.equal(query.get("limit"), "1");
        return Response.json([]);
      },
    },
  });
  const result = await latestSurfaceSession(
    admin,
    { tenantId: "team", userId: "viewer" },
    "ivy",
    "specialist-setup",
  );
  assert.equal(result.error, null);
  assert.equal(result.data, null);
});
