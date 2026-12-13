import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { test } from "node:test";

import { projectManagerSlug } from "../mastra/agent-slugs";
import { getSpecialistTemplate, SPECIALIST_TEMPLATES } from "../specialists/templates";

test("a dashboard template can prepare and publish its own Page, visible only to authorized members", async (t) => {
  const require = createRequire(import.meta.url);
  const tenantId = "tenant";
  const userId = "person";
  const slug = "report-agent-123";
  const manager = projectManagerSlug(userId);
  const projectId = "a153ab3d-bbb7-4521-b290-7ad0745bee28";
  const revision = "fedcba9876543210fedcba98";
  const base = getSpecialistTemplate("landing-page")!;
  const template = { ...base, slug: "reports", setup: { kickoff: base.setup!.kickoff, projectDashboard: true } };
  SPECIALIST_TEMPLATES.push(template);
  t.after(() => { SPECIALIST_TEMPLATES.splice(SPECIALIST_TEMPLATES.indexOf(template), 1); });

  const agent = { tenant_id: tenantId, id: "instance", slug, template_id: "reports", run_visibility: "private", owner_user_id: userId };
  const member = { tenant_id: tenantId, project_id: projectId, user_id: userId, member_kind: "user", role: "owner" };
  const specialist = { tenant_id: tenantId, project_id: projectId, agent_slug: slug, member_kind: "agent", role: "contributor" };
  const rows: Record<string, Record<string, unknown>[]> = {
    agents: [agent],
    tenants: [{ id: tenantId, slug: "acme" }],
    tenant_members: [{ tenant_id: tenantId, user_id: userId, role: "member" }],
    task_projects: [{ id: projectId, tenant_id: tenantId, archived_at: null }],
    project_members: [member, specialist],
    specialist_setup_projects: [],
  };
  function from(table: string) {
    let matches = rows[table] ?? [];
    const query = {
      select: () => query,
      eq(key: string, value: unknown) { matches = matches.filter((row) => row[key] === value); return query; },
      is(key: string, value: unknown) { return query.eq(key, value); },
      match(fields: Record<string, unknown>) { for (const [k, v] of Object.entries(fields)) query.eq(k, v); return query; },
      single: async () => ({ data: matches[0] ?? null, error: null }),
      maybeSingle: async () => ({ data: matches[0] ?? null, error: null }),
      upsert: async (row: Record<string, unknown>) => {
        assert.equal(table, "specialist_setup_projects");
        rows[table] = [row];
        return { error: null };
      },
    };
    return query;
  }
  for (const [name, exports] of Object.entries({
    "server-only": {},
    "../supabase/server": { supabaseAdmin: () => ({ from }) },
    "./current-tenant": { currentTenant: async () => ({ ok: true, tenantId, userId, role: "member" }) },
    "./runtime-route-auth": { isRuntimeRequestAuthorized: async () => true },
    "../chat/latest-surface-session": { latestSurfaceSession: async () => ({ data: { session_id: "session" } }) },
    "../agents/member-agents": {},
  })) {
    const id = require.resolve(name);
    require.cache[id] = { id, filename: id, loaded: true, exports, children: [], paths: [] } as unknown as NodeModule;
  }

  const { GET } = await import("../../app/api/specialist-setup/route");
  const { POST } = await import("../../app/api/runtime/specialist-setup/route");
  const read = () => GET(new Request("https://example.test/api/specialist-setup?steps=1&agent=" + slug));
  const call = (action: string, agentSlug: string) => POST(new Request("https://example.test/api/runtime/specialist-setup", {
    method: "POST",
    body: JSON.stringify({ action, agentSlug, tenantId, actingUserId: userId, specialist: slug, projectId, revision }),
  }));

  const hash = createHash("sha256").update(userId + "/" + agent.id).digest("hex").slice(0, 16);
  const page = "pages/setup-" + hash + ".md";
  assert.deepEqual(await (await read()).json(), { started: true, projectId: null, page });
  assert.equal((await call("publish", slug)).status, 403);
  const prepared = await call("prepare", manager);
  assert.equal(prepared.status, 200);
  assert.equal((await prepared.json()).page, page);
  assert.equal((await (await read()).json()).projectId, null);
  const published = await call("publish", manager);
  assert.equal(published.status, 200);
  assert.equal((await published.json()).dashboard, "/acme/projects/" + projectId + "/pages/" + page);
  assert.deepEqual(await (await read()).json(), { started: true, projectId, page });
  assert.equal((await call("measure", slug)).status, 403);

  member.role = "viewer";
  assert.equal((await call("publish", manager)).status, 403);
  assert.equal((await (await read()).json()).projectId, projectId);
  specialist.role = "viewer";
  assert.equal((await (await read()).json()).projectId, null);
  agent.owner_user_id = "someone-else";
  assert.equal((await read()).status, 404);
  agent.owner_user_id = userId;
  agent.template_id = "ai-visibility";
  assert.equal((await (await read()).json()).page, "pages/ivy-" + hash + ".md");
  agent.template_id = "landing-page";
  assert.equal((await read()).status, 404);
  assert.equal((await call("prepare", manager)).status, 403);
  agent.template_id = "unrecognized";
  assert.equal((await read()).status, 404);
});
