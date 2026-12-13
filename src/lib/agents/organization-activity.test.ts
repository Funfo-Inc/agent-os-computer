import assert from "node:assert/strict";
import { test } from "node:test";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/types";
import { loadOrganizationActivity } from "./load-organization-activity";
import { latestActivityTime, organizationAgentStatus } from "./organization-activity";

const ready = {
  archived: false, live: true, activityState: "ready" as const,
  summaryState: "ready" as const, connectionIssue: false, sleeping: false,
  starting: false, runtimeLoading: false, runtimeOk: true,
};

test("availability is Ready; only a real active request is Working", () => {
  assert.equal(organizationAgentStatus(ready).label, "Ready");
  assert.equal(organizationAgentStatus({ ...ready, active: "running" }).label, "Working");
  assert.equal(organizationAgentStatus({ ...ready, active: "queued" }).label, "Queued");
  assert.equal(organizationAgentStatus({ ...ready, active: "waiting_approval" }).label, "Waiting for approval");
});

test("sleep, startup, and failed polls do not read as a broken or ready agent", () => {
  assert.equal(organizationAgentStatus({ ...ready, sleeping: true, live: false, runtimeOk: false }).label, "Asleep");
  assert.equal(organizationAgentStatus({ ...ready, starting: true, live: false }).label, "Starting");
  assert.equal(organizationAgentStatus({ ...ready, runtimeLoading: true }).label, "Checking…");
  assert.equal(organizationAgentStatus({ ...ready, runtimeOk: false }).label, "Unavailable");
  assert.equal(organizationAgentStatus({ ...ready, active: "running", activityState: "unavailable" }).label, "Unavailable");
  assert.equal(organizationAgentStatus({ ...ready, summaryState: "unavailable" }).label, "Unavailable");
});

test("attention explains an unavailable agent or a connection issue; archived stays explicit", () => {
  assert.match(organizationAgentStatus({ ...ready, live: false }).description, /not available/);
  assert.match(organizationAgentStatus({ ...ready, connectionIssue: true }).description, /messaging connection/);
  assert.equal(organizationAgentStatus({ ...ready, archived: true }).label, "Archived");
});

test("last activity uses timestamp order across time zones and ignores missing/invalid history", () => {
  assert.equal(latestActivityTime([null, "invalid", undefined]), null);
  assert.equal(latestActivityTime(["2026-11-14T10:00:00+09:00", "2026-11-14T02:00:00Z"]), "2026-11-14T02:00:00.000Z");
});

const row = (slug: string) => ({
  slug, chats: [], run_starts: [], run_ends: [], turn_starts: [], turn_ends: [],
});

test("summary reads each agent's newest activity, paginates the roster, and scopes every source to the tenant", async () => {
  let pages = 0;
  const client = createClient<Database>("https://example.invalid", "test-key", {
    auth: { persistSession: false },
    global: { fetch: async (input) => {
      const url = new URL(String(input));
      assert.equal(url.searchParams.get("tenant_id"), "eq.tenant-1");
      if (url.pathname.endsWith("/channel_connections")) {
        assert.equal(url.searchParams.get("status"), "eq.error");
        assert.equal(url.searchParams.get("select"), "agent_slug");
        return Response.json([{ agent_slug: "quiet" }, { agent_slug: "deleted" }]);
      }
      pages++;
      for (const [source, column] of [
        ["chats", "last_message_at"], ["run_starts", "started_at"], ["run_ends", "completed_at"],
        ["turn_starts", "first_frame_at"], ["turn_ends", "completed_at"],
      ]) {
        assert.equal(url.searchParams.get(`${source}.tenant_id`), "eq.tenant-1");
        assert.equal(url.searchParams.get(`${source}.limit`), "1");
        assert.equal(url.searchParams.get(`${source}.order`), `${column}.desc.nullslast`);
      }
      if (pages === 1) {
        return Response.json(Array.from({ length: 200 }, (_, i) => row(`agent-${i}`)));
      }
      assert.equal(url.searchParams.get("offset"), "200");
      return Response.json([{
        ...row("quiet"), chats: [{ last_message_at: "2025-01-01T00:00:00Z" }],
        run_starts: [{ started_at: "2026-01-01T00:00:00Z" }],
        run_ends: [{ completed_at: "2026-01-02T00:00:00Z" }],
        turn_ends: [{ completed_at: "2026-01-03T00:00:00Z" }],
      }]);
    } },
  });
  const result = await loadOrganizationActivity(client, "tenant-1");
  assert.equal(pages, 2);
  assert.equal(Object.keys(result).length, 201);
  assert.deepEqual(result.quiet, { lastActiveAt: "2026-01-03T00:00:00.000Z", connectionIssue: true });
  assert.deepEqual(result["agent-0"], { lastActiveAt: null, connectionIssue: false });
});

test("a failed summary read cannot turn into a false empty history or healthy connection", async () => {
  for (const failingSource of ["agents", "channel_connections"]) {
    const client = createClient<Database>("https://example.invalid", "test-key", {
      auth: { persistSession: false },
      global: { fetch: async (input) => String(input).includes(`/${failingSource}?`)
        ? Response.json({ message: "database unavailable" }, { status: 400 })
        : Response.json([row("agent")]) },
    });
    await assert.rejects(loadOrganizationActivity(client, "tenant-1"), /database unavailable/);
  }
});
