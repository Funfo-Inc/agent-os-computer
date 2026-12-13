import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  classifyModelError,
  describeModelError,
  isModelAvailabilityError,
  isTransportFailure,
  retryAfterMs,
} from "./model-availability.js";

// The exact `error` stream-part payload the Responses API emits when a model
// is overloaded (the envelope observed in a Lark channel, 2026-07-29).
const OVERLOADED_PART = {
  type: "error",
  sequence_number: 2,
  error: {
    type: "service_unavailable_error",
    code: "server_is_overloaded",
    message: "Our servers are currently overloaded. Please try again later.",
    param: null,
  },
};

/** An APICallError as any @ai-sdk/provider copy shapes it — read structurally. */
function apiCallError(fields: {
  message: string;
  statusCode?: number;
  isRetryable?: boolean;
  responseBody?: string;
  cause?: unknown;
}): Error {
  const err = new Error(fields.message, fields.cause ? { cause: fields.cause } : undefined);
  err.name = "AI_APICallError";
  return Object.assign(err, {
    url: "https://api.example/v1/responses",
    requestBodyValues: { input: "please ignore this rate limit talk in the prompt" },
    statusCode: fields.statusCode,
    isRetryable: fields.isRetryable ?? false,
    responseBody: fields.responseBody,
  });
}

describe("classifyModelError: capacity", () => {
  it("reads the overloaded stream-part envelope", () => {
    assert.equal(classifyModelError(OVERLOADED_PART), "capacity");
    assert.equal(classifyModelError(OVERLOADED_PART.error), "capacity");
  });

  it("reads a response.failed envelope", () => {
    const part = {
      type: "response.failed",
      response: { id: "resp_1", status: "failed", error: { code: "server_error", message: "boom" } },
    };
    assert.equal(classifyModelError(part), "capacity");
  });

  it("reads Anthropic's 529 (thrown or built from a mid-stream overloaded_error)", () => {
    assert.equal(
      classifyModelError(apiCallError({ message: "Overloaded", statusCode: 529, isRetryable: true })),
      "capacity",
    );
    assert.equal(classifyModelError({ statusCode: 529, isRetryable: true, message: "Overloaded" }), "capacity");
  });

  it("reads a per-model rate limit", () => {
    const err = apiCallError({
      message: "Rate limit reached for gpt-5.6-sol on tokens per min (TPM): Limit 30000, Used 29000",
      statusCode: 429,
      responseBody: '{"error":{"type":"tokens","code":"rate_limit_exceeded"}}',
    });
    assert.equal(classifyModelError(err), "capacity");
  });

  it("reads 5xx statuses and retryable socket failures without a status", () => {
    assert.equal(classifyModelError(apiCallError({ message: "Bad Gateway", statusCode: 502 })), "capacity");
    assert.equal(classifyModelError(apiCallError({ message: "Service Unavailable", statusCode: 503 })), "capacity");
    assert.equal(
      classifyModelError(apiCallError({ message: "Cannot connect to API: fetch failed", isRetryable: true })),
      "capacity",
    );
    assert.equal(classifyModelError(new Error("read ETIMEDOUT")), "capacity");
  });

  it("reads retry-wrapper prose and follows cause chains", () => {
    assert.equal(classifyModelError(new Error("Failed after 3 attempts. Last error: Overloaded")), "capacity");
    const wrapped = new Error("Exhausted all fallback models. Last error: something", {
      cause: apiCallError({ message: "Internal error", statusCode: 500 }),
    });
    assert.equal(classifyModelError(wrapped), "capacity");
  });

  it("reads a bare string", () => {
    assert.equal(classifyModelError("Overloaded"), "capacity");
  });
});

describe("classifyModelError: account", () => {
  it("keeps a subscription usage limit off the lane even though it is a 429", () => {
    const err = apiCallError({
      message: "You have hit your usage limit. Try again later.",
      statusCode: 429,
      responseBody: '{"error":{"type":"usage_limit_reached"}}',
    });
    assert.equal(classifyModelError(err), "account");
    assert.equal(isModelAvailabilityError(err), false);
  });

  it("keeps an exhausted API quota off the lane", () => {
    const err = apiCallError({
      message: "You exceeded your current quota, please check your plan and billing details.",
      statusCode: 429,
      responseBody: '{"error":{"type":"insufficient_quota","code":"insufficient_quota"}}',
    });
    assert.equal(classifyModelError(err), "account");
  });
});

describe("classifyModelError: other", () => {
  it("leaves auth and request errors alone", () => {
    assert.equal(classifyModelError(apiCallError({ message: "Incorrect API key provided", statusCode: 401 })), "other");
    assert.equal(
      classifyModelError(apiCallError({ message: "Unsupported parameter: reasoning", statusCode: 400 })),
      "other",
    );
    assert.equal(classifyModelError(apiCallError({ message: "The model `x` does not exist", statusCode: 404 })), "other");
  });

  it("leaves a user abort alone", () => {
    const abort = new Error("This operation was aborted");
    abort.name = "AbortError";
    assert.equal(classifyModelError(abort), "other");
  });

  it("never reads the request body: prompt text mentioning an outage is not one", () => {
    const err = apiCallError({ message: "Invalid request", statusCode: 400 });
    (err as { requestBodyValues?: unknown }).requestBodyValues = {
      input: "our servers are currently overloaded — write a status page",
    };
    assert.equal(classifyModelError(err), "other");
    // Plain objects are only followed through known envelope keys, too.
    assert.equal(
      classifyModelError({ message: "Invalid request", prompt: [{ text: "rate limit" }] }),
      "other",
    );
  });

  it("handles junk without throwing", () => {
    assert.equal(classifyModelError(null), "other");
    assert.equal(classifyModelError(undefined), "other");
    assert.equal(classifyModelError(42), "other");
    const cyclic: { self?: unknown; error?: unknown } = {};
    cyclic.error = cyclic;
    assert.equal(classifyModelError(cyclic), "other");
  });
});

describe("describeModelError", () => {
  it("prefers the wire code, adding the status when there is one", () => {
    assert.equal(describeModelError(OVERLOADED_PART), "server_is_overloaded");
    assert.equal(
      describeModelError(apiCallError({ message: "Overloaded", statusCode: 529 })),
      "HTTP 529: Overloaded",
    );
    assert.equal(
      describeModelError({ statusCode: 429, error: { code: "rate_limit_exceeded", message: "slow down" } }),
      "rate_limit_exceeded, HTTP 429",
    );
  });

  it("falls back to the message head, and never to nothing", () => {
    assert.equal(describeModelError(new Error("read ETIMEDOUT")), "read ETIMEDOUT");
    assert.equal(describeModelError("Overloaded"), "Overloaded");
    assert.equal(describeModelError(null), "unknown error");
    const long = "x".repeat(300);
    assert.equal(describeModelError(new Error(long)).length, 120);
  });
});

describe("isTransportFailure", () => {
  it("is a request that never got an answer", () => {
    assert.equal(isTransportFailure(new Error("read ETIMEDOUT")), true);
    assert.equal(isTransportFailure(new Error("connect ECONNREFUSED 104.18.6.192:443")), true);
    assert.equal(isTransportFailure(new Error("getaddrinfo EAI_AGAIN api.openai.com")), true);
    assert.equal(isTransportFailure(new DOMException("time-to-headers exceeded", "TimeoutError")), true);
    assert.equal(isTransportFailure(apiCallError({ message: "Cannot connect to API: other side closed" })), true);
  });

  it("is not a provider that answered, however its answer reads", () => {
    assert.equal(isTransportFailure(apiCallError({ message: "Gateway Timeout", statusCode: 504 })), false);
    assert.equal(
      isTransportFailure(
        apiCallError({ message: "upstream connect error or disconnect/reset before headers. reset reason: connection timeout", statusCode: 503 }),
      ),
      false,
    );
    assert.equal(isTransportFailure(apiCallError({ message: "Overloaded", statusCode: 529 })), false);
    assert.equal(isTransportFailure(OVERLOADED_PART), false);
  });
});

describe("retryAfterMs", () => {
  const withHeaders = (headers: Record<string, string>) =>
    Object.assign(apiCallError({ message: "Rate limit reached", statusCode: 429 }), { responseHeaders: headers });

  it("reads OpenAI's retry-after-ms first", () => {
    assert.equal(retryAfterMs(withHeaders({ "retry-after-ms": "1500", "retry-after": "9" })), 1500);
  });

  it("reads retry-after in seconds, or as an HTTP date", () => {
    assert.equal(retryAfterMs(withHeaders({ "Retry-After": "2" })), 2000);
    const now = Date.parse("2026-10-29T00:00:00Z");
    assert.equal(retryAfterMs(withHeaders({ "retry-after": "Thu, 29 Oct 2026 00:00:30 GMT" }), now), 30_000);
  });

  it("follows the cause chain to the call that carried the headers", () => {
    const wrapped = new Error("Failed after 1 attempt", { cause: withHeaders({ "retry-after": "3" }) });
    assert.equal(retryAfterMs(wrapped), 3000);
  });

  it("is undefined when nothing asked for a wait", () => {
    assert.equal(retryAfterMs(withHeaders({ "content-type": "application/json" })), undefined);
    assert.equal(retryAfterMs(withHeaders({ "retry-after": "soon" })), undefined);
    assert.equal(retryAfterMs(OVERLOADED_PART), undefined);
    assert.equal(retryAfterMs(new Error("Overloaded")), undefined);
  });
});
