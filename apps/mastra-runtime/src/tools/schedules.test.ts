import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";

import { ASSESSMENT_MODE_CONTEXT_KEY, defaultTaskTools, listToolCatalog, resolveToolsByName } from "../tools.js";
import {
  ownTaskManageTool,
  TASK_MANAGE_TOOL_ID,
  SCHEDULE_TOOLS,
  scheduleManageTool,
} from "./schedules.js";

const TENANT_ID = "tenant-1";
const SECRET = "gateway-secret";
const API_URL = "https://agent-os.example";

type Call = { url: string; body: Record<string, unknown> };

let calls: Call[] = [];
let respond: () => { status: number; body: unknown };
const realFetch = globalThis.fetch;
const savedEnv: Record<string, string | undefined> = {};

type ToolContext = Parameters<NonNullable<typeof scheduleManageTool.execute>>[1];

function context(
  userId: string | null,
  agentSlug = "leader",
  extra: Record<string, unknown> = {},
): ToolContext {
  const values: Record<string, unknown> = { ...extra, ...(userId ? { user_id: userId } : {}) };
  return {
    agent: { agentId: agentSlug },
    requestContext: { get: (key: string) => values[key] },
  } as unknown as ToolContext;
}

/** A signed-in web chat: what `readRunSurface` reads as a live conversation. */
const webChat = (agentSlug = "reporter") => context("user-1", agentSlug, { session_id: "s-1" });

/** Invoke a tool, narrowing `createTool`'s void | ValidationError | Output union. */
function run<T>(execute: unknown, input: unknown, ctx: ToolContext): Promise<T> {
  return (execute as (i: unknown, c: ToolContext) => Promise<T>)(input, ctx);
}

beforeEach(() => {
  calls = [];
  respond = () => ({ status: 200, body: {} });
  for (const key of ["TENANT_ID", "FUNFO_GATEWAY_SECRET", "APP_URL"]) {
    savedEnv[key] = process.env[key];
  }
  process.env.TENANT_ID = TENANT_ID;
  process.env.FUNFO_GATEWAY_SECRET = SECRET;
  process.env.APP_URL = API_URL;
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({
      url: String(url),
      body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
    });
    const { status, body } = respond();
    return new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe("task_manage registration", () => {
  it("is registered, resolvable, and catalogued", () => {
    assert.deepEqual(Object.keys(SCHEDULE_TOOLS), [TASK_MANAGE_TOOL_ID]);
    const resolved = resolveToolsByName([TASK_MANAGE_TOOL_ID], { agentSlug: "leader" });
    assert.deepEqual(Object.keys(resolved), [TASK_MANAGE_TOOL_ID]);
    assert.ok(listToolCatalog().some((entry) => entry.id === TASK_MANAGE_TOOL_ID));
  });
});

describe("task_manage", () => {
  const call = (index: number): Call => {
    const entry = calls[index];
    assert.ok(entry, `expected control-plane call #${index}`);
    return entry;
  };
  const exec = (input: Record<string, unknown>, ctx = context("user-1", "reporter")) =>
    run<{ action: string; tasks: Array<Record<string, unknown>>; deleted?: boolean }>(
      scheduleManageTool.execute,
      input,
      ctx,
    );

  it("refuses without a signed-in user and never reaches the control plane", async () => {
    await assert.rejects(() => exec({ action: "list" }, context(null)), /authenticated chat/);
    assert.equal(calls.length, 0);
  });

  it("lists the calling agent's live tasks by default", async () => {
    respond = () => ({
      status: 200,
      body: {
        tickets: [
          {
            ticket_id: "t1",
            title: "Daily digest",
            description: "Summarize yesterday",
            status: "backlog",
            assignee_agent_slug: "reporter",
            cron: "0 0 * * *",
            start_at: "2026-10-15T00:00:00.000Z",
            run_status: "succeeded",
          },
        ],
      },
    });
    const out = await exec({ action: "list" });
    assert.equal(call(0).url, `${API_URL}/api/runtime/tasks/list`);
    assert.equal(call(0).body.scheduledOnly, true);
    assert.equal(call(0).body.assignedToMe, true);
    assert.equal(call(0).body.agentSlug, "reporter");
    assert.equal(out.tasks[0]?.task_id, "t1");
    assert.equal(out.tasks[0]?.instructions, "Summarize yesterday");
    assert.equal(out.tasks[0]?.paused, true);
  });

  it("lists a named agent's tasks, or everyone's", async () => {
    respond = () => ({ status: 200, body: { tickets: [] } });
    await exec({ action: "list", agent_slug: "payroll" });
    assert.equal(call(0).body.assigneeAgentSlug, "payroll");
    assert.equal(call(0).body.assignedToMe, undefined);
    await exec({ action: "list", all_agents: true });
    assert.equal(call(1).body.assigneeAgentSlug, undefined);
    assert.equal(call(1).body.assignedToMe, undefined);
  });

  it("creates a running task assigned to the calling agent", async () => {
    respond = () => ({
      status: 201,
      body: { ticket: { ticket_id: "t2", title: "Digest", status: "in_progress", cron: "0 0 * * *" } },
    });
    const out = await exec({
      action: "create",
      title: "Digest",
      instructions: "Summarize",
      cron: "0 0 * * *",
    });
    assert.equal(call(0).url, `${API_URL}/api/runtime/tasks/create`);
    assert.deepEqual(call(0).body.agent_slugs, ["reporter"]);
    assert.deepEqual(call(0).body.user_ids, []);
    assert.equal(call(0).body.status, "in_progress");
    assert.equal(call(0).body.description, "Summarize");
    assert.equal(call(0).body.start_at, undefined);
    assert.equal(out.tasks[0]?.agent_slug, "reporter");
    assert.equal(out.tasks[0]?.paused, false);
  });

  it("rejects a create with no timing or no instructions before calling out", async () => {
    await assert.rejects(
      () => exec({ action: "create", title: "X", instructions: "Y" }),
      /needs a cron .* and\/or start_at/,
    );
    await assert.rejects(
      () => exec({ action: "create", title: "X", cron: "0 9 * * *" }),
      /needs both title and instructions/,
    );
    assert.equal(calls.length, 0);
  });

  it("pauses and resumes through the status gate", async () => {
    respond = () => ({ status: 200, body: { ticket: { ticket_id: "t1", title: "D", status: "backlog" } } });
    await exec({ action: "pause", task_id: "t1" });
    assert.deepEqual(
      { status: call(0).body.status, ticketId: call(0).body.ticketId },
      { status: "backlog", ticketId: "t1" },
    );
    await exec({ action: "resume", task_id: "t1" });
    assert.equal(call(1).body.status, "in_progress");
  });

  it("updates only the fields passed, and null cron makes it one-time", async () => {
    respond = () => ({ status: 200, body: { ticket: { ticket_id: "t1", title: "D", status: "in_progress" } } });
    await exec({ action: "update", task_id: "t1", cron: null });
    assert.deepEqual(call(0).body.cron, null);
    assert.equal("title" in call(0).body, false);
    assert.equal("start_at" in call(0).body, false);
    await assert.rejects(() => exec({ action: "update", task_id: "t1" }), /at least one of/);
  });

  it("needs a task_id for single-task actions", async () => {
    await assert.rejects(() => exec({ action: "delete" }), /needs task_id/);
    assert.equal(calls.length, 0);
  });

  it("deletes through the delete route and surfaces refusals verbatim", async () => {
    respond = () => ({ status: 200, body: { deleted: true, ticket_id: "t1" } });
    const out = await exec({ action: "delete", task_id: "t1" });
    assert.equal(call(0).url, `${API_URL}/api/runtime/tasks/delete`);
    assert.equal(call(0).body.ticketId, "t1");
    assert.equal(out.deleted, true);

    respond = () => ({
      status: 404,
      body: { error: "scheduled task not found — only its creator or an agent computer admin can delete it" },
    });
    await assert.rejects(
      () => exec({ action: "delete", task_id: "t9" }),
      /only its creator or an agent computer admin/,
    );
  });
});

describe("task_manage, own scope (auto-attached to every agent)", () => {
  type Out = { action: string; tasks: Array<Record<string, unknown>>; deleted?: boolean };
  const own = ownTaskManageTool("reporter");
  const exec = (input: Record<string, unknown>, ctx = webChat()) => run<Out>(own.execute, input, ctx);
  const ticket = { ticket: { ticket_id: "t1", title: "D", status: "in_progress" } };

  it("offers no way to name another agent", () => {
    const shape = (own.inputSchema as unknown as { shape: Record<string, unknown> }).shape;
    assert.equal("agent_slug" in shape, false);
    assert.equal("all_agents" in shape, false);
  });

  it("lists only its own tasks, whatever the input says", async () => {
    respond = () => ({ status: 200, body: { tickets: [] } });
    await exec({ action: "list", agent_slug: "payroll", all_agents: true });
    assert.equal(calls[0]?.body.assignedToMe, true);
    assert.equal(calls[0]?.body.assigneeAgentSlug, undefined);
    assert.equal(calls[0]?.body.agentSlug, "reporter");
  });

  it("creates for the agent it was built for, even when called as another agent's subagent", async () => {
    respond = () => ({ status: 201, body: ticket });
    await exec(
      { action: "create", title: "D", instructions: "Do it", cron: "0 0 * * *", agent_slug: "payroll" },
      webChat("leader"),
    );
    assert.deepEqual(calls[0]?.body.agent_slugs, ["reporter"]);
    assert.equal(calls[0]?.body.agentSlug, "reporter");
  });

  it("asks the control plane to check ownership on single-task actions", async () => {
    respond = () => ({ status: 200, body: ticket });
    await exec({ action: "pause", task_id: "t1" });
    await exec({ action: "update", task_id: "t1", title: "E" });
    respond = () => ({ status: 200, body: { deleted: true, ticket_id: "t1" } });
    await exec({ action: "delete", task_id: "t1" });
    assert.deepEqual(
      calls.map((c) => c.body.ownTaskOnly),
      [true, true, true],
    );
  });

  it("refuses to add or re-arm a task with no person behind the run, but can still list and stop", async () => {
    const taskRun = context("user-1", "reporter", { session_id: "s-1", trigger_kind: "task_ticket" });
    // Another agent's group post woke this run: the control plane stamps "agent".
    const agentMention = context("user-1", "reporter", {
      session_id: "s-1",
      background_run_id: "r-1",
      trigger_kind: "feed_channel",
      mention_author: "agent",
    });
    // An older control plane stamps nothing — that is not a person's mention either.
    const unstampedMention = context("user-1", "reporter", {
      session_id: "s-1",
      background_run_id: "r-1",
      trigger_kind: "feed_channel",
    });
    for (const ctx of [taskRun, agentMention, unstampedMention]) {
      for (const input of [
        { action: "create", title: "D", instructions: "Do it", cron: "0 0 * * *" },
        { action: "update", task_id: "t1", title: "E" },
        { action: "resume", task_id: "t1" },
      ]) {
        await assert.rejects(() => exec(input, ctx), /needs a person behind the request/);
      }
    }
    assert.equal(calls.length, 0);

    respond = () => ({ status: 200, body: ticket });
    await exec({ action: "pause", task_id: "t1" }, taskRun);
    await exec({ action: "list" }, taskRun);
    assert.equal(calls.length, 2);
  });

  it("creates a task from a mention a person wrote in a group or discussion", async () => {
    respond = () => ({ status: 201, body: ticket });
    const personMention = context("user-1", "reporter", {
      session_id: "s-1",
      background_run_id: "r-1",
      trigger_kind: "feed_channel",
      mention_author: "person",
    });
    await exec({ action: "create", title: "D", instructions: "Do it", cron: "0 0 * * *" }, personMention);
    assert.deepEqual(calls[0]?.body.agent_slugs, ["reporter"]);
    assert.equal(calls[0]?.body.actingUserId, "user-1");
  });

  it("the catalog tool is not limited to a live conversation", async () => {
    respond = () => ({ status: 201, body: ticket });
    const taskRun = context("user-1", "reporter", { trigger_kind: "task_ticket" });
    await run<Out>(
      scheduleManageTool.execute,
      { action: "create", title: "D", instructions: "Do it", cron: "0 0 * * *", agent_slug: "payroll" },
      taskRun,
    );
    assert.deepEqual(calls[0]?.body.agent_slugs, ["payroll"]);
    assert.equal(calls[0]?.body.ownTaskOnly, undefined);
  });

  it("is blocked inside an agent_assessment test run", async () => {
    const guarded = defaultTaskTools("reporter")[TASK_MANAGE_TOOL_ID];
    assert.ok(guarded);
    const assessment = context("user-1", "reporter", {
      session_id: "s-1",
      [ASSESSMENT_MODE_CONTEXT_KEY]: true,
    });
    await assert.rejects(
      async () => run<Out>(guarded.execute, { action: "list" }, assessment),
      /blocked in this run/,
    );
    assert.equal(calls.length, 0);
  });
});

describe("task_manage by default", () => {
  const shapeOf = (slug: string) => {
    const tool = defaultTaskTools(slug)[TASK_MANAGE_TOOL_ID];
    assert.ok(tool);
    return (tool.inputSchema as unknown as { shape: Record<string, unknown> }).shape;
  };

  it("gives a member's Project Manager any agent's tasks", () => {
    assert.equal("agent_slug" in shapeOf("project-manager-0123abcd"), true);
    assert.equal("all_agents" in shapeOf("project-manager-0123abcd"), true);
  });

  it("gives every other agent only its own", () => {
    for (const slug of ["reporter", "agent-manager-0123abcd", "administrator", "project-manager", "project-manager-0123abcd-2"]) {
      assert.equal("agent_slug" in shapeOf(slug), false, slug);
    }
  });
});
