import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";

import { canonicalToolIds } from "../tool-id-aliases.js";
import { listToolCatalog, projectManagerTools, resolveToolsByName } from "../tools.js";
import { TASK_ASSIGN_TOOL_ID, taskAssignTool } from "./task-assign.js";

const TENANT_ID = "tenant-1";
const SECRET = "gateway-secret";
const API_URL = "https://agent-os.example";

type Call = { url: string; body: Record<string, unknown> };

let calls: Call[] = [];
let respond: (call: Call) => { status: number; body: unknown };
const realFetch = globalThis.fetch;
const savedEnv: Record<string, string | undefined> = {};

type ToolContext = Parameters<NonNullable<typeof taskAssignTool.execute>>[1];

function context(userId: string | null, agentSlug = "project-manager"): ToolContext {
  return {
    agent: { agentId: agentSlug },
    requestContext: { get: (key: string) => (key === "user_id" ? userId ?? undefined : undefined) },
  } as unknown as ToolContext;
}

type Output = {
  action: string;
  tasks: {
    task_id: string;
    title: string;
    status: string;
    people: (string | null)[];
    requested_by: string | null;
    requested_by_you: boolean;
    assigned_to_you: boolean;
    due_at: string | null;
  }[];
  reminded?: (string | null)[];
  truncated?: boolean;
};

function run(input: unknown, ctx: ToolContext = context("user-1")): Promise<Output> {
  return (taskAssignTool.execute as unknown as (i: unknown, c: ToolContext) => Promise<Output>)(input, ctx);
}

const TICKET = {
  ticket_id: "t1",
  title: "Send the November invoices",
  description: "All of them, to accounting.",
  status: "backlog",
  start_at: "2026-12-12T09:00:00.000Z",
  people: ["Aya"],
  created_by_name: "Wei",
  created_by_me: true,
  assigned_to_me: false,
  updated_at: "2026-12-11T05:00:00.000Z",
};

beforeEach(() => {
  calls = [];
  respond = () => ({ status: 200, body: { ticket: TICKET } });
  for (const key of ["TENANT_ID", "FUNFO_GATEWAY_SECRET", "APP_URL"]) {
    savedEnv[key] = process.env[key];
  }
  process.env.TENANT_ID = TENANT_ID;
  process.env.FUNFO_GATEWAY_SECRET = SECRET;
  process.env.APP_URL = API_URL;
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const call = {
      url: String(url),
      body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
    };
    calls.push(call);
    const { status, body } = respond(call);
    return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe("task_assign registration", () => {
  it("resolves through the registry and is listed in the catalog", () => {
    assert.deepEqual(Object.keys(resolveToolsByName([TASK_ASSIGN_TOOL_ID], { agentSlug: "aya" })), [
      TASK_ASSIGN_TOOL_ID,
    ]);
    assert.ok(listToolCatalog().some((entry) => entry.id === TASK_ASSIGN_TOOL_ID));
  });

  it("replaces the four board tools for agents that still list them", () => {
    const stored = ["project_task_list", "project_task_create", "task_comment", "group_post"];
    assert.deepEqual(Object.keys(resolveToolsByName(canonicalToolIds(stored), { agentSlug: "sam" })).sort(), [
      "group_post",
      TASK_ASSIGN_TOOL_ID,
    ]);
    for (const old of ["project_task_list", "project_task_create", "project_task_update", "project_task_comment"]) {
      assert.ok(!listToolCatalog().some((entry) => entry.id === old), `${old} left the catalog`);
    }
  });

  it("comes with a member's Project Manager, and with no other agent", () => {
    assert.deepEqual(Object.keys(projectManagerTools("project-manager-57be4893")), [TASK_ASSIGN_TOOL_ID]);
    assert.deepEqual(Object.keys(projectManagerTools("agent-manager-57be4893")), []);
    assert.deepEqual(Object.keys(projectManagerTools("cody")), []);
  });
});

describe("task_assign fails closed", () => {
  it("refuses without a member behind the chat, before reaching the control plane", async () => {
    await assert.rejects(() => run({ action: "list" }, context(null)), /only available in a chat with a member/);
    assert.equal(calls.length, 0);
  });

  it("refuses when the agent computer has no route to the control plane", async () => {
    delete process.env.APP_URL;
    delete process.env.FUNFO_AUDIT_INGEST_URL;
    await assert.rejects(() => run({ action: "list" }), /no route to them/);
    assert.equal(calls.length, 0);
  });

  it("passes an ambiguous name back verbatim, so the agent asks", async () => {
    respond = () => ({
      status: 409,
      body: { error: '"Aya" matches several members: Aya Sato, Aya Mori. Ask the person you are helping which one they mean' },
    });
    await assert.rejects(
      () => run({ action: "assign", title: "X", person: "Aya" }),
      /task_assign failed: "Aya" matches several members: Aya Sato, Aya Mori/,
    );
  });

  it("checks each action's required fields before calling", async () => {
    await assert.rejects(() => run({ action: "assign" }), /needs a title/);
    await assert.rejects(() => run({ action: "update", title: "X" }), /needs task_id/);
    await assert.rejects(() => run({ action: "update", task_id: "t1" }), /needs at least one of/);
    await assert.rejects(() => run({ action: "update", task_id: "t1", person: "  " }), /cannot be empty/);
    await assert.rejects(() => run({ action: "remind", task_id: "t1" }), /needs a message/);
    assert.equal(calls.length, 0);
  });
});

describe("task_assign actions", () => {
  it("assign gives the task to the named person, due when asked", async () => {
    const out = await run({
      action: "assign",
      title: " Send the November invoices ",
      details: "All of them, to accounting.",
      person: "Aya",
      due_at: "2026-12-12T09:00:00Z",
    });
    assert.equal(calls[0]!.url, `${API_URL}/api/runtime/tasks/create`);
    assert.deepEqual(calls[0]!.body, {
      tenantId: TENANT_ID,
      actingUserId: "user-1",
      agentSlug: "project-manager",
      title: "Send the November invoices",
      description: "All of them, to accounting.",
      people: ["Aya"],
      agent_slugs: [],
      start_at: "2026-12-12T09:00:00Z",
    });
    assert.deepEqual(out.tasks[0], {
      task_id: "t1",
      title: "Send the November invoices",
      details: "All of them, to accounting.",
      status: "open",
      people: ["Aya"],
      requested_by: "Wei",
      requested_by_you: true,
      assigned_to_you: false,
      due_at: "2026-12-12T09:00:00.000Z",
      updated_at: "2026-12-11T05:00:00.000Z",
    });
  });

  it("assign with nobody named is the person's own to-do", async () => {
    await run({ action: "assign", title: "Renew the domain" });
    assert.equal("people" in calls[0]!.body, false);
    assert.deepEqual(calls[0]!.body.agent_slugs, []);
  });

  it("list asks for open tasks between people, from either side", async () => {
    respond = () => ({ status: 200, body: { tickets: [TICKET, { nope: true }], truncated: false } });
    const out = await run({ action: "list", show: "waiting_on_others" });
    assert.equal(calls[0]!.url, `${API_URL}/api/runtime/tasks/list`);
    assert.deepEqual(calls[0]!.body, {
      tenantId: TENANT_ID,
      actingUserId: "user-1",
      agentSlug: "project-manager",
      peopleOnly: true,
      openOnly: true,
      show: "waiting_on_others",
      limit: 25,
    });
    assert.equal(out.tasks.length, 1);

    await run({ action: "list", include_done: true, show: "all" });
    assert.equal(calls[1]!.body.openOnly, false);
    assert.equal("show" in calls[1]!.body, false);
  });

  it("update changes only what was given, and never an agent's task", async () => {
    await run({ action: "update", task_id: " t1 ", status: "done", due_at: null, person: "Ken" });
    assert.equal(calls[0]!.url, `${API_URL}/api/runtime/tasks/update`);
    assert.deepEqual(calls[0]!.body, {
      tenantId: TENANT_ID,
      actingUserId: "user-1",
      agentSlug: "project-manager",
      status: "done",
      start_at: null,
      people: ["Ken"],
      ticketId: "t1",
      peopleOnly: true,
    });
  });

  it("update maps the tool's statuses onto the task's", async () => {
    await run({ action: "update", task_id: "t1", status: "open" });
    await run({ action: "update", task_id: "t1", status: "in_progress" });
    assert.deepEqual(
      calls.map((call) => call.body.status),
      ["backlog", "in_progress"],
    );
  });

  it("remind posts the message and says who it reached", async () => {
    respond = () => ({ status: 200, body: { reminded: ["Aya"], comment_id: "c1" } });
    const out = await run({ action: "remind", task_id: "t1", message: "明日が期限です。" });
    assert.equal(calls[0]!.url, `${API_URL}/api/runtime/tasks/remind`);
    assert.deepEqual(calls[0]!.body, {
      tenantId: TENANT_ID,
      actingUserId: "user-1",
      agentSlug: "project-manager",
      ticketId: "t1",
      message: "明日が期限です。",
    });
    assert.deepEqual(out, { action: "remind", tasks: [], reminded: ["Aya"] });
  });
});
