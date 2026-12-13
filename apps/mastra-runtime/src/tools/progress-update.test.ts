import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readRunProgress, withBackgroundRunIdentity } from "../background-run-progress.js";
import { afterEach, beforeEach, describe, it } from "node:test";

import { setLiveAgents } from "../live-agents.js";
import { listToolCatalog, resolveToolsByName } from "../tools.js";
import {
  __clearProgressUpdateState,
  PROGRESS_UPDATE_TOOL_ID,
  progressUpdateTool,
} from "./progress-update.js";

type ToolContext = Parameters<NonNullable<typeof progressUpdateTool.execute>>[1];
type Output = { delivered: "channel" | "task" | "run" | "none"; note?: string };

function run(input: unknown, ctx: ToolContext): Promise<Output> {
  return (progressUpdateTool.execute as (i: unknown, c: ToolContext) => Promise<Output>)(
    input,
    ctx,
  );
}

/**
 * Build a tool context whose requestContext serves the given entries — the
 * same `{ get }` surface the real pipeline provides (see tasks.test.ts).
 */
function context(entries: Record<string, unknown>, agentSlug = "assistant"): ToolContext {
  return {
    agent: { agentId: agentSlug },
    requestContext: { get: (key: string) => entries[key] },
  } as unknown as ToolContext;
}

/** A live-agent registry entry exposing one channel adapter's postMessage. */
function liveAgentWithAdapter(
  platform: string,
  postMessage: (threadId: string, message: string) => Promise<unknown>,
): unknown {
  return { getChannels: () => ({ adapters: { [platform]: { postMessage } } }) };
}

const TENANT_ID = "tenant-1";
const SECRET = "gateway-secret";
const API_URL = "https://agent-os.example";

let fetchCalls: { url: string; body: Record<string, unknown> }[] = [];
let respond: () => { status: number; body: unknown };
const realFetch = globalThis.fetch;
const savedEnv: Record<string, string | undefined> = {};

let root: string;
beforeEach(async () => {
  __clearProgressUpdateState();
  setLiveAgents(new Map());
  fetchCalls = [];
  respond = () => ({ status: 200, body: { posted: true, comments: [] } });
  for (const key of ["TENANT_ID", "FUNFO_GATEWAY_SECRET", "APP_URL", "MASTRA_ROOT"]) {
    savedEnv[key] = process.env[key];
  }
  root = await mkdtemp(join(tmpdir(), "progress-tool-"));
  process.env.MASTRA_ROOT = root;
  process.env.TENANT_ID = TENANT_ID;
  process.env.FUNFO_GATEWAY_SECRET = SECRET;
  process.env.APP_URL = API_URL;
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    fetchCalls.push({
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

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
  globalThis.fetch = realFetch;
  setLiveAgents(new Map());
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe("registration", () => {
  it("resolves through the runtime tool registry and appears in the catalog", () => {
    const resolved = resolveToolsByName([PROGRESS_UPDATE_TOOL_ID], { agentSlug: "assistant" });
    assert.ok(resolved[PROGRESS_UPDATE_TOOL_ID]);
    const entry = listToolCatalog().find((item) => item.id === PROGRESS_UPDATE_TOOL_ID);
    assert.ok(entry, "catalog entry missing");
    assert.equal(entry.category, "Communication");
  });
});

describe("channel delivery", () => {
  const channel = { platform: "lark", threadId: "lark:chat-1:root-1", messageId: "om_1" };

  it("posts the notice through the conversation's adapter immediately", async () => {
    const posts: { threadId: string; message: string }[] = [];
    setLiveAgents(
      new Map([
        [
          "assistant",
          liveAgentWithAdapter("lark", async (threadId, message) => {
            posts.push({ threadId, message });
            return {};
          }),
        ],
      ]),
    );
    const out = await run(
      { message: "Looking through the reports now — this may take a few minutes." },
      context({ channel }),
    );
    assert.equal(out.delivered, "channel");
    assert.deepEqual(posts, [
      {
        threadId: "lark:chat-1:root-1",
        message: "Looking through the reports now — this may take a few minutes.",
      },
    ]);
  });

  it("is once per inbound message: the second call posts nothing", async () => {
    let posts = 0;
    setLiveAgents(
      new Map([["assistant", liveAgentWithAdapter("lark", async () => (posts += 1))]]),
    );
    const first = await run({ message: "One moment." }, context({ channel }));
    const second = await run({ message: "Still going." }, context({ channel }));
    assert.equal(first.delivered, "channel");
    assert.equal(second.delivered, "none");
    assert.equal(posts, 1);
  });

  it("a NEW inbound message gets its own heads-up", async () => {
    let posts = 0;
    setLiveAgents(
      new Map([["assistant", liveAgentWithAdapter("lark", async () => (posts += 1))]]),
    );
    await run({ message: "One moment." }, context({ channel }));
    const next = await run(
      { message: "One moment." },
      context({ channel: { ...channel, messageId: "om_2" } }),
    );
    assert.equal(next.delivered, "channel");
    assert.equal(posts, 2);
  });

  it("a failed post releases the cap so a later retry can still send", async () => {
    let attempt = 0;
    setLiveAgents(
      new Map([
        [
          "assistant",
          liveAgentWithAdapter("lark", async () => {
            attempt += 1;
            if (attempt === 1) throw new Error("rate limited");
            return {};
          }),
        ],
      ]),
    );
    await assert.rejects(
      run({ message: "One moment." }, context({ channel })),
      /could not be delivered/,
    );
    const retry = await run({ message: "One moment." }, context({ channel }));
    assert.equal(retry.delivered, "channel");
  });

  it("throws an actionable error when the platform's adapter is not connected", async () => {
    setLiveAgents(new Map());
    await assert.rejects(
      run({ message: "One moment." }, context({ channel })),
      /not connected right now/,
    );
  });
});

describe("Task delivery", () => {
  const ticketContext = {
    task_ticket_id: "ticket-9",
    background_run_id: "bg-run-1",
    user_id: "user-1",
  };

  it("posts a comment on the Task through the same route as task_comment", async () => {
    const out = await run(
      { message: "Working through the export — back with the summary shortly." },
      context(ticketContext),
    );
    assert.equal(out.delivered, "task");
    assert.equal(fetchCalls.length, 1);
    assert.equal(fetchCalls[0]!.url, `${API_URL}/api/runtime/tasks/comment`);
    assert.equal(fetchCalls[0]!.body.ticketId, "ticket-9");
    assert.equal(fetchCalls[0]!.body.actingUserId, "user-1");
    assert.equal(
      fetchCalls[0]!.body.body,
      "Working through the export — back with the summary shortly.",
    );
  });

  it("is once per run", async () => {
    const first = await run({ message: "One moment." }, context(ticketContext));
    const second = await run({ message: "Still going." }, context(ticketContext));
    assert.equal(first.delivered, "task");
    assert.equal(second.delivered, "none");
    assert.equal(fetchCalls.length, 1);
  });

  it("a rejected comment releases the cap and surfaces the reason", async () => {
    respond = () => ({ status: 404, body: { error: "task not found" } });
    await assert.rejects(
      run({ message: "One moment." }, context(ticketContext)),
      /task not found/,
    );
    respond = () => ({ status: 200, body: { posted: true } });
    const retry = await run({ message: "One moment." }, context(ticketContext));
    assert.equal(retry.delivered, "task");
  });

  it("channel context wins when a run somehow carries both", async () => {
    // The channel key is checked first: a channel-originated turn that also
    // touches a Task should notify the person in the chat, not the board.
    setLiveAgents(
      new Map([["assistant", liveAgentWithAdapter("lark", async () => ({}))]]),
    );
    const out = await run(
      { message: "One moment." },
      context({
        ...ticketContext,
        channel: { platform: "lark", threadId: "lark:chat-1:r", messageId: "om_9" },
      }),
    );
    assert.equal(out.delivered, "channel");
    assert.equal(fetchCalls.length, 0);
  });
});

describe("surfaces with live progress", () => {
  it("web chat (no channel, no Task) is a friendly no-op", async () => {
    const out = await run({ message: "One moment." }, context({ user_id: "user-1" }));
    assert.equal(out.delivered, "none");
    assert.match(out.note ?? "", /progress live/);
  });

  it("an all-whitespace message sends nothing", async () => {
    const out = await run({ message: "   " }, context({ user_id: "user-1" }));
    assert.equal(out.delivered, "none");
  });
});


describe("durable background delivery", () => {
  const runContext = (extra: Record<string, unknown> = {}) => context(withBackgroundRunIdentity({ trigger_kind: "project_artifact", ...extra }, "runtime-run", "assistant"));

  it("persists a compact status without posting a message or exposing execution output", async () => {
    const ctx = runContext();
    assert.equal((await run({ message: "Reading the project files" }, ctx)).delivered, "run");
    assert.equal((await readRunProgress(root, "runtime-run"))?.message, "Reading the project files");
    assert.equal((await run({ message: "Too soon" }, ctx)).delivered, "none");
    assert.equal(fetchCalls.length, 0);
  });

  it("keeps the Task heads-up while also saving its run status", async () => {
    const ctx = runContext({ task_ticket_id: "ticket", user_id: "user" });
    assert.equal((await run({ message: "Reviewing the report" }, ctx)).delivered, "task");
    assert.equal((await readRunProgress(root, "runtime-run"))?.message, "Reviewing the report");
    assert.equal((await run({ message: "Too soon" }, ctx)).delivered, "none");
    assert.equal(fetchCalls.length, 1);
  });

  it("does not let a caller choose a different progress target", async () => {
    await run({ message: "Reading files", runId: "someone-else" }, runContext());
    assert.equal(await readRunProgress(root, "someone-else"), null);
    assert.equal((await readRunProgress(root, "runtime-run"))?.message, "Reading files");
  });

  it("guards explicitly attached notices in hidden assessments as well", async () => {
    const resolved = resolveToolsByName([PROGRESS_UPDATE_TOOL_ID], { agentSlug: "assistant" });
    const execute = resolved[PROGRESS_UPDATE_TOOL_ID]!.execute!;
    await assert.rejects(async () => execute({ message: "Should not escape" }, runContext({ assessment_mode: true, task_ticket_id: "ticket", user_id: "user" })), /blocked in this run/);
    assert.equal(fetchCalls.length, 0);
    assert.equal(await readRunProgress(root, "runtime-run"), null);
  });
});
