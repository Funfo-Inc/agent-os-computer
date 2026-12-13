import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/types";

test("nav reconciles runs in owned/shared sessions beyond the page; paged calls stay scoped to their IDs", async () => {
  const require = createRequire(import.meta.url);
  const moduleId = require.resolve("./background-runs-reconcile");
  require.cache[moduleId] = {
    id: moduleId, filename: moduleId, loaded: true, children: [], paths: [],
    exports: {
      ACTIVE_RUN_STATUSES: ["running", "queued", "waiting_approval"],
      reconcileActiveRunsAgainstRuntime: async (runs: { id: string }[]) => runs.filter(run => run.id !== "ended"),
    },
  } as unknown as NodeModule;
  const { visibleChatRunStatuses } = await import("./visible-chat-run-statuses");

  const calls: URLSearchParams[] = [];
  const row = (id: string, session: string, status: string, slug = "cody", channel: string | null = null) => ({
    id, session_id: session, status, chat_sessions: { channel_platform: channel, agents: { slug } },
  });
  const rows = [
    row("a1", "older", "queued"), row("a2", "older", "running"),
    row("b1", "shared", "queued", "ada"), row("c1", "blocked", "waiting_approval"),
    row("c2", "blocked", "queued"), row("ended", "finished", "running"),
    row("d1", "lark-chat", "running", "ada", "lark"),
  ];
  const client = createClient<Database>("https://example.invalid", "fixture", {
    global: { fetch: async (input) => {
      const query = new URL(String(input)).searchParams;
      calls.push(query);
      assert.equal(query.get("tenant_id"), "eq.tenant");
      assert.equal(query.get("chat_sessions.tenant_id"), "eq.tenant");
      assert.match(query.get("select") ?? "", /chat_sessions!background_agent_runs_session_id_fkey!inner/);
      return Response.json(rows);
    } },
  });
  const visibility = "user_id.eq.reader,id.in.(shared)";
  const result = await visibleChatRunStatuses(client, "tenant", ["first-page"], visibility);
  assert.equal(calls[0].get("chat_sessions.or"), `(${visibility})`);
  assert.equal(calls[0].has("session_id"), false);
  assert.deepEqual(result.activeSessions, { older: "cody", shared: "ada" });
  assert.equal(result.statusBySession.get("blocked"), "waiting_approval");
  assert.equal(result.statusBySession.get("older"), "running");

  await visibleChatRunStatuses(client, "tenant", ["first-page"]);
  assert.equal(calls[1].get("session_id"), "in.(first-page)");
  assert.equal(calls[1].has("chat_sessions.or"), false);
  assert.deepEqual((await visibleChatRunStatuses(client, "tenant", [], visibility)).activeSessions, {});
  assert.equal(calls.length, 2);
});
