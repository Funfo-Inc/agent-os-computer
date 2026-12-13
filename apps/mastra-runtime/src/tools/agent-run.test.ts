import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

import {
  AGENT_DIRECTORY_TOOL_ID,
  AGENT_RUN_TOOL_ID,
  agentDirectoryAnswer,
  agentDirectoryTool,
  agentRunTool,
  buildDispatchContext,
  cancelDispatch,
  DISPATCH_PROGRESS_MARKER,
  dispatchableAgents,
  dispatchDepthOf,
  formatDispatchRoster,
  liveDispatchIds,
  MAX_DISPATCH_DEPTH,
  MAX_DIRECTORY_DESCRIPTION_CHARS,
  MAX_DIRECTORY_ENTRIES,
  MAX_DISPATCH_ROSTER_ENTRIES,
  nestedProgressOfChunk,
  stepArgsOfChunk,
  toolNameOfChunk,
  withAgentDirectory,
} from "./agent-run";
import { dispatchProgressSchema, type DispatchProgress } from "./dispatch-progress";
import { setLiveAgents } from "../live-agents";
import { withDispatchConversation } from "./dispatch-conversations";
import { configureDispatchPool } from "./dispatch-pool";

// Exercises the tool body directly (input, context) the way the agentic loop
// calls it. The runtime's own admin routes are stubbed via global fetch; env
// via process.env. APP_URL is cleared so loadEnv() yields no control-plane
// URL — the standalone path where requireActingScope allows the operator.

function contextWith(
  entries: Record<string, unknown>,
  agentSlug?: string,
): unknown {
  const map = new Map(Object.entries(entries));
  return {
    requestContext: { get: (key: string) => map.get(key) },
    ...(agentSlug ? { agent: { agentId: agentSlug } } : {}),
  };
}

function reader(entries: Record<string, unknown>): { get: (key: string) => unknown } {
  const map = new Map(Object.entries(entries));
  return { get: (key: string) => map.get(key) };
}

const textStart = (id: string) => ({ type: "text-start", payload: { id } });
const textDelta = (id: string, text: string) => ({ type: "text-delta", payload: { id, text } });
const textEnd = (id: string) => ({ type: "text-end", payload: { id } });
const toolCall = (name: string) => ({ type: "tool-call", payload: { toolName: name, toolCallId: "t1" } });

const realFetch = globalThis.fetch;
const savedEnv: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const key of ["TENANT_ID", "FUNFO_GATEWAY_SECRET", "APP_URL", "AUDIT_INGEST_URL"]) {
    savedEnv[key] = process.env[key];
  }
  process.env.TENANT_ID = "00000000-0000-0000-0000-00000000t3st";
  process.env.FUNFO_GATEWAY_SECRET = "test-secret";
  delete process.env.APP_URL;
  delete process.env.AUDIT_INGEST_URL;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  setLiveAgents(new Map());
  configureDispatchPool();
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

// ---------------------------------------------------------------------------
// dispatchDepthOf / buildDispatchContext
// ---------------------------------------------------------------------------

test("dispatchDepthOf: absent, numeric, stringly, and garbage depths", () => {
  assert.equal(dispatchDepthOf(undefined), 0);
  assert.equal(dispatchDepthOf(reader({})), 0);
  assert.equal(dispatchDepthOf(reader({ agent_run_depth: 1 })), 1);
  assert.equal(dispatchDepthOf(reader({ agent_run_depth: "2" })), 2);
  assert.equal(dispatchDepthOf(reader({ agent_run_depth: "banana" })), 0);
  assert.equal(dispatchDepthOf(reader({ agent_run_depth: -3 })), 0);
});

test("buildDispatchContext forwards identity, stamps markers, drops the rest", () => {
  const out = buildDispatchContext({
    reader: reader({
      tenant_id: "t-1",
      user_id: "u-1",
      user_email: "owner@x.test",
      caller_email: "caller@x.test",
      caller_name: "Cal Ler",
      locale: "ja",
      // Published by the prompt assembly on the PARENT's turn — the child's
      // Dispatch context block names the dispatcher with it.
      agent_name: "リーダー",
      // Must NOT be forwarded: the child gets a clean context.
      attachments: [{ drive_object_id: "d1" }],
      delegation: { mode: "workflow" },
      task_ticket_id: "ticket-9",
      session_id: "parent-session",
    }),
    parentSlug: "leader",
    threadId: "agent-run-abc",
  });

  assert.equal(out.tenant_id, "t-1");
  assert.equal(out.user_id, "u-1");
  assert.equal(out.user_email, "owner@x.test");
  assert.equal(out.caller_email, "caller@x.test");
  assert.equal(out.caller_name, "Cal Ler");
  assert.equal(out.locale, "ja");
  // Fresh thread: the dispatching user owns it.
  assert.equal(out.owner_user_id, "u-1");
  assert.equal(out.owner_email, "caller@x.test");
  assert.equal(out.owner_name, "Cal Ler");
  // Dispatch markers.
  assert.equal(out.session_id, "agent-run-abc");
  assert.equal(out.trigger_kind, "agent_dispatch");
  assert.equal(out.agent_run_depth, 1);
  assert.equal(out.agent_run_parent_agent, "leader");
  assert.equal(out.agent_run_parent_agent_name, "リーダー");
  // Parent-turn residue stays behind.
  assert.equal(out.attachments, undefined);
  assert.equal(out.delegation, undefined);
  assert.equal(out.task_ticket_id, undefined);
});

test("buildDispatchContext increments an existing depth", () => {
  const out = buildDispatchContext({
    reader: reader({ agent_run_depth: 1, user_id: "u-1" }),
    parentSlug: "worker",
    threadId: "agent-run-x",
  });
  assert.equal(out.agent_run_depth, 2);
  // No published parent name → slug-only; the key stays absent, not "".
  assert.equal(out.agent_run_parent_agent_name, undefined);
});

// ---------------------------------------------------------------------------
// agent_run (tool body): the child runs in-process via the live registry;
// nothing is enqueued and no run record exists.
// ---------------------------------------------------------------------------

type Executable = { execute?: unknown };
async function run<T>(tool: Executable, input: unknown, context: unknown): Promise<T> {
  const execute = tool.execute as (input: unknown, context: unknown) => Promise<T>;
  return execute(input, context);
}

type DispatchResult = {
  progress: DispatchProgress;
  agent: string;
  thread_id: string;
  status: string;
  result_text: string | null;
  error: string | null;
  note: string;
};

/** Model only the memory endpoints, including persisted dispatch bindings. */
function stubInlineFetch(threads = new Map<string, Record<string, unknown>>()): string[] {
  const calls: string[] = [];
  globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
    calls.push(`${init?.method ?? "GET"} ${String(url)}`);
    const uri = new URL(String(url));
    assert.ok(uri.pathname.startsWith("/api/memory/threads"));
    if (init?.method === "POST") {
      const body = JSON.parse(String(init.body));
      const thread = { ...body, id: body.threadId };
      threads.set(thread.id, thread);
      return Response.json(thread, { status: 201 });
    }
    const thread = threads.get(uri.pathname.split("/").at(-1)!);
    return Response.json(thread ?? { error: "Not found" }, { status: thread ? 200 : 404 });
  }) as typeof fetch;
  return calls;
}

function streamOf(chunks: unknown[]): ReadableStream<unknown> {
  return new ReadableStream<unknown>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
}

type StreamCall = { messages: unknown; options: Record<string, unknown> };

function fakeAgent(chunks: unknown[], seen: StreamCall[] = []): { stream: unknown } {
  return {
    stream: async (messages: unknown, options?: Record<string, unknown>) => {
      seen.push({ messages, options: options ?? {} });
      return { fullStream: streamOf(chunks) };
    },
  };
}

test("agent_run runs the dispatch inline and returns the finished answer", async () => {
  const calls = stubInlineFetch();
  const seen: StreamCall[] = [];
  setLiveAgents(
    new Map([
      [
        "researcher",
        fakeAgent(
          [
            textStart("m1"),
            textDelta("m1", "Let me check."),
            textEnd("m1"),
            toolCall("read_file"),
            textStart("m1"),
            textDelta("m1", "Doc has 12 links."),
            textEnd("m1"),
          ],
          seen,
        ),
      ],
    ]),
  );

  const result = await run<DispatchResult>(
    agentRunTool,
    { slug: "researcher", prompt: "Count the links in the doc. Reply with the total.", max_steps: 12 },
    contextWith({ user_id: "u-1", tenant_id: "t-1" }, "leader"),
  );

  assert.equal(result.status, "succeeded");
  // The answer is everything said after the run's last tool call: narration
  // before the tool call is not the reply.
  assert.equal(result.result_text, "Doc has 12 links.");
  assert.equal(result.error, null);
  assert.match(result.note, /finished/);
  assert.match(result.note, /Never show the user statuses/);
  assert.ok(!calls.some((c) => c.includes("/admin/background-runs")));
  // The fresh memory thread is still pre-created for the child's transcript.
  assert.ok(calls.some((c) => c.includes("/api/memory/threads") && c.includes("agentId=researcher")));

  // The child got the self-contained prompt on a fresh dispatch thread, with
  // forwarded identity, the step cap, and an abort signal wired to the turn.
  assert.equal(seen.length, 1);
  const call = seen[0];
  assert.ok(call);
  assert.deepEqual(call.messages, [
    { role: "user", content: "Count the links in the doc. Reply with the total." },
  ]);
  const options = call.options;
  assert.equal(options.maxSteps, 12);
  const memory = options.memory as Record<string, unknown>;
  assert.match(String(memory.thread), /^agent-run-/);
  assert.equal(memory.resource, "u-1");
  assert.equal(memory.thread, result.thread_id);
  assert.ok(options.abortSignal instanceof AbortSignal);
  const rc = options.requestContext as { get: (key: string) => unknown };
  assert.equal(rc.get("trigger_kind"), "agent_dispatch");
  assert.equal(rc.get("agent_run_depth"), 1);
  assert.equal(rc.get("agent_run_parent_agent"), "leader");
  assert.equal(rc.get("user_id"), "u-1");
});

test("agent_run continues a conversation with feedback but starts a separate one when omitted", async () => {
  const calls = stubInlineFetch();
  const seen: StreamCall[] = [];
  setLiveAgents(new Map([["researcher", fakeAgent([textDelta("m1", "Which region?")], seen)]]));
  const context = contextWith({ user_id: "u-1", session_id: "parent-chat" }, "leader");
  const first = await run<DispatchResult>(agentRunTool, { slug: "researcher", prompt: "Draft a market report." }, context);
  const second = await run<DispatchResult>(agentRunTool, {
    slug: "researcher", prompt: "Japan. Start with an outline.", thread_id: first.thread_id,
  }, context);
  const separate = await run<DispatchResult>(agentRunTool, { slug: "researcher", prompt: "Another project." }, context);
  assert.equal(second.thread_id, first.thread_id);
  assert.notEqual(separate.thread_id, first.thread_id);
  assert.equal(calls.filter((c) => c.startsWith("POST")).length, 2);
  assert.equal(calls.filter((c) => c.startsWith("GET")).length, 1);
  assert.deepEqual(seen[1]!.messages, [{ role: "user", content: "Japan. Start with an outline." }]);
  for (const call of seen.slice(0, 2)) {
    const rc = call.options.requestContext as { get(key: string): unknown };
    assert.equal(rc.get("session_id"), first.thread_id);
    assert.equal(rc.get("agent_run_depth"), 1, "sequential exchanges are not nested dispatches");
  }
  assert.match(second.note, /answer clarification questions/);
  assert.match(second.note, /thread_id/);
});

test("agent_run refuses a continuation from a different caller, agent pair or originating chat", async () => {
  stubInlineFetch();
  const seen: StreamCall[] = [];
  const child = fakeAgent([textDelta("m1", "Draft")], seen);
  setLiveAgents(new Map([["researcher", child], ["designer", child]]));
  const context = contextWith({ user_id: "u-1", session_id: "parent-chat" }, "leader");
  const first = await run<DispatchResult>(agentRunTool, { slug: "researcher", prompt: "Draft" }, context);
  for (const candidate of [
    { slug: "designer", context },
    { slug: "researcher", context: contextWith({ user_id: "u-2", session_id: "parent-chat" }, "leader") },
    { slug: "researcher", context: contextWith({ user_id: "u-1", session_id: "parent-chat" }, "writer") },
    { slug: "researcher", context: contextWith({ user_id: "u-1", session_id: "other-chat" }, "leader") },
  ]) {
    await assert.rejects(run(agentRunTool, {
      slug: candidate.slug, prompt: "Read the draft", thread_id: first.thread_id,
    }, candidate.context), /does not belong/);
  }
  assert.equal(seen.length, 1, "rejected conversations must never reach the model");
});

test("agent_run rejects malformed, missing and unmarked legacy threads before running", async () => {
  const threads = new Map<string, Record<string, unknown>>();
  stubInlineFetch(threads);
  const seen: StreamCall[] = [];
  setLiveAgents(new Map([["researcher", fakeAgent([], seen)]]));
  const context = contextWith({ user_id: "u-1", session_id: "parent-chat" }, "leader");
  const threadId = "agent-run-12345678-1234-1234-1234-123456789abc";
  const invalid = await run(agentRunTool, { slug: "researcher", prompt: "Continue", thread_id: "ordinary-chat" }, context);
  assert.match(JSON.stringify(invalid), /validation/i);
  await assert.rejects(run(agentRunTool, { slug: "researcher", prompt: "Continue", thread_id: threadId }, context), /unavailable here/);
  threads.set(threadId, { id: threadId, resourceId: "u-1", metadata: { source: "agent_dispatch" } });
  await assert.rejects(run(agentRunTool, { slug: "researcher", prompt: "Continue", thread_id: threadId }, context), /does not belong/);
  assert.equal(seen.length, 0);
});

test("agent_run never starts work when its conversation cannot be persisted", async () => {
  globalThis.fetch = async () => Response.json({ error: "Unavailable" }, { status: 503 });
  const seen: StreamCall[] = [];
  setLiveAgents(new Map([["researcher", fakeAgent([], seen)]]));
  await assert.rejects(run(agentRunTool, { slug: "researcher", prompt: "Do work" }, contextWith({ user_id: "u-1" }, "leader")), /could not save.*503/);
  assert.equal(seen.length, 0);
});

test("a conversation allows one active exchange and releases it after a failure", async () => {
  let rejectTurn!: (reason: Error) => void;
  const pending = new Promise<void>((_resolve, reject) => { rejectTurn = reject; });
  const turn = withDispatchConversation("locked-thread", () => pending);
  await assert.rejects(withDispatchConversation("locked-thread", async () => "overlap"), /turn in progress/);
  rejectTurn(new Error("stopped"));
  await assert.rejects(turn, /stopped/);
  assert.equal(await withDispatchConversation("locked-thread", async () => "next reply"), "next reply");
});

test("agent_run recalls real stored exchanges after rebuilding the child agent", async () => {
  // Use real agent + memory + SQLite; only the model and local HTTP transport
  // are simulated. This catches lost history, duplicate messages and metadata
  // being overwritten by the framework's own message persistence.
  const { Agent } = await import("@mastra/core/agent");
  const { Memory } = await import("@mastra/memory");
  const { LibSQLStore } = await import("@mastra/libsql");
  const { MockLanguageModelV3 } = await import("ai/test");
  const { agentScopedStorage } = await import("../agent-scoped-storage");
  const store = new LibSQLStore({ id: "dispatch-history-test", url: ":memory:" });
  await store.init();
  const memoryFor = () => new Memory({
    storage: agentScopedStorage(store, "researcher"),
    options: { lastMessages: 30, generateTitle: false },
  });
  let memory = memoryFor();
  globalThis.fetch = async (url, init) => {
    const uri = new URL(String(url));
    assert.ok(uri.pathname.startsWith("/api/memory/threads"));
    const thread = init?.method === "POST"
      ? await memory.createThread(JSON.parse(String(init.body)))
      : await memory.getThreadById({ threadId: uri.pathname.split("/").at(-1)! });
    return Response.json(thread, { status: thread ? 200 : 404 });
  };
  const model = new MockLanguageModelV3({
    doStream: async () => ({
      stream: new ReadableStream({
        start(controller) {
          controller.enqueue({ type: "stream-start", warnings: [] });
          controller.enqueue({ type: "text-start", id: "reply" });
          controller.enqueue({ type: "text-delta", id: "reply", delta: "Which region should I cover?" });
          controller.enqueue({ type: "text-end", id: "reply" });
          controller.enqueue({ type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage: {
            inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
            outputTokens: { total: 1, text: 1, reasoning: 0 },
          } });
          controller.close();
        },
      }),
    }),
  });
  const register = () => setLiveAgents(new Map([["researcher", new Agent({
    id: "researcher", name: "Researcher", instructions: "Help with research.", model, memory,
  })]]));
  register();
  const context = contextWith({ user_id: "u-1", session_id: "parent-chat" }, "leader");
  const first = await run<DispatchResult>(agentRunTool, { slug: "researcher", prompt: "Prepare a market outline." }, context);
  assert.equal(first.status, "succeeded", first.error ?? "first turn failed");
  assert.equal(first.result_text, "Which region should I cover?");
  memory = memoryFor();
  register();
  const second = await run<DispatchResult>(agentRunTool, {
    slug: "researcher", prompt: "Focus on Japan; include sources.", thread_id: first.thread_id,
  }, context);
  assert.equal(second.status, "succeeded", second.error ?? "follow-up failed");
  assert.equal(second.thread_id, first.thread_id);
  assert.equal(model.doStreamCalls.length, 2);
  const prompt = model.doStreamCalls[1]!.prompt.filter((message) =>
    message.role !== "system" && !JSON.stringify(message.content).includes("Agent computer clock:"),
  );
  assert.deepEqual(prompt.map((message) => message.role), ["user", "assistant", "user"], JSON.stringify(prompt));
  assert.match(JSON.stringify(prompt[0]), /Prepare a market outline/);
  assert.match(JSON.stringify(prompt[1]), /Which region should I cover/);
  assert.match(JSON.stringify(prompt[2]), /Focus on Japan/);
  const stored = await memory.getThreadById({ threadId: first.thread_id });
  assert.equal(stored?.metadata?.parent_thread_id, "parent-chat");
  assert.equal(stored?.metadata?.target_agent, "researcher");
});

test("agent_run surfaces a stream error as a failed dispatch", async () => {
  stubInlineFetch();
  setLiveAgents(
    new Map([
      [
        "researcher",
        fakeAgent([
          textStart("m1"),
          textDelta("m1", "Starting."),
          textEnd("m1"),
          { type: "error", payload: { error: { message: "boom" } } },
        ]),
      ],
    ]),
  );
  const result = await run<DispatchResult>(
    agentRunTool,
    { slug: "researcher", prompt: "go" },
    contextWith({ user_id: "u-1" }, "leader"),
  );
  assert.equal(result.status, "failed");
  assert.ok(result.progress.finished_at! >= result.progress.started_at);
  assert.equal(result.error, "boom");
  assert.match(result.note, /couldn't finish/);
});

test("agent_run fails fast on a human-approval suspension, pointing at the agent's own chat", async () => {
  stubInlineFetch();
  setLiveAgents(
    new Map([
      [
        "researcher",
        fakeAgent([
          textStart("m1"),
          textDelta("m1", "Placing the call."),
          textEnd("m1"),
          { type: "tool-call-approval", payload: { toolName: "phone_call", toolCallId: "t1" } },
        ]),
      ],
    ]),
  );
  const result = await run<DispatchResult>(
    agentRunTool,
    { slug: "researcher", prompt: "go" },
    contextWith({ user_id: "u-1" }, "leader"),
  );
  assert.equal(result.status, "failed");
  assert.ok(result.progress.finished_at! >= result.progress.started_at);
  assert.match(String(result.error), /approval/);
  assert.match(String(result.error), /own chat/);
});

test("agent_run reports an aborted dispatch as cancelled", async () => {
  stubInlineFetch();
  const parentTurn = new AbortController();
  parentTurn.abort();
  let sawSignal: AbortSignal | undefined;
  setLiveAgents(
    new Map([
      [
        "researcher",
        {
          stream: async (_messages: unknown, options?: Record<string, unknown>) => {
            sawSignal = options?.abortSignal as AbortSignal | undefined;
            throw Object.assign(new Error("aborted"), { name: "AbortError" });
          },
        },
      ],
    ]),
  );
  const context = {
    ...(contextWith({ user_id: "u-1" }, "leader") as Record<string, unknown>),
    abortSignal: parentTurn.signal,
  };
  const result = await run<DispatchResult>(agentRunTool, { slug: "researcher", prompt: "go" }, context);
  assert.equal(result.status, "cancelled");
  assert.ok(result.progress.finished_at! >= result.progress.started_at);
  // A parent that has already stopped never gets a child started: the pool
  // refuses the slot before the child's stream is even asked for.
  assert.equal(sawSignal, undefined);
});

test("agent_run refuses a slug that is not runnable and names the agents it could reach", async () => {
  globalThis.fetch = (() => {
    throw new Error("must not fetch");
  }) as typeof fetch;
  setLiveAgents(
    new Map<string, unknown>([
      ["leader", { name: "Leader" }],
      ["internal-deal-manager", { name: "社内案件管理アシスタント" }],
      ["lark-7310b81e", { name: "Lark スペシャリスト" }],
    ]),
  );
  await assert.rejects(
    run(agentRunTool, { slug: "ghost", prompt: "go" }, contextWith({ user_id: "u-1" }, "leader")),
    (error: Error) => {
      assert.match(error.message, /not runnable/);
      assert.match(error.message, /not a display name/);
      assert.match(
        error.message,
        /internal-deal-manager \(社内案件管理アシスタント\), lark-7310b81e \(Lark スペシャリスト\)\./,
      );
      // The caller itself is never a dispatch target, so it is not offered.
      assert.doesNotMatch(error.message, /leader \(Leader\)/);
      return true;
    },
  );
});

// ---------------------------------------------------------------------------
// Denials against a control plane (member scope): a guessed slug vs a private
// agent, and the roster each one carries
// ---------------------------------------------------------------------------

/** The control plane's acting-scope answer for a plain member, plus the memory stubs. */
function stubMemberScopeFetch(readableSlugs: string[]): void {
  const memory = new Map<string, Record<string, unknown>>();
  globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
    const uri = new URL(String(url));
    if (uri.pathname === "/api/runtime/agents/acting-scope") {
      assert.equal(init?.method, "POST");
      return Response.json({
        role: "member",
        all: false,
        editableSlugs: [],
        readableSlugs,
        agents: readableSlugs.map((slug) => ({
          slug,
          ownerUserId: "u-member",
          ownerName: "wcz",
          runVisibility: "private",
          owned: true,
          granted: false,
        })),
      });
    }
    assert.ok(uri.pathname.startsWith("/api/memory/threads"), `unexpected fetch ${uri.pathname}`);
    if (init?.method === "POST") {
      const body = JSON.parse(String(init.body));
      memory.set(body.threadId, { ...body, id: body.threadId });
      return Response.json(memory.get(body.threadId), { status: 201 });
    }
    const thread = memory.get(uri.pathname.split("/").at(-1)!);
    return Response.json(thread ?? { error: "Not found" }, { status: thread ? 200 : 404 });
  }) as typeof fetch;
}

test("agent_run tells a member a guessed slug apart from a private agent, listing what they may reach", async () => {
  process.env.APP_URL = "https://app.example.test";
  stubMemberScopeFetch(["browser-7310b81e", "internal-deal-manager", "lark-7310b81e"]);
  setLiveAgents(
    new Map<string, unknown>([
      ["browser-7310b81e", { name: "Browser Ben" }],
      ["internal-deal-manager", { name: "社内案件管理アシスタント" }],
      ["lark-7310b81e", { name: "Lark スペシャリスト" }],
      ["agent-manager-abc", { name: "Someone else's manager" }],
    ]),
  );
  // The acting-scope lookup is cached per user for a short while, so each
  // scenario acts as its own user.
  const context = (userId: string) => contextWith({ user_id: userId }, "browser-7310b81e");

  // The slug the model guessed from the display name — it exists nowhere.
  await assert.rejects(
    run(
      agentRunTool,
      { slug: "internal-case-management-assistant", prompt: "go" },
      context("u-member-guess"),
    ),
    (error: Error) => {
      assert.match(error.message, /no agent with slug 'internal-case-management-assistant'/);
      assert.doesNotMatch(error.message, /private to another member/);
      assert.match(
        error.message,
        /Agents you can dispatch to, as slug \(name\): internal-deal-manager \(社内案件管理アシスタント\), lark-7310b81e \(Lark スペシャリスト\)\./,
      );
      // Neither the caller nor an agent outside the member's run set is offered.
      assert.doesNotMatch(error.message, /browser-7310b81e/);
      assert.doesNotMatch(error.message, /agent-manager-abc/);
      return true;
    },
  );

  // A real agent the member may not run keeps the sharing guidance.
  await assert.rejects(
    run(agentRunTool, { slug: "agent-manager-abc", prompt: "go" }, context("u-member-private")),
    (error: Error) => {
      assert.match(error.message, /'agent-manager-abc' is private to another member/);
      assert.match(error.message, /internal-deal-manager \(社内案件管理アシスタント\)/);
      return true;
    },
  );
});

test("dispatchableAgents applies the run gate per scope and formatDispatchRoster caps the list", () => {
  const live = new Map<string, unknown>([
    ["self", { name: "Me" }],
    ["b-agent", { name: "  Bee  " }],
    ["a-agent", { name: "" }],
    ["private-one", { name: "Private" }],
  ]);

  // Member: the readable set is the whole answer, minus the caller.
  assert.deepEqual(
    dispatchableAgents(
      { all: false, editable: new Set(), readable: new Set(["self", "a-agent", "b-agent"]) },
      "u-1",
      "self",
      live,
    ),
    [
      { slug: "a-agent", name: null, description: null },
      { slug: "b-agent", name: "Bee", description: null },
    ],
  );

  // Owner/admin: the control plane's per-agent metadata decides, and an agent
  // it knows nothing about stays offered (the PATCH-path guard remains the
  // authority there, as for the target itself).
  const meta = new Map([
    [
      "private-one",
      { ownerUserId: "u-2", ownerName: "Other", runVisibility: "private" as const, owned: false, granted: false },
    ],
    [
      "b-agent",
      { ownerUserId: "u-2", ownerName: "Other", runVisibility: "public" as const, owned: false, granted: false },
    ],
  ]);
  assert.deepEqual(
    dispatchableAgents({ all: true, meta }, "u-1", "self", live).map((entry) => entry.slug),
    ["a-agent", "b-agent"],
  );
  // An unreadable agent stays out even with no metadata for it — the control
  // plane sent none for these between #976 and runtime 0.193.0.
  assert.deepEqual(
    dispatchableAgents(
      { all: true, unreadable: new Set(["private-one"]), meta: new Map([...meta].filter(([slug]) => slug !== "private-one")) },
      "u-1",
      "self",
      live,
    ).map((entry) => entry.slug),
    ["a-agent", "b-agent"],
  );

  assert.equal(
    formatDispatchRoster([]),
    "There is no other agent you can dispatch to right now.",
  );
  const many = Array.from({ length: MAX_DISPATCH_ROSTER_ENTRIES + 3 }, (_, i) => ({
    slug: `agent-${String(i).padStart(2, "0")}`,
    name: null,
    description: null,
  }));
  const text = formatDispatchRoster(many);
  assert.match(text, /^Agents you can dispatch to, as slug \(name\): agent-00, /);
  assert.match(text, /, and 3 more\.$/);
  assert.doesNotMatch(text, /agent-41/);
});

test("dispatchableAgents carries each agent's description: first line, capped", () => {
  const long = "x".repeat(MAX_DIRECTORY_DESCRIPTION_CHARS + 50);
  const live = new Map<string, unknown>([
    ["built", { name: "Noa", getDescription: () => "  Deep research on the open web.\nSecond line stays out.  " }],
    ["stub", { name: "Stub", description: long }],
    ["blank", { name: "Blank", description: "   " }],
    ["throws", { name: "Throws", getDescription: () => { throw new Error("boom"); } }],
  ]);
  const entries = dispatchableAgents({ all: true }, "u-1", null, live);
  const bySlug = new Map(entries.map((entry) => [entry.slug, entry.description]));
  assert.equal(bySlug.get("built"), "Deep research on the open web.");
  assert.equal(bySlug.get("stub")?.length, MAX_DIRECTORY_DESCRIPTION_CHARS);
  assert.ok(bySlug.get("stub")?.endsWith("…"));
  assert.equal(bySlug.get("blank"), null);
  assert.equal(bySlug.get("throws"), null);
});

const DIRECTORY = [
  { slug: "browser-c639fcc9", name: "Browser Ben", description: "Uses a real browser for sites without an API." },
  { slug: "exa-research-c639fcc9", name: "ディープリサーチ Noa", description: "Researches a topic across the web and cites sources." },
  { slug: "lark-c639fcc9", name: "Lark Leo", description: "Reads and writes Lark docs, chats and calendars." },
];

test("agentDirectoryAnswer lists everyone without a query and narrows by slug, name or description", () => {
  assert.deepEqual(agentDirectoryAnswer(DIRECTORY, null), { agents: DIRECTORY, total: 3 });
  assert.deepEqual(agentDirectoryAnswer(DIRECTORY, "   "), { agents: DIRECTORY, total: 3 });
  // Description, any case.
  assert.deepEqual(agentDirectoryAnswer(DIRECTORY, "RESEARCH").agents.map((a) => a.slug), ["exa-research-c639fcc9"]);
  // A Japanese name, matched as a substring with no spaces to split on.
  assert.deepEqual(agentDirectoryAnswer(DIRECTORY, "リサーチ").agents.map((a) => a.slug), ["exa-research-c639fcc9"]);
  // No agent holds the whole phrase: agents holding more of its words come
  // first, and one holding none of them stays out.
  assert.deepEqual(
    agentDirectoryAnswer(DIRECTORY, "lark web research").agents.map((a) => a.slug),
    ["exa-research-c639fcc9", "lark-c639fcc9"],
  );
});

test("agentDirectoryAnswer answers a miss with everyone, never an empty list", () => {
  const miss = agentDirectoryAnswer(DIRECTORY, "accounting");
  assert.deepEqual(miss.agents, DIRECTORY);
  assert.equal(miss.total, 3);
  assert.match(miss.note ?? "", /No agent matched "accounting"/);
  assert.match(miss.note ?? "", /never make up a slug/);

  const none = agentDirectoryAnswer([], "anything");
  assert.deepEqual(none.agents, []);
  assert.equal(none.total, 0);
  assert.match(none.note ?? "", /no other agent/);
});

test("agentDirectoryAnswer caps a long list and says how to narrow it", () => {
  const many = Array.from({ length: MAX_DIRECTORY_ENTRIES + 5 }, (_, i) => ({
    slug: `agent-${String(i).padStart(3, "0")}`,
    name: null,
    description: null,
  }));
  const answer = agentDirectoryAnswer(many, null);
  assert.equal(answer.agents.length, MAX_DIRECTORY_ENTRIES);
  assert.equal(answer.total, MAX_DIRECTORY_ENTRIES + 5);
  assert.match(answer.note ?? "", /pass a query/);
});

test("withAgentDirectory adds the directory only beside agent_run", () => {
  const directory = { id: "dir" };
  assert.deepEqual(withAgentDirectory({ write_todos: 1 } as Record<string, unknown>, directory), { write_todos: 1 });
  const withRun = withAgentDirectory({ [AGENT_RUN_TOOL_ID]: 1 } as Record<string, unknown>, directory);
  assert.equal(withRun[AGENT_DIRECTORY_TOOL_ID], directory);
});

test("agent_directory lists the agents agent_run would accept, without the caller", async () => {
  globalThis.fetch = (() => {
    throw new Error("must not fetch");
  }) as typeof fetch;
  setLiveAgents(
    new Map<string, unknown>([
      ["self", { name: "Ivy" }],
      ["exa-research-c639fcc9", { name: "ディープリサーチ Noa", getDescription: () => "Web research." }],
    ]) as never,
  );
  const result = (await agentDirectoryTool.execute!(
    { query: "research" },
    contextWith({ user_id: "u-1" }, "self") as never,
  )) as { agents: Array<{ slug: string; name: string | null; description: string | null }>; total: number };
  assert.deepEqual(result.agents, [
    { slug: "exa-research-c639fcc9", name: "ディープリサーチ Noa", description: "Web research." },
  ]);
  assert.equal(result.total, 1);
});

test("agent_run no longer offers a made-up example slug", () => {
  const slugHint = (agentRunTool.inputSchema as unknown as { shape: { slug: { description?: string } } }).shape.slug.description;
  const texts = [agentRunTool.description, slugHint];
  for (const text of texts) assert.doesNotMatch(text ?? "", /research-assistant/);
  assert.match(agentRunTool.description ?? "", /agent_directory/);
});

test("agent_run refuses self-dispatch and over-deep chains", async () => {
  globalThis.fetch = (() => {
    throw new Error("must not fetch");
  }) as typeof fetch;

  await assert.rejects(
    run(agentRunTool, { slug: "leader", prompt: "do it" }, contextWith({ user_id: "u-1" }, "leader")),
    /cannot dispatch itself/,
  );
  await assert.rejects(
    run(
      agentRunTool,
      { slug: "worker", prompt: "do it" },
      contextWith({ user_id: "u-1", agent_run_depth: MAX_DISPATCH_DEPTH }, "leader"),
    ),
    /dispatches deep/,
  );
});

/** Collects what the tool wrote to the parent's stream via `writer.write`. */
function progressWriter(): { seen: Record<string, unknown>[]; writer: unknown } {
  const seen: Record<string, unknown>[] = [];
  return {
    seen,
    writer: {
      write: async (data: unknown) => {
        seen.push(data as Record<string, unknown>);
      },
    },
  };
}

test("agent_run streams a progress update before the first chunk and on every child tool call", async () => {
  stubInlineFetch();
  const { seen, writer } = progressWriter();
  setLiveAgents(
    new Map([
      [
        "researcher",
        fakeAgent([
          {
            type: "tool-call",
            payload: {
              toolName: "lark_message_search",
              toolCallId: "t1",
              args: { query: "invoice files", channel_hint: "ops" },
            },
          },
          { type: "tool-call", payload: { toolName: "drive_download", toolCallId: "t2" } },
          textStart("m1"),
          textDelta("m1", "Four files."),
          textEnd("m1"),
        ]),
      ],
    ]),
  );

  const context = {
    ...(contextWith({ user_id: "u-1" }, "leader") as Record<string, unknown>),
    writer,
  };
  const result = await run<DispatchResult>(
    agentRunTool,
    { slug: "researcher", prompt: "find the files" },
    context,
  );
  assert.equal(result.status, "succeeded");
  const persisted = dispatchProgressSchema.parse(JSON.parse(JSON.stringify(result.progress)));
  assert.equal(persisted.step_count, 2);
  assert.deepEqual(persisted.steps, [{ tool: "lark_message_search", error: false }, { tool: "drive_download", error: false }]);
  assert.ok(persisted.finished_at! >= persisted.started_at);
  assert.deepEqual((seen.at(-1)?.progress as DispatchProgress).steps, persisted.steps);

  // Opening update first — it is what puts the Stop control on screen, and it
  // has to be there before the teammate's slowest moment, not after it.
  assert.equal(seen.length, 3);
  const [opening, first, second] = seen;
  assert.equal(opening?.[DISPATCH_PROGRESS_MARKER], true);
  assert.equal(opening?.agent, "researcher");
  assert.equal(opening?.step, null);
  assert.equal(opening?.step_index, 0);
  assert.equal(first?.step, "lark_message_search");
  assert.equal(first?.step_index, 1);
  // The allowlisted arg subset rides along; unlisted keys stay behind.
  assert.deepEqual(first?.step_args, { query: "invoice files" });
  assert.equal(second?.step, "drive_download");
  assert.equal(second?.step_index, 2);
  // An argless call carries no step_args key at all.
  assert.equal("step_args" in (second ?? {}), false);
  // One dispatch id throughout — it is the cancel handle.
  const ids = new Set(seen.map((update) => update.dispatch_id));
  assert.equal(ids.size, 1);
  assert.match(String(seen[0]?.dispatch_id), /^[0-9a-f-]{36}$/);
});

/** A helper's progress as its parent's own `agent_run` call wrote it. */
function nestedProgress(dispatchId: string, treeSteps: number, treeStep: string, toolCallId = "pm-call") {
  return {
    type: "tool-output",
    payload: {
      toolCallId,
      toolName: "agent_run",
      output: {
        [DISPATCH_PROGRESS_MARKER]: true,
        dispatch_id: dispatchId,
        agent: "helper",
        step: treeStep,
        step_index: treeSteps,
        tree_steps: treeSteps,
        tree_step: treeStep,
      },
    },
  };
}

test("agent_run passes a helper's progress up: the tree's steps and newest step, with the child's own step and args", async () => {
  stubInlineFetch();
  const { seen, writer } = progressWriter();
  setLiveAgents(
    new Map([
      [
        "pm",
        fakeAgent([
          { type: "tool-call", payload: { toolName: "agent_run", toolCallId: "pm-call", args: { slug: "helper", prompt: "fill rows" } } },
          nestedProgress("h1", 5, "table_row_add"),
          // Within the pass-up interval: counted, not sent on its own.
          nestedProgress("h1", 9, "table_query"),
          textStart("m1"),
          textDelta("m1", "All rows are in."),
          textEnd("m1"),
        ]),
      ],
    ]),
  );
  const context = { ...(contextWith({ user_id: "u-1" }, "leader") as Record<string, unknown>), writer };
  const result = await run<DispatchResult>(agentRunTool, { slug: "pm", prompt: "combine the tables" }, context);
  assert.equal(result.status, "succeeded");

  // Opening, the child's own agent_run call, the first helper report.
  assert.equal(seen.length, 3);
  const [, own, passed] = seen;
  assert.equal(own?.step, "agent_run");
  assert.equal(own?.tree_steps, 1);
  assert.equal(own?.tree_step, "agent_run");
  // Web chat's teammate card keeps showing the child's own step and its args.
  assert.equal(passed?.step, "agent_run");
  assert.equal(passed?.step_index, 1);
  assert.deepEqual(passed?.step_args, own?.step_args);
  // The project card counts the whole tree.
  assert.equal(passed?.tree_steps, 6);
  assert.equal(passed?.tree_step, "table_row_add");
  // Helpers' steps are the tree's, never the child's own saved progress.
  assert.equal(result.progress.step_count, 1);
});

test("nestedProgressOfChunk reads an older agent computer's report and ignores other tool output", () => {
  assert.deepEqual(
    nestedProgressOfChunk({
      type: "tool-output",
      payload: { output: { [DISPATCH_PROGRESS_MARKER]: true, dispatch_id: "d1", step: "web_search", step_index: 4 } },
    }),
    { dispatchId: "d1", treeSteps: 4, treeStep: "web_search" },
  );
  assert.deepEqual(nestedProgress("d2", 12, "table_rows_add").payload.output.tree_steps, 12);
  assert.equal(nestedProgressOfChunk({ type: "tool-output", payload: { output: { progress: 1 } } }), null);
  assert.equal(nestedProgressOfChunk({ type: "tool-output", payload: { output: { [DISPATCH_PROGRESS_MARKER]: true } } }), null);
  assert.equal(nestedProgressOfChunk(toolCall("agent_run")), null);
});

test("agent_run puts the teammate's progress on the turn's live card step", async () => {
  stubInlineFetch();
  const { LiveCardSession, __clearLiveCards } = await import("../live-card.js");
  const { agentosCardSink } = await import("../agentos-card.js");
  __clearLiveCards();
  const posts: Record<string, unknown>[] = [];
  const render = {
    platform: "agentos",
    chatThread: {
      id: "agentos:topic:t1",
      post: async (message: unknown) => {
        posts.push(message as Record<string, unknown>);
        return { id: `m${posts.length}` };
      },
    },
    adapter: {
      editMessage: async (_thread: string, _id: string, message: unknown) => {
        posts.push(message as Record<string, unknown>);
      },
    },
  };
  const channel = { platform: "agentos", threadId: "agentos:topic:t1", messageId: "msg-1", isDM: false, userId: "u-1" };
  const entries = new Map<string, unknown>([
    ["user_id", "u-1"],
    ["channel", channel],
    ["__mastra_chat_channel_render", render],
  ]);
  const requestContext = { get: (key: string) => entries.get(key) };
  const card = new LiveCardSession({ render, requestContext, lang: "ja", intervalMs: 0, sink: agentosCardSink });
  card.observe({ type: "tool-call", payload: { toolCallId: "run-1", toolName: "agent_run", args: { slug: "pm" } } });

  setLiveAgents(
    new Map([
      [
        "pm",
        fakeAgent([
          { type: "tool-call", payload: { toolName: "table_rows_add", toolCallId: "c1" } },
          textStart("m1"),
          textDelta("m1", "done"),
          textEnd("m1"),
        ]),
      ],
    ]),
  );
  await run<DispatchResult>(
    agentRunTool,
    { slug: "pm", prompt: "fill the table" },
    { requestContext, agent: { agentId: "leader", toolCallId: "run-1" } },
  );
  await new Promise((resolve) => setTimeout(resolve, 10));
  const details = posts
    .map((post) => (post.agentosCard as { activity?: { id: string; detail?: string }[] } | undefined)?.activity?.[0]?.detail)
    .filter(Boolean);
  // The opening report draws at once; later ones wait out the redraw interval.
  assert.deepEqual(details, ["開始しています"]);
  __clearLiveCards();
});

test("agent_run survives a writer that rejects", async () => {
  stubInlineFetch();
  setLiveAgents(new Map([["researcher", fakeAgent([textStart("m1"), textDelta("m1", "done"), textEnd("m1")])]]));
  const context = {
    ...(contextWith({ user_id: "u-1" }, "leader") as Record<string, unknown>),
    writer: { write: async () => { throw new Error("stream closed"); } },
  };
  // Progress is decoration on someone else's turn — a broken writer must not
  // take down the dispatch it is describing.
  const result = await run<DispatchResult>(agentRunTool, { slug: "researcher", prompt: "go" }, context);
  assert.equal(result.status, "succeeded");
  assert.equal(result.result_text, "done");
});

test("cancelDispatch aborts one live dispatch and leaves the caller's turn to continue", async () => {
  stubInlineFetch();
  const { seen, writer } = progressWriter();
  let childSignal: AbortSignal | undefined;
  setLiveAgents(
    new Map([
      [
        "researcher",
        {
          stream: async (_messages: unknown, options?: Record<string, unknown>) => {
            childSignal = options?.abortSignal as AbortSignal | undefined;
            // A teammate that CLOSES its stream on abort instead of erroring
            // — which is what really happens, and what the first version of
            // this test got wrong by erroring. A clean close makes the read
            // loop exit normally, so anything that infers "finished" from
            // "the stream ended" reports a stopped dispatch as succeeded.
            return {
              fullStream: new ReadableStream<unknown>({
                start(controller) {
                  controller.enqueue(toolCall("browser_open"));
                  childSignal?.addEventListener("abort", () => controller.close());
                },
              }),
            };
          },
        },
      ],
    ]),
  );

  const context = {
    ...(contextWith({ user_id: "u-1" }, "leader") as Record<string, unknown>),
    writer,
  };
  const pending = run<DispatchResult>(agentRunTool, { slug: "researcher", prompt: "go" }, context);

  // Wait for the dispatch to announce itself, then cancel by the id it gave.
  for (let i = 0; i < 200 && seen.length === 0; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  const dispatchId = String(seen[0]?.dispatch_id);
  assert.deepEqual(liveDispatchIds(), [dispatchId]);
  assert.equal(cancelDispatch(dispatchId), true);

  const result = await pending;
  // The sub-task is dropped and REPORTED to the caller — the turn continues
  // and decides what to do, rather than dying with the child. Reported as
  // CANCELLED, not "succeeded with no answer": the stream closing on abort
  // must never read as the work finishing.
  assert.equal(result.status, "cancelled");
  assert.ok(result.progress.finished_at! >= result.progress.started_at);
  assert.match(result.note, /STOPPED/);
  assert.ok(childSignal?.aborted);
  // The handle is gone once the dispatch settles, so a late click is a no-op.
  assert.deepEqual(liveDispatchIds(), []);
  assert.equal(cancelDispatch(dispatchId), false);
});

// ---------------------------------------------------------------------------
// The dispatch pool: a dispatch waits for a slot, says so on its card, and
// can be stopped or time out while waiting
// ---------------------------------------------------------------------------

/** An agent whose stream stays open until `finish()` is called. */
function blockingAgent(): { agent: { stream: unknown }; calls: number; finish: () => void } {
  let gate: ReadableStreamDefaultController<unknown> | null = null;
  const handle = {
    calls: 0,
    finish: () => {
      gate?.enqueue(textStart("m1"));
      gate?.enqueue(textDelta("m1", "done"));
      gate?.enqueue(textEnd("m1"));
      gate?.close();
    },
    agent: {
      stream: async () => {
        handle.calls += 1;
        return {
          fullStream: new ReadableStream<unknown>({
            start(controller) {
              gate = controller;
            },
          }),
        };
      },
    },
  };
  return handle;
}

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 5));

for (const memory of ["healthy", "pressure", "unreadable", "lost"] as const) {
  test(`nested dispatches finish with a full parent lane (${memory})`, { timeout: 5_000 }, async () => {
    stubInlineFetch();
    let currentBytes: number | null = memory === "unreadable" ? null : 1;
    const pool = configureDispatchPool({
      concurrency: memory === "unreadable" || memory === "lost" ? 5 : 3,
      concurrencyAuto: 3,
      perTurnConcurrency: 3,
      maxWaitMs: 1_000,
      memory: { readCurrentBytes: () => currentBytes, limitBytes: 10, highPct: 0.8 },
    });
    let parentsStarted = 0;
    let parentsAtFirstLeaf: number | undefined;
    let peakActive = 0;
    const nestedResults: DispatchResult[] = [];
    let releaseParents!: () => void;
    const parentsReady = new Promise<void>((resolve) => { releaseParents = resolve; });
    const agents = new Map<string, unknown>([
      ["leaf", {
        stream: async () => {
          parentsAtFirstLeaf ??= parentsStarted;
          peakActive = Math.max(peakActive, pool.stats().active);
          await settle();
          return { fullStream: streamOf([textStart("m1"), textDelta("m1", "done"), textEnd("m1")]) };
        },
      }],
    ]);
    for (const slug of ["coordinator-a", "coordinator-b", "coordinator-c"]) {
      agents.set(slug, {
        stream: async (_messages: unknown, options: Record<string, unknown>) => {
          parentsStarted += 1;
          peakActive = Math.max(peakActive, pool.stats().active);
          if (parentsStarted === 2) releaseParents();
          await parentsReady;
          if (memory === "pressure") currentBytes = 9;
          if (memory === "lost") currentBytes = null;
          const result = await run<DispatchResult>(agentRunTool, { slug: "leaf", prompt: "go" }, {
            requestContext: options.requestContext,
            agent: { agentId: slug },
            abortSignal: options.abortSignal,
          });
          nestedResults.push(result);
          return { fullStream: streamOf([]) };
        },
      });
    }
    setLiveAgents(agents);
    const results = await Promise.all(["coordinator-a", "coordinator-b", "coordinator-c"].map((slug) =>
      run<DispatchResult>(agentRunTool, { slug, prompt: "delegate to leaf" },
        contextWith({ user_id: "u-1", session_id: "parent-turn" }, "leader")),
    ));
    assert.deepEqual(results.map((result) => result.status), ["succeeded", "succeeded", "succeeded"]);
    assert.deepEqual(nestedResults.map((result) => result.status), ["succeeded", "succeeded", "succeeded"]);
    assert.equal(parentsAtFirstLeaf, 2, "first-level work cannot borrow the reserved nested slot");
    assert.equal(peakActive, 3, "nested work stays within the total cap, including the unreadable-memory fallback");
    assert.deepEqual(pool.stats(), { active: 0, queued: 0 });
    assert.deepEqual(liveDispatchIds(), []);
  });
}

test("a dispatch waits for a free slot, tells its card it is queued, then runs", async () => {
  stubInlineFetch();
  configureDispatchPool({ concurrency: 2, perTurnConcurrency: 3, maxWaitMs: Infinity });
  const first = blockingAgent();
  setLiveAgents(
    new Map<string, unknown>([
      ["worker-a", first.agent],
      ["worker-b", fakeAgent([textStart("m1"), textDelta("m1", "B done"), textEnd("m1")])],
    ]),
  );
  const a = progressWriter();
  const b = progressWriter();
  const pending = run<DispatchResult>(
    agentRunTool,
    { slug: "worker-a", prompt: "go" },
    { ...(contextWith({ user_id: "u-1", session_id: "s1" }, "leader") as object), writer: a.writer },
  );
  await settle();
  const queued = run<DispatchResult>(
    agentRunTool,
    { slug: "worker-b", prompt: "go" },
    { ...(contextWith({ user_id: "u-1", session_id: "s2" }, "leader") as object), writer: b.writer },
  );
  await settle();

  // The second card hears "queued" with its place in line, and nothing else yet.
  assert.equal(a.seen[0]?.phase, "running");
  assert.equal(b.seen.length, 1);
  assert.equal(b.seen[0]?.phase, "queued");
  assert.equal(b.seen[0]?.queue_position, 1);
  assert.equal(b.seen[0]?.queue_reason, "slots");
  assert.equal(b.seen[0]?.step, null);

  first.finish();
  const [resultA, resultB] = await Promise.all([pending, queued]);
  assert.equal(resultA.status, "succeeded");
  assert.equal(resultB.status, "succeeded");
  assert.equal(resultB.result_text, "B done");
  // Admitted: the ordinary opening update follows the queued one.
  assert.equal(b.seen[1]?.phase, "running");
});

test("a queued dispatch stops without ever starting when the parent stops", async () => {
  stubInlineFetch();
  configureDispatchPool({ concurrency: 2, perTurnConcurrency: 3, maxWaitMs: Infinity });
  const first = blockingAgent();
  const second = blockingAgent();
  setLiveAgents(
    new Map<string, unknown>([
      ["worker-a", first.agent],
      ["worker-b", second.agent],
    ]),
  );
  const pending = run<DispatchResult>(
    agentRunTool,
    { slug: "worker-a", prompt: "go" },
    contextWith({ user_id: "u-1", session_id: "s1" }, "leader"),
  );
  await settle();
  const parentTurn = new AbortController();
  const queued = run<DispatchResult>(
    agentRunTool,
    { slug: "worker-b", prompt: "go" },
    {
      ...(contextWith({ user_id: "u-1", session_id: "s2" }, "leader") as object),
      abortSignal: parentTurn.signal,
    },
  );
  await settle();
  // Both are live — the queued one is stoppable from its card too.
  assert.equal(liveDispatchIds().length, 2);

  parentTurn.abort();
  const resultB = await queued;
  assert.equal(resultB.status, "cancelled");
  assert.equal(second.calls, 0, "a cancelled waiter never reaches its agent");
  assert.equal(liveDispatchIds().length, 1);

  first.finish();
  assert.equal((await pending).status, "succeeded");
});

test("a dispatch that waits too long fails with a busy message instead of hanging the turn", async () => {
  stubInlineFetch();
  configureDispatchPool({ concurrency: 2, perTurnConcurrency: 3, maxWaitMs: 20 });
  const first = blockingAgent();
  setLiveAgents(
    new Map<string, unknown>([
      ["worker-a", first.agent],
      ["worker-b", fakeAgent([textStart("m1"), textDelta("m1", "never"), textEnd("m1")])],
    ]),
  );
  const pending = run<DispatchResult>(
    agentRunTool,
    { slug: "worker-a", prompt: "go" },
    contextWith({ user_id: "u-1", session_id: "s1" }, "leader"),
  );
  await settle();
  const late = await run<DispatchResult>(
    agentRunTool,
    { slug: "worker-b", prompt: "go" },
    contextWith({ user_id: "u-1", session_id: "s2" }, "leader"),
  );
  assert.equal(late.status, "failed");
  assert.match(late.error ?? "", /agent computer is busy/);
  assert.match(late.error ?? "", /'worker-b' waited/);

  first.finish();
  assert.equal((await pending).status, "succeeded");
});

test("one turn's width never blocks another turn's dispatch", async () => {
  stubInlineFetch();
  configureDispatchPool({ concurrency: 3, perTurnConcurrency: 1, maxWaitMs: Infinity });
  const first = blockingAgent();
  setLiveAgents(
    new Map<string, unknown>([
      ["worker-a", first.agent],
      ["worker-b", fakeAgent([textStart("m1"), textDelta("m1", "B"), textEnd("m1")])],
      ["worker-c", fakeAgent([textStart("m1"), textDelta("m1", "C"), textEnd("m1")])],
    ]),
  );
  const b = progressWriter();
  const c = progressWriter();
  const pending = run<DispatchResult>(
    agentRunTool,
    { slug: "worker-a", prompt: "go" },
    contextWith({ user_id: "u-1", session_id: "same-turn" }, "leader"),
  );
  await settle();
  // Same turn, at width: waits, and says why.
  const sameTurn = run<DispatchResult>(
    agentRunTool,
    { slug: "worker-b", prompt: "go" },
    {
      ...(contextWith({ user_id: "u-1", session_id: "same-turn" }, "leader") as object),
      writer: b.writer,
    },
  );
  await settle();
  assert.equal(b.seen[0]?.phase, "queued");
  assert.equal(b.seen[0]?.queue_reason, "turn");
  // Another turn goes straight past it.
  const otherTurn = await run<DispatchResult>(
    agentRunTool,
    { slug: "worker-c", prompt: "go" },
    {
      ...(contextWith({ user_id: "u-2", session_id: "other-turn" }, "leader") as object),
      writer: c.writer,
    },
  );
  assert.equal(otherTurn.status, "succeeded");
  assert.equal(c.seen[0]?.phase, "running");

  first.finish();
  assert.equal((await pending).status, "succeeded");
  assert.equal((await sameTurn).status, "succeeded");
});

test("cancelDispatch on an unknown id is a no-op, not a throw", () => {
  assert.equal(cancelDispatch("nope"), false);
});

test("toolNameOfChunk reads both chunk shapes and refuses the rest", () => {
  assert.equal(toolNameOfChunk({ type: "tool-call", payload: { toolName: "x" } }), "x");
  assert.equal(toolNameOfChunk({ type: "tool-call", tool_name: "y" }), "y");
  assert.equal(toolNameOfChunk({ type: "tool-call", payload: { name: "z" } }), "z");
  assert.equal(toolNameOfChunk({ type: "tool-call", payload: {} }), null);
  assert.equal(toolNameOfChunk(null), null);
});

test("stepArgsOfChunk keeps the chip-worthy keys and nothing else", () => {
  assert.deepEqual(
    stepArgsOfChunk({
      type: "tool-call",
      payload: {
        toolName: "write_file",
        // `content` is the whole file body — it must never ride a progress
        // update (the run log persists every one).
        args: { path: "outputs/report.csv", content: "x".repeat(10_000) },
      },
    }),
    { path: "outputs/report.csv" },
  );
  // Flat chunk shape works too.
  assert.deepEqual(
    stepArgsOfChunk({ type: "tool-call", args: { query: "quarterly totals" } }),
    { query: "quarterly totals" },
  );
  // Long values are truncated, not forwarded whole.
  const long = stepArgsOfChunk({
    type: "tool-call",
    payload: { args: { url: `https://x.test/${"a".repeat(400)}` } },
  });
  assert.ok(typeof long?.url === "string" && long.url.length <= 201 && long.url.endsWith("…"));
  // Non-string values, unlisted keys, and argless chunks yield null.
  assert.equal(stepArgsOfChunk({ type: "tool-call", payload: { args: { path: 42 } } }), null);
  assert.equal(stepArgsOfChunk({ type: "tool-call", payload: { args: { body: "hi" } } }), null);
  assert.equal(stepArgsOfChunk({ type: "tool-call", payload: { toolName: "x" } }), null);
  assert.equal(stepArgsOfChunk(null), null);
});

test("a dispatch whose stream ignores the abort still stops promptly", async () => {
  // The other half of the cancel story: a producer that neither errors nor
  // closes. `reader.read()` parks forever, so cancellation cannot depend on
  // the child noticing — the loop has to race the signal itself.
  stubInlineFetch();
  const { seen, writer } = progressWriter();
  setLiveAgents(
    new Map([
      [
        "researcher",
        {
          stream: async () => ({
            fullStream: new ReadableStream<unknown>({
              start(controller) {
                controller.enqueue(toolCall("browser_open"));
                // ...and then nothing, ever.
              },
            }),
          }),
        },
      ],
    ]),
  );
  const context = {
    ...(contextWith({ user_id: "u-1" }, "leader") as Record<string, unknown>),
    writer,
  };
  const pending = run<DispatchResult>(agentRunTool, { slug: "researcher", prompt: "go" }, context);
  for (let i = 0; i < 200 && seen.length === 0; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.equal(cancelDispatch(String(seen[0]?.dispatch_id)), true);
  const result = await pending;
  assert.equal(result.status, "cancelled");
  assert.ok(result.progress.finished_at! >= result.progress.started_at);
  assert.match(result.note, /STOPPED/);
  assert.match(result.note, /Do NOT dispatch it again/);
});

test("buildDispatchContext keeps a group conversation's scope on the child", () => {
  const out = buildDispatchContext({
    reader: reader({ user_id: "u-1", user_email: "a@x.test", session_id: "group-thread", trigger_kind: "feed_channel" }),
    parentSlug: "leader",
    threadId: "agent-run-y",
  });
  assert.equal(out.workspace_conversation, "group-thread");
  const personal = buildDispatchContext({
    reader: reader({ user_id: "u-1", user_email: "a@x.test", session_id: "dm-thread", trigger_kind: "chat" }),
    parentSlug: "leader",
    threadId: "agent-run-z",
  });
  assert.equal(personal.workspace_conversation, undefined);
});
