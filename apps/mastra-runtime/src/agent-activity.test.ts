import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { Agent } from "@mastra/core/agent";

import { AgentActivity, installAgentActivityTracking, MAX_TRACKED_MS, runChat } from "./agent-activity.js";

/** A stand-in for MastraModelOutput: a public `status` and core's finish signal. */
function fakeOutput() {
  let finish!: () => void;
  const finished = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const output = {
    status: "running",
    _waitUntilFinished: () => finished,
  };
  return { output, finish: (status = "success") => { output.status = status; finish(); } };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

describe("AgentActivity", () => {
  it("counts every run for the busy check, not just every agent", async () => {
    const activity = new AgentActivity();
    const a = fakeOutput();
    const b = fakeOutput();
    assert.equal(activity.runCount(), 0);
    activity.trackOutput("sales", a.output);
    activity.trackOutput("sales", b.output);
    assert.equal(activity.runCount(), 2);
    a.finish();
    await tick();
    assert.equal(activity.runCount(), 1);
    b.output.status = "suspended";
    assert.equal(activity.runCount(), 0, "a run waiting on an approval holds nothing up");
  });

  it("counts an agent once while any of its runs is in flight", async () => {
    const activity = new AgentActivity();
    const a = fakeOutput();
    const b = fakeOutput();
    activity.trackOutput("sales", a.output);
    activity.trackOutput("sales", b.output);
    activity.trackOutput("support", fakeOutput().output);
    assert.deepEqual(activity.busyAgentIds(), ["sales", "support"]);

    a.finish();
    await tick();
    assert.deepEqual(activity.busyAgentIds(), ["sales", "support"]);
    b.finish();
    await tick();
    assert.deepEqual(activity.busyAgentIds(), ["support"]);
  });

  it("drops a run whose status left running before its finish signal fired", () => {
    const activity = new AgentActivity();
    const { output } = fakeOutput();
    activity.trackOutput("sales", output);
    // An approval suspension: the stream stops running and nothing more streams.
    output.status = "suspended";
    assert.deepEqual(activity.busyAgentIds(), []);
  });

  it("falls back to the status alone when the output has no finish signal", () => {
    const activity = new AgentActivity();
    const output = { status: "running" };
    activity.trackOutput("sales", output);
    assert.deepEqual(activity.busyAgentIds(), ["sales"]);
    output.status = "canceled";
    assert.deepEqual(activity.busyAgentIds(), []);
  });

  it("ignores a resolved value that isn't a run output", () => {
    const activity = new AgentActivity();
    activity.trackOutput("sales", undefined);
    activity.trackOutput("sales", { text: "hi" });
    assert.deepEqual(activity.busyAgentIds(), []);
  });

  it("holds a settling run until its promise settles, rejected or not", async () => {
    const activity = new AgentActivity();
    let reject!: (error: Error) => void;
    const run = new Promise((_, fail) => {
      reject = fail;
    });
    run.catch(() => undefined);
    activity.track("sales", run);
    assert.deepEqual(activity.busyAgentIds(), ["sales"]);
    reject(new Error("model down"));
    await tick();
    assert.deepEqual(activity.busyAgentIds(), []);
  });

  it("stops believing a run that never finishes after MAX_TRACKED_MS", () => {
    let now = 1_000;
    const activity = new AgentActivity(() => now);
    activity.trackOutput("sales", { status: "running" });
    now += MAX_TRACKED_MS;
    assert.deepEqual(activity.busyAgentIds(), ["sales"]);
    now += 1;
    assert.deepEqual(activity.busyAgentIds(), []);
  });
});

describe("installAgentActivityTracking", () => {
  it("reports every stream and generate on an Agent by its id, once installed twice", async () => {
    const proto = Agent.prototype as unknown as Record<string, unknown>;
    const saved = {
      stream: proto.stream,
      resumeStream: proto.resumeStream,
      generate: proto.generate,
      resumeGenerate: proto.resumeGenerate,
    };
    const live = fakeOutput();
    let settle!: () => void;
    proto.stream = async () => live.output;
    proto.resumeStream = async () => live.output;
    proto.generate = () =>
      new Promise<void>((resolve) => {
        settle = resolve;
      });
    proto.resumeGenerate = async () => undefined;
    try {
      const activity = new AgentActivity();
      installAgentActivityTracking(activity);
      installAgentActivityTracking(activity);

      const streamer = { id: "sales" } as unknown as Agent;
      const generator = { id: "support" } as unknown as Agent;
      const returned = await (proto.stream as (this: Agent) => Promise<unknown>).call(streamer);
      assert.equal(returned, live.output, "the caller still gets core's output");
      const generating = (proto.generate as (this: Agent) => Promise<void>).call(generator);
      assert.deepEqual(activity.busyAgentIds(), ["sales", "support"]);

      live.finish();
      settle();
      await generating;
      await tick();
      assert.deepEqual(activity.busyAgentIds(), []);
    } finally {
      Object.assign(proto, saved);
    }
  });
});

describe("the chat a run works in", () => {
  const context = (values: Record<string, unknown>) => ({ requestContext: { get: (key: string) => values[key] } });

  it("is the chat its folder is named after", () => {
    assert.equal(runChat(context({ user_email: "wei@example.com", session_id: "0f8c2a3e-1b2c-4d5e-8f90-123456789abc" })), "0f8c2a3e-1b2c-4d5e-8f90-123456789abc");
    // A dispatched child keeps writing into its conversation's folder.
    assert.equal(runChat(context({ user_id: "u1", session_id: "child", workspace_conversation: "parent-chat" })), "parent-chat");
  });

  it("is none without an identity or options, and reading it never throws", () => {
    assert.equal(runChat(undefined), null);
    assert.equal(runChat({}), null);
    assert.equal(runChat(context({})), null);
    assert.equal(runChat({ requestContext: { get: () => { throw new Error("boom"); } } }), null);
  });

  it("is held for as long as the run, beside its agent", async () => {
    const activity = new AgentActivity();
    const a = fakeOutput();
    activity.trackOutput("cody", a.output, "chat-1");
    activity.trackOutput("cody", fakeOutput().output);
    assert.deepEqual([...activity.busyChats()], ["cody/chat-1"]);
    a.finish();
    await tick();
    assert.deepEqual([...activity.busyChats()], []);
    assert.deepEqual(activity.busyAgentIds(), ["cody"], "the run with no chat still counts for its agent");
  });
});
