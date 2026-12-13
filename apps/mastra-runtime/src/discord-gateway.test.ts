import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  clearDiscordConnectError,
  describeGatewayError,
  discordGatewayLogger,
  getDiscordConnectError,
  guardDiscordGateway,
} from "./discord-gateway.js";

type Listener = {
  signal: AbortSignal | undefined;
  finish: () => void;
};

/**
 * A stand-in for the Discord adapter's listener: each start hands core a
 * promise that settles when the session ends — on `finish()` or when the
 * passed abort signal fires, exactly like `runGatewayListener`.
 */
function fakeAdapter() {
  const listeners: Listener[] = [];
  const adapter = {
    async startGatewayListener(
      options: { waitUntil?: (task: Promise<unknown>) => void },
      _durationMs?: number,
      abortSignal?: AbortSignal,
    ) {
      let finish!: () => void;
      const session = new Promise<void>((resolve) => {
        finish = resolve;
        abortSignal?.addEventListener("abort", () => resolve(), { once: true });
      });
      listeners.push({ signal: abortSignal, finish });
      options.waitUntil?.(session);
      return new Response("listening");
    },
  } as {
    startGatewayListener: (
      options: { waitUntil?: (task: Promise<unknown>) => void },
      durationMs?: number,
      abortSignal?: AbortSignal,
    ) => Promise<Response>;
    disconnect?: () => Promise<void>;
  };
  return { adapter, listeners };
}

/**
 * Run one turn of core's reconnect loop: start, and hand back the session
 * promise core would wait on. Wrapped in an object — an async function
 * returning the bare promise would wait for the session itself.
 */
async function oneSession(
  adapter: ReturnType<typeof fakeAdapter>["adapter"],
): Promise<{ session: Promise<unknown> }> {
  let session: Promise<unknown> = Promise.resolve();
  await adapter.startGatewayListener({ waitUntil: (task) => void (session = task) }, 1000);
  return { session };
}

describe("guardDiscordGateway", () => {
  it("gives the adapter a disconnect that ends the live session", async () => {
    const { adapter, listeners } = fakeAdapter();
    guardDiscordGateway(adapter, { agentSlug: "a" });
    const { session } = await oneSession(adapter);
    assert.equal(listeners.length, 1);
    assert.equal(listeners[0]!.signal?.aborted, false);

    await adapter.disconnect!();
    assert.equal(listeners[0]!.signal?.aborted, true);
    await session; // settles, so core's loop moves on…
  });

  it("parks core's reconnect loop after disconnect instead of opening a new session", async () => {
    const { adapter, listeners } = fakeAdapter();
    guardDiscordGateway(adapter, { agentSlug: "a" });
    await oneSession(adapter);
    await adapter.disconnect!();

    // …and the loop's next start must not reach Discord again.
    const { session: parked } = await oneSession(adapter);
    assert.equal(listeners.length, 1);
    const settled = await Promise.race([
      parked.then(() => "settled"),
      new Promise((resolve) => setTimeout(() => resolve("pending"), 20)),
    ]);
    assert.equal(settled, "pending");
  });

  it("backs off when sessions end almost immediately (a refused login)", async () => {
    const { adapter, listeners } = fakeAdapter();
    const sleeps: number[] = [];
    let clock = 0;
    guardDiscordGateway(adapter, {
      agentSlug: "a",
      now: () => clock,
      sleep: async (ms) => {
        sleeps.push(ms);
        clock += ms;
      },
    });

    for (let i = 0; i < 3; i += 1) {
      const { session } = await oneSession(adapter);
      clock += 1_000; // the login failed a second in
      listeners.at(-1)!.finish();
      await session;
    }
    await oneSession(adapter);
    // No wait before the first attempt, then a doubling delay.
    assert.deepEqual(sleeps, [5_000, 10_000, 20_000]);
  });

  it("resets the backoff after a healthy session", async () => {
    const { adapter, listeners } = fakeAdapter();
    const sleeps: number[] = [];
    let clock = 0;
    guardDiscordGateway(adapter, {
      agentSlug: "a",
      now: () => clock,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });
    let { session } = await oneSession(adapter);
    clock += 500;
    listeners.at(-1)!.finish();
    await session;

    ({ session } = await oneSession(adapter)); // one backoff, then a long session
    clock += 24 * 60 * 60 * 1000;
    listeners.at(-1)!.finish();
    await session;

    await oneSession(adapter);
    assert.deepEqual(sleeps, [5_000]);
  });
});

describe("Gateway failure reporting", () => {
  it("records the adapter's listener error and clears it on connect", () => {
    clearDiscordConnectError("rep");
    const logger = discordGatewayLogger("rep");
    const originalError = console.error;
    const originalLog = console.log;
    console.error = () => {};
    console.log = () => {};
    try {
      logger.error("Discord Gateway listener error", { error: "Error: Used disallowed intents" });
      assert.match(getDiscordConnectError("rep") ?? "", /Message Content Intent/);
      logger.info("Discord Gateway connected", { username: "bot" });
      assert.equal(getDiscordConnectError("rep"), null);
    } finally {
      console.error = originalError;
      console.log = originalLog;
    }
  });

  it("names the fix for a reset token", () => {
    assert.match(describeGatewayError("Error [TokenInvalid]: An invalid token was provided."), /fresh token/);
  });
});
