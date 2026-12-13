import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { dispatchWithoutWaiting, type InboundDispatchArgs } from "./channel-dispatch.js";
import { __clearChannelTurnListeners, runningChannelTurn, watchChannelTurn } from "./channel-turn-end.js";

function args(isDM: boolean): InboundDispatchArgs {
  const context = new Map<string, unknown>([["channel", { platform: "lark", isDM }]]);
  return {
    signalContents: "hello",
    attributes: {},
    signalMetadata: {},
    providerOptions: undefined,
    requestContext: { get: (key: string) => context.get(key) },
    memory: { thread: "thread-1", resource: "user-1" },
  };
}

/** An agent whose woken run never finishes, recording which route was taken. */
function agentWithEndlessRun() {
  const routes: string[] = [];
  let consumed = false;
  const accepted = (route: string) => {
    routes.push(route);
    return {
      accepted: Promise.resolve({
        action: "wake",
        output: {
          consumeStream: () => {
            consumed = true;
            return new Promise<never>(() => {});
          },
        },
      }),
    };
  };
  return {
    agent: { sendMessage: () => accepted("send"), queueMessage: () => accepted("queue") },
    routes,
    consumed: () => consumed,
  };
}

describe("dispatchWithoutWaiting", () => {
  it("returns once the message is accepted, while the run keeps draining", async () => {
    const { agent, consumed } = agentWithEndlessRun();
    assert.equal(await dispatchWithoutWaiting(agent, args(true)), "sent");
    assert.equal(consumed(), true, "the woken run is still consumed in the background");
  });

  it("delivers a DM into the running turn and queues a group mention as its own", async () => {
    const { agent, routes } = agentWithEndlessRun();
    await dispatchWithoutWaiting(agent, args(true));
    await dispatchWithoutWaiting(agent, args(false));
    assert.deepEqual(routes, ["send", "queue"]);
  });

  it("falls back to sending when the agent can't queue, and yields to upstream when it can do neither", async () => {
    const { agent, routes } = agentWithEndlessRun();
    assert.equal(await dispatchWithoutWaiting({ sendMessage: agent.sendMessage }, args(false)), "sent");
    assert.deepEqual(routes, ["send"]);
    assert.equal(await dispatchWithoutWaiting({}, args(true)), null);
  });
});

describe("a group member's follow-up mention", () => {
  const GROUP = "line:Cgroup1";

  function groupArgs(userId: string, messageId: string, platform = "line"): InboundDispatchArgs {
    const channel = { platform, isDM: false, threadId: GROUP, userId, messageId };
    const context = new Map<string, unknown>([["channel", channel]]);
    return {
      signalContents: "@bot hello",
      attributes: {},
      signalMetadata: {},
      providerOptions: undefined,
      requestContext: { get: (key: string) => context.get(key) },
      memory: { thread: "line-group-1", resource: GROUP },
    };
  }

  /** A run answering `userId` in the group, as agent-activity.ts reports it. Returns its end. */
  function runFor(userId: string, runId: string): () => void {
    let finish = () => {};
    const finished = new Promise<void>((resolve) => {
      finish = resolve;
    });
    __clearChannelTurnListeners();
    const context = new Map<string, unknown>([
      ["channel", { platform: "line", isDM: false, threadId: GROUP, userId, messageId: `m-${runId}` }],
    ]);
    watchChannelTurn("support", { get: (key: string) => context.get(key) }, {
      status: "success",
      runId,
      _waitUntilFinished: () => finished,
    });
    return finish;
  }

  function groupAgent(deliveredTo: string) {
    const routes: string[] = [];
    const agent = {
      id: "support",
      sendMessage: () => {
        routes.push("send");
        return { signal: { id: "sig-1" }, accepted: Promise.resolve({ action: "deliver", runId: deliveredTo }) };
      },
      queueMessage: () => {
        routes.push("queue");
        return { signal: { id: "sig-2" }, accepted: Promise.resolve({ action: "queued" }) };
      },
      cancelQueuedMessages: (target: { signalIds: string[] }) => {
        routes.push(`cancel:${target.signalIds.join(",")}`);
        return { cancelledSignalIds: target.signalIds };
      },
    };
    return { agent, routes };
  }

  it("joins their own running turn on LINE, and anyone else's mention queues", async () => {
    runFor("Ualice", "run-1");
    const { agent, routes } = groupAgent("run-1");
    assert.equal(await dispatchWithoutWaiting(agent, groupArgs("Ualice", "m2")), "sent");
    assert.equal(await dispatchWithoutWaiting(agent, groupArgs("Ubob", "m3")), "queued");
    assert.deepEqual(routes, ["send", "queue"]);
  });

  it("queues on other platforms, where groups keep one turn per mention", async () => {
    runFor("Ualice", "run-1");
    const { agent, routes } = groupAgent("run-1");
    assert.equal(await dispatchWithoutWaiting(agent, groupArgs("Ualice", "m2", "lark")), "queued");
    assert.deepEqual(routes, ["queue"]);
  });

  it("is pulled back out of another member's turn that just took over, and queued", async () => {
    runFor("Ualice", "run-1");
    // Alice's turn ended a moment ago and Bob's queued turn (run-2) started.
    const { agent, routes } = groupAgent("run-2");
    assert.equal(await dispatchWithoutWaiting(agent, groupArgs("Ualice", "m2")), "queued");
    assert.deepEqual(routes, ["send", "cancel:sig-1", "queue"]);
  });

  it("queues once their turn has ended", async () => {
    const finish = runFor("Ualice", "run-1");
    assert.equal(runningChannelTurn("support", "line", GROUP)?.userId, "Ualice");
    finish();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(runningChannelTurn("support", "line", GROUP), null);
    const { agent, routes } = groupAgent("run-1");
    assert.equal(await dispatchWithoutWaiting(agent, groupArgs("Ualice", "m2")), "queued");
    assert.deepEqual(routes, ["queue"]);
  });
});
