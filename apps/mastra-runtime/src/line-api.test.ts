import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { isMonthlyLimit, LineSendError, lineSend } from "./line-api";

type Call = { url: string; headers: Record<string, string>; body: string };

/** A fetch that answers from a script, one response per call, and records each call. */
function scripted(responses: Array<Response | Error>): { fetch: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const queue = [...responses];
  const fake = (async (url: string, init?: RequestInit) => {
    calls.push({
      url: String(url),
      headers: { ...(init?.headers as Record<string, string>) },
      body: String(init?.body),
    });
    const next = queue.shift();
    if (!next) throw new Error("no scripted response left");
    if (next instanceof Error) throw next;
    return next;
  }) as typeof fetch;
  return { fetch: fake, calls };
}

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

const noSleep = async () => {};
const PUSH = "/v2/bot/message/push";

describe("lineSend", () => {
  it("sends a push with a retry key and returns the sent ids", async () => {
    const { fetch, calls } = scripted([json(200, { sentMessages: [{ id: "m1" }, { id: "m2" }] })]);
    const result = await lineSend("tok", PUSH, { to: "U1", messages: [] }, { fetch, sleep: noSleep, retryKey: () => "key-1" });
    assert.deepEqual(result.sentMessageIds, ["m1", "m2"]);
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.url, "https://api.line.me/v2/bot/message/push");
    assert.equal(calls[0]!.headers["X-Line-Retry-Key"], "key-1");
    assert.equal(calls[0]!.headers.Authorization, "Bearer tok");
  });

  it("retries a push once after a 5xx, with the same key", async () => {
    const { fetch, calls } = scripted([
      json(500, { message: "Internal error" }),
      json(200, { sentMessages: [{ id: "m1" }] }),
    ]);
    const result = await lineSend("tok", PUSH, {}, { fetch, sleep: noSleep, retryKey: () => "key-2" });
    assert.deepEqual(result.sentMessageIds, ["m1"]);
    assert.equal(calls.length, 2);
    assert.equal(calls[0]!.headers["X-Line-Retry-Key"], "key-2");
    assert.equal(calls[1]!.headers["X-Line-Retry-Key"], "key-2");
    assert.equal(calls[0]!.body, calls[1]!.body);
  });

  it("retries a push once after a network error", async () => {
    const { fetch, calls } = scripted([
      new Error("socket hang up"),
      json(200, { sentMessages: [{ id: "m1" }] }),
    ]);
    const result = await lineSend("tok", PUSH, {}, { fetch, sleep: noSleep });
    assert.deepEqual(result.sentMessageIds, ["m1"]);
    assert.equal(calls.length, 2);
  });

  it("treats a 409 for an already accepted retry key as sent", async () => {
    // The first attempt went through but its answer was lost; LINE refuses
    // the repeat instead of sending twice.
    const { fetch } = scripted([
      new Error("timeout"),
      json(409, { message: "The retry key is already accepted" }, { "x-line-accepted-request-id": "req-1" }),
    ]);
    const result = await lineSend("tok", PUSH, {}, { fetch, sleep: noSleep });
    assert.deepEqual(result.sentMessageIds, []);
  });

  it("doesn't retry a 4xx, and keeps LINE's message", async () => {
    const { fetch, calls } = scripted([json(400, { message: "The request body has 1 error(s)" })]);
    await assert.rejects(
      lineSend("tok", PUSH, {}, { fetch, sleep: noSleep }),
      (err: unknown) =>
        err instanceof LineSendError &&
        err.status === 400 &&
        err.detail === "The request body has 1 error(s)" &&
        !err.monthlyLimit,
    );
    assert.equal(calls.length, 1);
  });

  it("marks the monthly-limit 429 and doesn't retry it", async () => {
    const { fetch, calls } = scripted([json(429, { message: "You have reached your monthly limit." })]);
    await assert.rejects(
      lineSend("tok", PUSH, {}, { fetch, sleep: noSleep }),
      (err: unknown) => err instanceof LineSendError && err.monthlyLimit,
    );
    assert.equal(calls.length, 1);
  });

  it("gives up after the one retry", async () => {
    const { fetch, calls } = scripted([json(503, {}), json(502, {})]);
    await assert.rejects(
      lineSend("tok", PUSH, {}, { fetch, sleep: noSleep }),
      (err: unknown) => err instanceof LineSendError && err.status === 502 && err.detail === "HTTP 502",
    );
    assert.equal(calls.length, 2);
  });

  it("sends a reply without a retry key and never retries it", async () => {
    // A reply token is single-use: a second attempt could only fail.
    const { fetch, calls } = scripted([json(500, {})]);
    await assert.rejects(lineSend("tok", "/v2/bot/message/reply", {}, { fetch, sleep: noSleep }));
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.headers["X-Line-Retry-Key"], undefined);
  });
});

describe("isMonthlyLimit", () => {
  it("tells running out apart from the rate limit", () => {
    assert.equal(isMonthlyLimit(429, "You have reached your monthly limit."), true);
    assert.equal(isMonthlyLimit(429, "Too Many Requests"), false);
    assert.equal(isMonthlyLimit(400, "monthly limit"), false);
  });
});
