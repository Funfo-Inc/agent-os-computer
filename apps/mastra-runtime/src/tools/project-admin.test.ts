import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";

import { listToolCatalog, resolveToolsByName } from "../tools.js";
import {
  PROJECT_ADMIN_TOOLS,
  PROJECT_MANAGE_TOOL_ID,
  PROJECT_LIST_TOOL_ID,
  PROJECT_MEMBER_ADD_TOOL_ID,
  PROJECT_MEMBER_LIST_TOOL_ID,
  PROJECT_MEMBER_REMOVE_TOOL_ID,
  projectManageTool,
  projectListTool,
  projectMemberAddTool,
  projectMemberRemoveTool,
} from "./project-admin.js";

const ADMIN_IDS = [
  PROJECT_LIST_TOOL_ID,
  PROJECT_MANAGE_TOOL_ID,
  PROJECT_MEMBER_LIST_TOOL_ID,
  PROJECT_MEMBER_ADD_TOOL_ID,
  PROJECT_MEMBER_REMOVE_TOOL_ID,
];

const TENANT_ID = "tenant-1";
const SECRET = "gateway-secret";
const API_URL = "https://agent-os.example";

type Call = { url: string; body: Record<string, unknown>; headers: Record<string, string> };

let calls: Call[] = [];
let respond: () => { status: number; body: unknown };
const realFetch = globalThis.fetch;
const savedEnv: Record<string, string | undefined> = {};

function stubFetch(): void {
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({
      url: String(url),
      body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
      headers,
    });
    const { status, body } = respond();
    return new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;
}

/**
 * A tool-call context with a signed-in user and a calling agent. The tools read
 * only `agent.agentId` and `requestContext.get("user_id")`, so this stands in
 * for the full execution context the runtime passes at call time.
 */
type ToolContext = Parameters<NonNullable<typeof projectListTool.execute>>[1];

function context(userId: string | null, agentSlug = "leader"): ToolContext {
  return {
    agent: { agentId: agentSlug },
    requestContext: { get: (key: string) => (key === "user_id" ? userId ?? undefined : undefined) },
  } as unknown as ToolContext;
}

/**
 * Invoke a tool, narrowing the `void | ValidationError | Output` union that
 * `createTool` exposes down to the success shape. Every test here either drives
 * the success path or asserts on a thrown error, so the narrowing is safe.
 */
function run<T>(execute: unknown, input: unknown, ctx: ToolContext): Promise<T> {
  return (execute as (i: unknown, c: ToolContext) => Promise<T>)(input, ctx);
}

type ListedProject = {
  project_id: string;
  name: string;
  description: string | null;
  archived: boolean;
  member_count: number;
  user_role: string | null;
  my_role: string | null;
};

beforeEach(() => {
  calls = [];
  respond = () => ({ status: 200, body: {} });
  for (const key of ["TENANT_ID", "FUNFO_GATEWAY_SECRET", "APP_URL"]) {
    savedEnv[key] = process.env[key];
  }
  process.env.TENANT_ID = TENANT_ID;
  process.env.FUNFO_GATEWAY_SECRET = SECRET;
  process.env.APP_URL = API_URL;
  stubFetch();
});

afterEach(() => {
  globalThis.fetch = realFetch;
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe("Project admin tool registration", () => {
  it("exposes exactly the five admin tools", () => {
    assert.deepEqual(Object.keys(PROJECT_ADMIN_TOOLS).sort(), [...ADMIN_IDS].sort());
  });

  // The Leader carries these by default (DEFAULT_LEADER_ADMIN_TOOLS in
  // config.ts / default-agents.ts). An id that the registry cannot resolve is
  // rejected by agent_update, so the seed would ship a broken agent.
  it("resolves every admin id through the runtime tool registry", () => {
    const resolved = resolveToolsByName(ADMIN_IDS, { agentSlug: "leader" });
    assert.deepEqual(Object.keys(resolved).sort(), [...ADMIN_IDS].sort());
  });

  it("lists every admin id in the tool catalog so agents can discover them", () => {
    const catalogued = new Set(listToolCatalog().map((entry) => entry.id));
    for (const id of ADMIN_IDS) {
      assert.ok(catalogued.has(id), `${id} is missing from listToolCatalog()`);
    }
  });
});

describe("Project admin tools fail closed", () => {
  it("refuses to act without a signed-in user", async () => {
    await assert.rejects(
      () => run(projectListTool.execute, {}, context(null)),
      /only available from an authenticated chat/,
      "an unauthenticated caller has no authority to borrow",
    );
    assert.equal(calls.length, 0, "must not reach the control plane");
  });

  it("refuses when the runtime has no route to the control plane", async () => {
    delete process.env.APP_URL;
    delete process.env.FUNFO_AUDIT_INGEST_URL;
    await assert.rejects(
      () => run(projectListTool.execute, {}, context("user-1")),
      /no route to them/,
    );
    assert.equal(calls.length, 0);
  });

  it("rejects an empty membership change before calling out", async () => {
    await assert.rejects(
      () =>
        run(projectMemberAddTool.execute, { project_id: "p1", role: "contributor", user_ids: [], agent_slugs: [] }, context("user-1")),
      /at least one user_id or agent_slug/,
    );
    await assert.rejects(
      () => run(projectMemberRemoveTool.execute, { project_id: "p1" }, context("user-1")),
      /at least one user_id or agent_slug/,
    );
    assert.equal(calls.length, 0);
  });

  it("surfaces the control plane's refusal verbatim", async () => {
    respond = () => ({
      status: 403,
      body: { error: "the person you are helping is not a member of this Project" },
    });
    await assert.rejects(
      () =>
        run(projectMemberAddTool.execute, { project_id: "p1", role: "owner", user_ids: ["u2"] }, context("user-1")),
      /is not a member of this Project/,
      "the agent must see WHY it was refused, not a generic failure",
    );
  });
});

describe("Project admin tool requests", () => {
  it("sends tenant, acting user, and calling agent on every call", async () => {
    respond = () => ({ status: 200, body: { projects: [] } });
    await run(projectListTool.execute, {}, context("user-1", "aya"));

    assert.equal(calls.length, 1);
    const [call] = calls;
    assert.equal(call!.url, `${API_URL}/api/runtime/projects/list`);
    assert.equal(call!.headers.Authorization, `Bearer ${SECRET}`);
    assert.equal(call!.headers["X-Mastra-Auth"], SECRET);
    assert.deepEqual(call!.body, {
      tenantId: TENANT_ID,
      actingUserId: "user-1",
      agentSlug: "aya",
    });
  });

  it("maps the two roles apart: user_role is the human's, my_role is the agent's", async () => {
    respond = () => ({
      status: 200,
      body: {
        projects: [
          {
            id: "p1",
            name: "Q3 Marketing",
            description: null,
            archived: false,
            member_count: 3,
            my_role: "owner", // the acting human's role
            agent_role: "contributor", // the calling agent's role
          },
        ],
      },
    });

    const result = await run<{ projects: ListedProject[] }>(projectListTool.execute, {}, context("user-1"));
    assert.deepEqual(result.projects, [
      {
        project_id: "p1",
        name: "Q3 Marketing",
        description: null,
        archived: false,
        member_count: 3,
        user_role: "owner",
        my_role: "contributor",
      },
    ]);
  });

  it("filters by query against name and description, case-insensitively", async () => {
    respond = () => ({
      status: 200,
      body: {
        projects: [
          { id: "p1", name: "Q3 Marketing", description: null },
          { id: "p2", name: "Ops", description: "marketing support rota" },
          { id: "p3", name: "Finance", description: null },
        ],
      },
    });
    const result = await run<{ projects: ListedProject[] }>(
      projectListTool.execute,
      { query: "  MARKET " },
      context("user-1"),
    );
    assert.deepEqual(
      result.projects.map((p) => p.project_id),
      ["p1", "p2"],
      "the query must hit names AND descriptions, trimmed and case-insensitive",
    );
  });

  it("drops malformed project entries instead of inventing ids", async () => {
    respond = () => ({
      status: 200,
      body: { projects: [{ name: "no id here" }, null, { id: "p2", name: "Real" }] },
    });
    const result = await run<{ projects: ListedProject[] }>(projectListTool.execute, {}, context("user-1"));
    assert.deepEqual(
      result.projects.map((p) => p.project_id),
      ["p2"],
    );
  });

  it("returns the new Project id, the agent's role, and the scaffolded intro page on create", async () => {
    respond = () => ({
      status: 201,
      body: {
        project: { id: "p9", name: "Q3 Marketing", description: "planning" },
        agent_role: "owner",
        intro_page: "pages/intro.md",
      },
    });

    const result = await run(
      projectManageTool.execute,
      {
        action: "create",
        name: "  Q3 Marketing  ",
        description: "planning",
        icon: "📣",
        intro: "  ## Why\n\nEverything for the September launch.\n",
      },
      context("user-1"),
    );

    assert.deepEqual(result, {
      action: "create",
      project_id: "p9",
      name: "Q3 Marketing",
      description: "planning",
      // This control plane predates the icon echo: the tool falls back to what it sent.
      icon: "📣",
      my_role: "owner",
      intro_page: "pages/intro.md",
    });
    assert.equal(calls[0]!.url, `${API_URL}/api/runtime/projects/create`);
    assert.equal(calls[0]!.body.name, "Q3 Marketing", "the name is trimmed before it is stored");
    assert.equal(
      calls[0]!.body.intro,
      "## Why\n\nEverything for the September launch.",
      "the agent's intro rides the same call, trimmed, so the Project opens with it",
    );
  });

  it("sends intro: null when the agent wrote none, so the workspace seeds the placeholder", async () => {
    respond = () => ({
      status: 201,
      body: { project: { id: "p9", name: "Q3 Marketing", description: null }, agent_role: "owner", intro_page: "pages/intro.md" },
    });
    await run(projectManageTool.execute, { action: "create", name: "Q3 Marketing", intro: "   " }, context("user-1"));
    assert.equal(calls[0]!.body.intro, null);
  });

  it("reports no intro page when the workspace could not scaffold one", async () => {
    // An older control plane omits the field; a failed scaffold sends null.
    // Either way the agent learns the Project opened empty, not a made-up path.
    for (const body of [
      { project: { id: "p9", name: "Q3 Marketing", description: null }, agent_role: "owner" },
      { project: { id: "p9", name: "Q3 Marketing", description: null }, agent_role: "owner", intro_page: null },
    ]) {
      respond = () => ({ status: 201, body });
      const result = await run<{ intro_page: string | null }>(
        projectManageTool.execute,
        { action: "create", name: "Q3 Marketing" },
        context("user-1"),
      );
      assert.equal(result.intro_page, null);
    }
  });

  it("fails loudly when create comes back without a Project id", async () => {
    respond = () => ({ status: 201, body: { project: {} } });
    await assert.rejects(
      () => run(projectManageTool.execute, { action: "create", name: "X" }, context("user-1")),
      /did not return a Project id/,
    );
  });

  it("reads null like omitted on create, the way strict-schema models send it", async () => {
    respond = () => ({
      status: 201,
      body: { project: { id: "p9", name: "Q3 Marketing", description: null, icon: null }, agent_role: "owner" },
    });
    const result = await run<{ icon: string | null }>(
      projectManageTool.execute,
      { action: "create", project_id: null, name: "Q3 Marketing", description: null, icon: null, intro: null },
      context("user-1"),
    );
    assert.equal(result.icon, null);
    assert.equal(calls[0]!.body.description, null);
    assert.equal(calls[0]!.body.intro, null);
  });

  it("refuses a create that names an existing Project, instead of making a second one", async () => {
    await assert.rejects(
      () =>
        run(projectManageTool.execute, { action: "create", project_id: "p1", name: "Renamed" }, context("user-1")),
      /takes no `project_id`.*action: "update"/,
    );
    await assert.rejects(
      () => run(projectManageTool.execute, { action: "create", name: "   " }, context("user-1")),
      /needs the new Project's `name`/,
    );
    assert.equal(calls.length, 0, "neither reaches the control plane");
  });

  it("sends only the changed fields on update and returns the Project as stored", async () => {
    respond = () => ({
      status: 200,
      body: { project: { id: "p1", name: "Q4 Marketing", description: "planning", icon: "📣" } },
    });
    const result = await run(
      projectManageTool.execute,
      { action: "update", project_id: " p1 ", name: "  Q4 Marketing ", description: null, icon: "", intro: null },
      context("user-1", "aya"),
    );

    assert.deepEqual(result, {
      action: "update",
      project_id: "p1",
      name: "Q4 Marketing",
      description: "planning",
      icon: "📣",
      my_role: null,
      intro_page: null,
    });
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.url, `${API_URL}/api/runtime/projects/update`);
    assert.deepEqual(
      calls[0]!.body,
      { tenantId: TENANT_ID, actingUserId: "user-1", agentSlug: "aya", projectId: "p1", name: "Q4 Marketing" },
      "null and blank fields are left alone, not sent as clears",
    );
  });

  it("refuses an update with no Project, nothing to change, or an intro", async () => {
    await assert.rejects(
      () => run(projectManageTool.execute, { action: "update", name: "Q4 Marketing" }, context("user-1")),
      /needs the `project_id`/,
      "a rename without an id must fail, not fall through to create",
    );
    await assert.rejects(
      () => run(projectManageTool.execute, { action: "update", project_id: "p1", name: " ", icon: null }, context("user-1")),
      /at least one of `name`, `description`, or `icon`/,
    );
    await assert.rejects(
      () => run(projectManageTool.execute, { action: "update", project_id: "p1", intro: "## New intro" }, context("user-1")),
      /edit `pages\/intro.md` with project_upsert/,
    );
    assert.equal(calls.length, 0);
  });

  it("surfaces the owner check from the control plane on update", async () => {
    respond = () => ({
      status: 403,
      body: { error: "the person you are helping needs the Project owner role to do this" },
    });
    await assert.rejects(
      () => run(projectManageTool.execute, { action: "update", project_id: "p1", name: "X" }, context("user-1")),
      /needs the Project owner role/,
    );
  });

  it("answers to its old id, so agents that carried project_create keep the tool", () => {
    const resolved = resolveToolsByName(["project_create"], { agentSlug: "pm" });
    assert.deepEqual(Object.keys(resolved), [PROJECT_MANAGE_TOOL_ID]);
  });

  it("passes both member kinds and the single role through unchanged", async () => {
    respond = () => ({ status: 200, body: { ok: true, added: ["u2"], updated: ["kenji"] } });

    const result = await run(
      projectMemberAddTool.execute,
      { project_id: " p1 ", role: "contributor", user_ids: ["u2"], agent_slugs: ["kenji"] },
      context("user-1"),
    );

    assert.deepEqual(calls[0]!.body, {
      tenantId: TENANT_ID,
      actingUserId: "user-1",
      agentSlug: "leader",
      projectId: "p1",
      role: "contributor",
      user_ids: ["u2"],
      agent_slugs: ["kenji"],
    });
    assert.deepEqual(result, {
      ok: true,
      role: "contributor",
      added: ["u2"],
      updated: ["kenji"],
    });
  });

  it("reports only the members actually removed", async () => {
    respond = () => ({ status: 200, body: { ok: true, removed: ["kenji"] } });
    const result = await run(
      projectMemberRemoveTool.execute,
      { project_id: "p1", user_ids: ["u-gone"], agent_slugs: ["kenji"] },
      context("user-1"),
    );
    assert.deepEqual(result, { ok: true, removed: ["kenji"] });
  });
});
