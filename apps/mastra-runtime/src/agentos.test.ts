import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { MastraCompositeStore } from "@mastra/core/storage";

import {
  AgentOsAdapter,
  agentosThreadId,
  chunkBody,
  deliveryAttachments,
  downloadDeliveryFile,
  inboundText,
  MAX_DELIVERY_FILE_BYTES,
  parseDelivery,
  type AgentOsDelivery,
  type AgentOsInbound,
} from "./agentos-adapter.js";
import { agentosCardMessage, agentosCardSink } from "./agentos-card.js";
import {
  AGENTOS_TURN_KEY,
  noteTurnCardOutcome,
  TurnBinding,
  TurnRegistry,
  turnOutcome,
  type TurnApi,
} from "./agentos-turns.js";
import { dispatchWithoutWaiting, type InboundDispatchArgs } from "./channel-dispatch.js";
import { LiveCardSession } from "./live-card.js";

type Call = { turnId: string; action: string; body: Record<string, unknown> };

/** The control plane's turn routes, recorded; `answer` picks each reply. */
function fakeApi(answer: (call: Call) => { status: number; body?: unknown } = () => ({ status: 200, body: {} })) {
  const calls: Call[] = [];
  const api: TurnApi = {
    async call(turnId, action, body) {
      const call = { turnId, action, body };
      calls.push(call);
      const { status, body: reply } = answer(call);
      return new Response(JSON.stringify(reply ?? {}), { status, headers: { "Content-Type": "application/json" } });
    },
  };
  return { api, calls };
}

function registry(api: TurnApi, opts: { retryDelaysMs?: number[] } = {}) {
  return new TurnRegistry({
    api: () => api,
    heartbeatMs: 60_000,
    retryDelaysMs: opts.retryDelaysMs ?? [],
    sleep: async () => {},
  });
}

/** A run whose end the test decides. */
function controllableRun() {
  let finish: () => void = () => {};
  let fail: (error: Error) => void = () => {};
  const run = new Promise<void>((resolve, reject) => {
    finish = resolve;
    fail = reject;
  });
  return { run, finish, fail };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

/** What the live card does when it finishes: tell the binding how the turn ended. */
const noteCard = (binding: TurnBinding, outcome: Parameters<typeof noteTurnCardOutcome>[1]) =>
  noteTurnCardOutcome({ get: (key: string) => (key === AGENTOS_TURN_KEY ? binding : undefined) }, outcome);

function delivery(overrides: Partial<AgentOsDelivery["turn"]> = {}, messages?: AgentOsDelivery["messages"]): AgentOsDelivery {
  return {
    version: 1,
    type: "turn.deliver",
    turn: {
      id: "turn-1",
      agentSlug: "ada",
      attempt: 1,
      redelivery: false,
      joinsRunningTurn: false,
      requestedBy: "user-1",
      locale: "en",
      ...overrides,
    },
    conversation: { key: "group:g1", surface: "group", id: "g1", title: "#ops" },
    memory: { thread: null, resource: "feed_channel:g1" },
    asker: { id: "user-1", name: "Wei", email: "wei@example.com" },
    requestContext: { user_id: "user-1", trigger_kind: "feed_channel", agent_turn_id: overrides.id ?? "turn-1" },
    instructions: "You were mentioned in #ops.",
    context: null,
    messages: messages ?? [
      {
        id: "m1",
        parentId: null,
        text: "@Ada what's the status?",
        body: "<@a:ada|Ada> what's the status?",
        createdAt: "2026-10-22T00:00:00Z",
        author: { kind: "person", id: "user-1", name: "Wei" },
      },
    ],
  };
}

const emptyStorage = {
  getStore: async () => ({
    listThreads: async () => ({ threads: [] }),
    getThreadById: async () => null,
    patchThread: async () => null,
  }),
} as unknown as MastraCompositeStore;

/**
 * An adapter with a fake chat that plays core's part: the scenario decides
 * what core did. Delivered follow-ups sit in `queue` until a test "reads"
 * them; withdrawing takes them out, like core's cancelQueuedMessages.
 */
function adapterWith(
  turns: TurnRegistry,
  api: TurnApi,
  scenario: (inbound: AgentOsInbound) => { action: string; run: Promise<void> | null },
) {
  const adapter = new AgentOsAdapter({ agentSlug: "ada", userName: "Ada", storage: emptyStorage, turns, api });
  const processed: AgentOsInbound[] = [];
  const queue = new Set<string>();
  const cancel = (ids: string[]) => ids.filter((id) => queue.delete(id));
  void adapter.initialize({
    processMessage: async (_adapter: unknown, _threadId: string, message: { raw: AgentOsInbound }) => {
      processed.push(message.raw);
      const outcome = scenario(message.raw);
      const signalId = `signal-${processed.length}`;
      if (outcome.action === "deliver") queue.add(signalId);
      message.raw.binding.noteAccepted(outcome.action, outcome.run, { signalId, cancel });
    },
  } as never);
  return { adapter, processed, queue };
}

const post = (body: unknown) =>
  new Request("http://agent-computer/api/agents/ada/channels/agentos/webhook", {
    method: "POST",
    body: JSON.stringify(body),
  });

describe("agentos delivery parsing", () => {
  it("accepts the control plane's body and refuses anything else", () => {
    const parsed = parseDelivery(delivery());
    assert.equal(parsed?.turn.id, "turn-1");
    assert.equal(parsed?.conversation.key, "group:g1");
    assert.equal(parseDelivery({ ...delivery(), version: 2 }), null);
    assert.equal(parseDelivery({ ...delivery(), messages: [] }), null);
    assert.equal(parseDelivery({ ...delivery(), memory: {} }), null);
  });

  it("reads the files sent with a message, and only ones it can download", () => {
    const base = delivery();
    const first = base.messages[0]!;
    const parsed = parseDelivery({
      ...base,
      messages: [
        {
          ...first,
          files: [
            { name: "receipt.jpg", type: "image/jpeg", size: 1200, url: "https://storage.test/a?sig=1" },
            { name: "notes.txt", url: "https://storage.test/b" },
            // Not ours to follow: no address, another scheme, no name.
            { name: "nowhere.pdf" },
            { name: "plain.pdf", url: "http://storage.test/c" },
            { name: "local.pdf", url: "file:///etc/passwd" },
            { url: "https://storage.test/d" },
            "junk",
          ],
        },
      ],
    });
    assert.deepEqual(parsed?.messages[0]?.files, [
      { name: "receipt.jpg", type: "image/jpeg", size: 1200, url: "https://storage.test/a?sig=1" },
      { name: "notes.txt", type: null, size: null, url: "https://storage.test/b" },
    ]);
    // A delivery from before files, and a message without any, carry no field at all.
    assert.equal("files" in (parseDelivery(base)?.messages[0] ?? {}), false);
    const many = Array.from({ length: 30 }, (_, n) => ({ name: `f${n}.png`, url: `https://storage.test/${n}` }));
    assert.equal(parseDelivery({ ...base, messages: [{ ...first, files: many }] })?.messages[0]?.files?.length, 20);
  });

  it("turns a delivery's files into attachments that download when asked", async () => {
    const base = delivery();
    const first = base.messages[0]!;
    const asked: string[] = [];
    const fetchImpl = (async (input: Request | URL | string) => {
      asked.push(String(input));
      return new Response(Buffer.from("bytes"), { status: 200 });
    }) as typeof fetch;
    const attachments = deliveryAttachments(
      {
        ...base,
        messages: [
          { ...first, files: [{ name: "receipt.jpg", type: "image/jpeg", size: 5, url: "https://storage.test/a" }] },
          {
            ...first,
            id: "m2",
            files: [
              { name: "voice.m4a", type: "audio/mp4", size: null, url: "https://storage.test/b" },
              { name: "sales.xlsx", type: null, size: null, url: "https://storage.test/c" },
            ],
          },
        ],
      },
      fetchImpl,
    );
    assert.deepEqual(
      attachments.map((file) => [file.type, file.name, file.mimeType, file.size]),
      [
        ["image", "receipt.jpg", "image/jpeg", 5],
        ["audio", "voice.m4a", "audio/mp4", undefined],
        ["file", "sales.xlsx", undefined, undefined],
      ],
    );
    assert.deepEqual(asked, [], "nothing is downloaded until the bytes are asked for");
    assert.deepEqual(await attachments[0]!.fetchData!(), Buffer.from("bytes"));
    assert.deepEqual(asked, ["https://storage.test/a"]);
    assert.deepEqual(deliveryAttachments(base), [], "a delivery without files has no attachments");
  });

  it("refuses a file larger than it takes, and one that cannot be read", async () => {
    const big = (async () =>
      new Response("x", { status: 200, headers: { "content-length": String(MAX_DELIVERY_FILE_BYTES + 1) } })) as typeof fetch;
    await assert.rejects(downloadDeliveryFile("https://storage.test/big", big), /larger than this agent computer takes/);
    const lying = (async () => new Response(Buffer.alloc(MAX_DELIVERY_FILE_BYTES + 1), { status: 200 })) as typeof fetch;
    await assert.rejects(downloadDeliveryFile("https://storage.test/lying", lying), /larger than this agent computer takes/);
    const gone = (async () => new Response("no", { status: 403 })) as typeof fetch;
    await assert.rejects(downloadDeliveryFile("https://storage.test/gone", gone), /HTTP 403/);
  });

  it("puts the conversation above the message, and names senders only when several asked", () => {
    assert.equal(inboundText(delivery()), "@Ada what's the status?");
    const both = delivery({}, [
      { ...delivery().messages[0]! },
      {
        id: "m2",
        parentId: null,
        text: "@Ada and the budget?",
        body: "x",
        createdAt: "2026-10-22T00:01:00Z",
        author: { kind: "person", id: "user-2", name: "Ken" },
      },
    ]);
    assert.equal(inboundText({ ...both, context: "Recent messages:\n- Ken: hi" }), "Recent messages:\n- Ken: hi\n\nWei: @Ada what's the status?\n\nKen: @Ada and the budget?");
  });

  it("splits a reply longer than one group message on a line break", () => {
    const chunks = chunkBody(`${"a".repeat(60)}\n${"b".repeat(60)}`, 100);
    assert.deepEqual(chunks, ["a".repeat(60), "b".repeat(60)]);
    assert.deepEqual(chunkBody("short", 100), ["short"]);
  });
});

describe("TurnRegistry", () => {
  it("reports the end of a run once, with how it ended, until the control plane has it", async () => {
    let refusals = 2;
    const { api, calls } = fakeApi((call) =>
      call.action === "complete" && refusals-- > 0 ? { status: 503 } : { status: 200 },
    );
    const turns = registry(api, { retryDelaysMs: [1, 1, 1] });
    const binding = new TurnBinding({ turnId: "turn-1", agentSlug: "ada", conversationKey: "group:g1" });
    const { run, finish } = controllableRun();
    turns.start(binding, run);
    assert.equal(turns.byTurn("turn-1"), binding);
    binding.cardOutcome = { kind: "done" };
    finish();
    for (let i = 0; i < 10; i += 1) await flush();
    const completes = calls.filter((call) => call.action === "complete");
    assert.equal(completes.length, 3, "retried past two refusals");
    assert.deepEqual(completes[2]?.body, { outcome: "done", error: null });
    assert.equal(turns.byTurn("turn-1"), null);
    assert.deepEqual(turns.ended("turn-1"), { outcome: "done", error: null }, "the probe can still tell how it ended");
  });

  it("leaves a run that stopped without finishing to the lease sweep", async () => {
    const { api, calls } = fakeApi();
    const turns = registry(api);
    const binding = new TurnBinding({ turnId: "turn-1", agentSlug: "ada", conversationKey: "group:g1" });
    const { run, finish } = controllableRun();
    turns.start(binding, run);
    finish(); // the stream ended, but the card never saw the final step
    for (let i = 0; i < 5; i += 1) await flush();
    assert.equal(calls.filter((call) => call.action === "complete").length, 0, "nothing reported");
    assert.equal(turns.ended("turn-1"), null, "the probe says gone, so the turn runs again");
    assert.equal(turns.active("ada", "group:g1"), null);
  });

  it("reads the outcome from the card first, then from the run", () => {
    const binding = new TurnBinding({ turnId: "t", agentSlug: "ada", conversationKey: "c" });
    assert.equal(turnOutcome(binding, null), null, "no final step, no outcome");
    assert.deepEqual(turnOutcome(binding, new Error("boom")), { outcome: "failed", error: "boom" });
    binding.cardOutcome = { kind: "error", message: "❌ Error: quota" };
    assert.deepEqual(turnOutcome(binding, null), { outcome: "failed", error: "❌ Error: quota" });
    binding.stopped = true;
    assert.deepEqual(turnOutcome(binding, null), { outcome: "stopped", error: null });
  });

  it("Stop aborts the run working on that turn", () => {
    const turns = registry(fakeApi().api);
    const binding = new TurnBinding({ turnId: "turn-1", agentSlug: "ada", conversationKey: "group:g1" });
    turns.start(binding, controllableRun().run);
    assert.equal(turns.cancel("turn-1"), true);
    assert.equal(binding.abort.signal.aborted, true);
    assert.equal(binding.closing, true, "no follow-up joins a stopped run");
    assert.equal(turns.cancel("turn-unknown"), false);
  });

  it("stops a run whose turn ended elsewhere, but not one the platform hasn't acknowledged yet", async () => {
    for (const [status, aborted] of [["failed", true], ["done", true], ["cancelled", true], ["ready", false], ["working", false]] as const) {
      const { api } = fakeApi((call) => (call.action === "heartbeat" ? { status: 200, body: { status } } : { status: 200 }));
      const turns = new TurnRegistry({ api: () => api, heartbeatMs: 5, retryDelaysMs: [], sleep: async () => {} });
      const binding = new TurnBinding({ turnId: `turn-${status}`, agentSlug: "ada", conversationKey: `group:${status}` });
      const { run, finish } = controllableRun();
      turns.start(binding, run);
      await new Promise((resolve) => setTimeout(resolve, 30));
      assert.equal(binding.abort.signal.aborted, aborted, `heartbeat answering ${status}`);
      finish();
    }
  });

  it("stops a run that produced nothing for too long, and fails its turn", async () => {
    let now = 0;
    const { api, calls } = fakeApi();
    const turns = new TurnRegistry({ api: () => api, heartbeatMs: 5, maxSilenceMs: 1_000, retryDelaysMs: [], sleep: async () => {}, now: () => now });
    const binding = new TurnBinding({ turnId: "turn-1", agentSlug: "ada", conversationKey: "group:g1" });
    const { run, finish } = controllableRun();
    turns.start(binding, run);
    now = 5_000;
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(binding.abort.signal.aborted, true);
    finish();
    for (let i = 0; i < 5; i += 1) await flush();
    assert.equal(calls.find((call) => call.action === "complete")?.body.outcome, "failed");
  });
});

describe("AgentOsAdapter.handleWebhook", () => {
  it("starts a run for a new turn and tracks it", async () => {
    const { api } = fakeApi();
    const turns = registry(api);
    const { run } = controllableRun();
    const { adapter, processed } = adapterWith(turns, api, () => ({ action: "wake", run }));
    const res = await adapter.handleWebhook(post(delivery()));
    assert.equal(res.status, 200);
    assert.equal(((await res.json()) as { status: string }).status, "started");
    assert.equal(processed.length, 1);
    assert.equal(turns.active("ada", "group:g1")?.turnId, "turn-1");
  });

  it("accepts a redelivery of the turn it is running without running it twice", async () => {
    const { api } = fakeApi();
    const turns = registry(api);
    const { adapter, processed } = adapterWith(turns, api, () => ({ action: "wake", run: controllableRun().run }));
    await adapter.handleWebhook(post(delivery()));
    const again = await adapter.handleWebhook(post(delivery({ attempt: 2, redelivery: true })));
    assert.equal(((await again.json()) as { status: string }).status, "running");
    assert.equal(processed.length, 1);
  });

  it("answers 409 for a turn it already ended", async () => {
    const { api } = fakeApi();
    const turns = registry(api);
    const { run, finish } = controllableRun();
    const { adapter, processed } = adapterWith(turns, api, () => ({ action: "wake", run }));
    await adapter.handleWebhook(post(delivery()));
    processed[0]!.binding.cardOutcome = { kind: "done" };
    finish();
    for (let i = 0; i < 5; i += 1) await flush();
    const late = await adapter.handleWebhook(post(delivery({ joinsRunningTurn: true })));
    assert.equal(late.status, 409);
  });

  it("a follow-up joins the running turn and is delivered as a follow-up, never as a run of its own", async () => {
    const { api } = fakeApi();
    const turns = registry(api);
    let first = true;
    const { adapter, processed } = adapterWith(turns, api, () => {
      const outcome = first ? { action: "wake", run: controllableRun().run } : { action: "deliver", run: null };
      first = false;
      return outcome;
    });
    await adapter.handleWebhook(post(delivery()));
    const follow = await adapter.handleWebhook(post(delivery({ joinsRunningTurn: true })));
    assert.equal(((await follow.json()) as { status: string }).status, "redirected");
    assert.equal(processed.length, 2);
    assert.equal(processed[0]!.binding.redirect, false);
    assert.equal(processed[1]!.binding.redirect, true, "the dispatch tells core: join, or discard — never wake");
  });

  it("a follow-up the run never read goes back to the platform with complete", async () => {
    const { api, calls } = fakeApi();
    const turns = registry(api);
    const { run, finish } = controllableRun();
    let first = true;
    const { adapter, processed, queue } = adapterWith(turns, api, () => {
      const outcome = first ? { action: "wake", run } : { action: "deliver", run: null };
      first = false;
      return outcome;
    });
    await adapter.handleWebhook(post(delivery()));
    await adapter.handleWebhook(post(delivery({ joinsRunningTurn: true }, [{ ...delivery().messages[0]!, id: "m2" }])));
    assert.equal(queue.size, 1);
    // The run's final step: its card finishes, with m2 still unread in core's queue.
    noteCard(processed[0]!.binding, { kind: "done" });
    assert.equal(queue.size, 0, "withdrawn, so core can't start a run nobody tracks");
    const late = await adapter.handleWebhook(post(delivery({ joinsRunningTurn: true }, [{ ...delivery().messages[0]!, id: "m3" }])));
    assert.equal(late.status, 409, "a finishing run takes no more follow-ups");
    finish();
    for (let i = 0; i < 5; i += 1) await flush();
    const complete = calls.find((call) => call.action === "complete");
    assert.deepEqual(complete?.body.undelivered, ["m2"]);
    assert.equal(complete?.body.outcome, "done");
  });

  it("a follow-up for a turn whose run isn't here is refused, so the platform redelivers the whole turn", async () => {
    const { api } = fakeApi();
    const { adapter, processed } = adapterWith(registry(api), api, () => ({ action: "deliver", run: null }));
    const res = await adapter.handleWebhook(post(delivery({ joinsRunningTurn: true })));
    assert.equal(res.status, 409);
    assert.equal(processed.length, 0, "nothing reached the agent");
  });

  it("a start that finds the thread still busy is turned away to retry, not slipped into that run", async () => {
    const { api, calls } = fakeApi();
    const { adapter } = adapterWith(registry(api), api, () => ({ action: "discard", run: null }));
    const res = await adapter.handleWebhook(post(delivery()));
    assert.equal(res.status, 503);
    assert.equal(calls.length, 0, "no turn was closed for it");
  });

  it("handles deliveries for one conversation one at a time", async () => {
    const { api } = fakeApi();
    const turns = registry(api);
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const adapter = new AgentOsAdapter({ agentSlug: "ada", userName: "Ada", storage: emptyStorage, turns, api });
    let started = 0;
    void adapter.initialize({
      processMessage: async (_a: unknown, _t: string, message: { raw: AgentOsInbound }) => {
        started += 1;
        await gate;
        message.raw.binding.noteAccepted("wake", controllableRun().run);
      },
    } as never);
    const first = adapter.handleWebhook(post(delivery()));
    const retry = adapter.handleWebhook(post(delivery({ attempt: 2 })));
    await flush();
    assert.equal(started, 1, "the retry waits for the first delivery");
    release();
    assert.equal(((await (await first).json()) as { status: string }).status, "started");
    assert.equal(((await (await retry).json()) as { status: string }).status, "running");
    assert.equal(started, 1);
  });

  it("refuses a delivery for another agent or a malformed body", async () => {
    const { api } = fakeApi();
    const { adapter } = adapterWith(registry(api), api, () => ({ action: "wake", run: null }));
    assert.equal((await adapter.handleWebhook(post(delivery({ agentSlug: "ben" })))).status, 404);
    assert.equal((await adapter.handleWebhook(post({ hello: true }))).status, 400);
  });
});

describe("connect cards on the reply card", () => {
  it("a turn's requests ride on every frame of its card, and a turn without any writes none", () => {
    const binding = new TurnBinding({ turnId: "turn-1", agentSlug: "ada", conversationKey: "group:g1" });
    const context = { get: (key: string) => (key === AGENTOS_TURN_KEY ? binding : undefined) };
    const before = agentosCardMessage({ text: "", status: "Working on it…" }, "working", context);
    assert.equal("requests" in before.agentosCard, false, "a card with nothing asked keeps its old shape");

    binding.addRequest({ kind: "connection", lane: "gws", note: "to read the calendar" });
    binding.addRequest({ kind: "channel", platform: "slack", note: null });
    const working = agentosCardMessage({ text: "", status: "Working on it…" }, "working", context);
    const done = agentosCardMessage({ text: "Connect Google first.", status: "✓" }, "done", context);
    const expected = [
      { kind: "connection", lane: "gws", note: "to read the calendar" },
      { kind: "channel", platform: "slack", note: null },
    ];
    assert.deepEqual(working.agentosCard.requests, expected, "the card shows as soon as the agent asks");
    assert.deepEqual(done.agentosCard.requests, expected, "and stays once the turn has ended");
    assert.notEqual(done.agentosCard.requests, binding.requests, "the card holds its own copy");
  });
});

describe("AgentOsAdapter writes", () => {
  it("a card write lands on its own run's turn, even after the conversation moved on", async () => {
    const { api, calls } = fakeApi();
    const turns = registry(api);
    const adapter = new AgentOsAdapter({ agentSlug: "ada", userName: "Ada", storage: emptyStorage, turns, api });
    const old = new TurnBinding({ turnId: "turn-1", agentSlug: "ada", conversationKey: "group:g1" });
    const current = new TurnBinding({ turnId: "turn-2", agentSlug: "ada", conversationKey: "group:g1" });
    turns.start(current, controllableRun().run);
    const card = agentosCardMessage({ text: "done", status: "✓" }, "done", { get: (key) => (key === AGENTOS_TURN_KEY ? old : undefined) });
    await adapter.postMessage(agentosThreadId("group:g1"), card as never);
    await adapter.postMessage(agentosThreadId("group:g1"), "a note core posted");
    const writes = calls.filter((call) => call.action === "messages");
    assert.equal(writes[0]?.turnId, "turn-1");
    assert.deepEqual(writes[0]?.body.card, { state: "done", steps: [], status: "✓", error: null, buttons: [], mention: null });
    assert.equal(writes[0]?.body.final, true);
    assert.equal(writes[1]?.turnId, "turn-2", "core's own posts go to the running turn");
  });

  it("stops the card when the control plane says the turn ended", async () => {
    const { api } = fakeApi(() => ({ status: 409, body: { error: "turn has ended" } }));
    const turns = registry(api);
    const adapter = new AgentOsAdapter({ agentSlug: "ada", userName: "Ada", storage: emptyStorage, turns, api });
    turns.start(new TurnBinding({ turnId: "turn-1", agentSlug: "ada", conversationKey: "group:g1" }), controllableRun().run);
    await assert.rejects(adapter.postMessage(agentosThreadId("group:g1"), "late"), /refused \(409\)/);
  });
});

describe("the Agent OS live card", () => {
  it("carries a connect request the agent made mid-turn onto the card it writes into the group", async () => {
    const { api, calls } = fakeApi();
    const turns = registry(api);
    const adapter = new AgentOsAdapter({ agentSlug: "ada", userName: "Ada", storage: emptyStorage, turns, api });
    const binding = new TurnBinding({ turnId: "turn-1", agentSlug: "ada", conversationKey: "group:g1" });
    turns.start(binding, controllableRun().run);
    const threadId = agentosThreadId("group:g1");
    const render = {
      platform: "agentos",
      chatThread: { id: threadId, post: (message: unknown) => adapter.postMessage(threadId, message as never) },
      adapter: {
        editMessage: (thread: string, id: string, message: unknown) => adapter.editMessage(thread, id, message as never),
      },
    };
    const context = new Map<string, unknown>([
      ["channel", { platform: "agentos", threadId, messageId: "m1", isDM: false, userId: "user-1" }],
      ["__mastra_chat_channel_render", render],
      [AGENTOS_TURN_KEY, binding],
    ]);
    const session = new LiveCardSession({
      render,
      requestContext: { get: (key: string) => context.get(key) },
      lang: "en",
      sink: agentosCardSink,
      intervalMs: 0,
      now: () => 0,
    });
    // The agent calls `request_connection`: the tool puts the request on the turn.
    session.observe({ type: "tool-call", payload: { toolCallId: "c1", toolName: "request_connection" } });
    binding.addRequest({ kind: "connection", lane: "gws", note: "to read the calendar" });
    await flush();
    session.observe({ type: "text-delta", payload: { text: "Connect Google and I will carry on." } });
    await session.finish({ kind: "done" });
    const writes = calls.filter((call) => call.action === "messages");
    const last = writes[writes.length - 1]!;
    assert.equal(last.body.final, true);
    assert.equal(last.body.body, "Connect Google and I will carry on.");
    assert.deepEqual((last.body.card as { requests?: unknown }).requests, [
      { kind: "connection", lane: "gws", note: "to read the calendar" },
    ]);
  });

  it("writes frames, then one final card naming the asker, and never splits a quiet card", async () => {
    const { api, calls } = fakeApi();
    const turns = registry(api);
    const adapter = new AgentOsAdapter({ agentSlug: "ada", userName: "Ada", storage: emptyStorage, turns, api });
    const binding = new TurnBinding({ turnId: "turn-1", agentSlug: "ada", conversationKey: "group:g1" });
    turns.start(binding, controllableRun().run);
    const threadId = agentosThreadId("group:g1");
    const render = {
      platform: "agentos",
      chatThread: { id: threadId, post: (message: unknown) => adapter.postMessage(threadId, message as never) },
      adapter: {
        editMessage: (thread: string, id: string, message: unknown) => adapter.editMessage(thread, id, message as never),
      },
    };
    const context = new Map<string, unknown>([
      ["channel", { platform: "agentos", threadId, messageId: "m1", isDM: false, userId: "user-1" }],
      ["__mastra_chat_channel_render", render],
      [AGENTOS_TURN_KEY, binding],
    ]);
    let now = 0;
    const session = new LiveCardSession({
      render,
      requestContext: { get: (key: string) => context.get(key) },
      lang: "en",
      sink: agentosCardSink,
      intervalMs: 0,
      now: () => now,
    });
    session.observe({ type: "tool-call", payload: { toolCallId: "c1", toolName: "web_search" } });
    await flush();
    now += 120_000;
    session.observe({ type: "text-delta", payload: { text: "Everything is on track." } });
    await session.finish({ kind: "done" });
    const writes = calls.filter((call) => call.action === "messages");
    const ids = new Set(writes.map((call) => call.body.messageId));
    assert.equal(ids.size, 1, "one card for the whole turn, however long it sat");
    const last = writes[writes.length - 1]!;
    assert.equal(last.body.final, true);
    assert.equal(last.body.body, "Everything is on track.");
    const card = last.body.card as { state: string; mention: string; steps: string[] };
    assert.equal(card.state, "done");
    assert.equal(card.mention, "user-1");
    assert.equal(writes[0]?.body.final, false);
    assert.deepEqual(binding.cardOutcome, { kind: "done" });
  });
});

describe("dispatch for Agent OS turns", () => {
  it("steers even in a group, carries the turn's Stop signal, and reports what core did", async () => {
    const binding = new TurnBinding({ turnId: "turn-1", agentSlug: "ada", conversationKey: "group:g1" });
    const context = new Map<string, unknown>([
      ["channel", { platform: "agentos", isDM: false }],
      [AGENTOS_TURN_KEY, binding],
    ]);
    const routes: string[] = [];
    let signal: unknown;
    const targets: { ifActive?: { behavior: string }; ifIdle: { behavior: string } }[] = [];
    const reply =
      (route: string) =>
      (
        _message: unknown,
        target: { ifActive?: { behavior: string }; ifIdle: { behavior: string; streamOptions: Record<string, unknown> } },
      ) => {
        routes.push(route);
        targets.push(target);
        signal = target.ifIdle.streamOptions.abortSignal;
        return {
          signal: { id: "sig-1" },
          accepted: Promise.resolve({ action: "wake", output: { consumeStream: () => Promise.resolve() } }),
        };
      };
    const args: InboundDispatchArgs = {
      signalContents: "hi",
      attributes: {},
      signalMetadata: {},
      providerOptions: undefined,
      requestContext: { get: (key: string) => context.get(key) },
      memory: { thread: "t", resource: "feed_channel:g1" },
    };
    await dispatchWithoutWaiting({ sendMessage: reply("send"), queueMessage: reply("queue") }, args);
    assert.deepEqual(routes, ["send"]);
    assert.equal(signal, binding.abort.signal);
    assert.equal(binding.accepted?.action, "wake");
    assert.equal(binding.accepted?.signalId, "sig-1");
    assert.deepEqual([targets[0]?.ifActive?.behavior, targets[0]?.ifIdle.behavior], ["discard", "wake"], "a start never joins a winding-down run");
    await binding.accepted?.run;

    const follow = new TurnBinding({ turnId: "turn-1", agentSlug: "ada", conversationKey: "group:g1", redirect: true });
    context.set(AGENTOS_TURN_KEY, follow);
    await dispatchWithoutWaiting({ sendMessage: reply("send") }, args);
    assert.deepEqual([targets[1]?.ifActive?.behavior, targets[1]?.ifIdle.behavior], ["deliver", "discard"], "a follow-up never wakes a run");
  });
});
