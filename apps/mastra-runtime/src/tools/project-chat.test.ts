import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";

import { knownRuntimeToolIds, projectChatTools } from "../tools.js";
import { PROJECT_CHAT_POST_TOOL_ID, projectChatPostTool } from "./project-chat.js";

const API_URL = "https://agent-os.example";

type Call = { url: string; body: Record<string, unknown> };

let calls: Call[] = [];
let respond: () => { status: number; body: unknown };
const realFetch = globalThis.fetch;
const savedEnv: Record<string, string | undefined> = {};

type ToolContext = Parameters<NonNullable<typeof projectChatPostTool.execute>>[1];

function context(values: Record<string, string | undefined>): ToolContext {
  return {
    agent: { agentId: "ads-reporter" },
    requestContext: { get: (key: string) => values[key] },
  } as unknown as ToolContext;
}

function post(input: unknown, ctx: ToolContext): Promise<Record<string, unknown>> {
  return (projectChatPostTool.execute as (i: unknown, c: ToolContext) => Promise<Record<string, unknown>>)(
    input,
    ctx,
  );
}

beforeEach(() => {
  calls = [];
  respond = () => ({
    status: 201,
    body: {
      message: { id: "m1", created_at: "2026-12-10T09:00:00Z" },
      project: { id: "p1", name: "Google Ads" },
    },
  });
  for (const key of ["TENANT_ID", "FUNFO_GATEWAY_SECRET", "APP_URL"]) savedEnv[key] = process.env[key];
  process.env.TENANT_ID = "tenant-1";
  process.env.FUNFO_GATEWAY_SECRET = "gateway-secret";
  process.env.APP_URL = API_URL;
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown> });
    const { status, body } = respond();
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

describe("project_chat_post", () => {
  it("is a runtime tool, attached by Project membership", () => {
    assert.ok(knownRuntimeToolIds().has(PROJECT_CHAT_POST_TOOL_ID));
    assert.deepEqual(Object.keys(projectChatTools()), [PROJECT_CHAT_POST_TOOL_ID]);
  });

  it("posts as the agent, for the person behind the run", async () => {
    const result = await post(
      { project_id: " p1 ", body: "Weekly report: spend is on plan." },
      context({ user_id: "u1", agent_turn_id: "turn-1" }),
    );
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.url, `${API_URL}/api/runtime/projects/chat-post`);
    assert.deepEqual(calls[0]?.body, {
      tenantId: "tenant-1",
      actingUserId: "u1",
      agentSlug: "ads-reporter",
      projectId: "p1",
      body: "Weekly report: spend is on plan.",
      turnId: "turn-1",
    });
    assert.deepEqual(result, {
      message_id: "m1",
      project_id: "p1",
      project_name: "Google Ads",
      created_at: "2026-12-10T09:00:00Z",
    });
  });

  it("needs a person behind the call", async () => {
    await assert.rejects(post({ project_id: "p1", body: "hi" }, context({})), /authenticated chat/);
    assert.equal(calls.length, 0);
  });

  it("passes on why Agent OS refused", async () => {
    respond = () => ({
      status: 403,
      body: { error: 'you are not a member of the Project "Google Ads"' },
    });
    await assert.rejects(
      post({ project_id: "p1", body: "hi" }, context({ user_id: "u1" })),
      /project_chat_post failed: you are not a member of the Project "Google Ads"/,
    );
  });
});
