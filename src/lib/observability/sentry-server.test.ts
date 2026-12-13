import assert from "node:assert/strict";
import { test } from "node:test";

import { isClientGone } from "./sentry-server";

test("a browser that left before the response finished is not reported", () => {
  // What Next aborts `request.signal` with when the client disconnects
  // (next/dist/server/web/spec-extension/adapters/next-request.js).
  class ResponseAborted extends Error {
    override name = "ResponseAborted";
  }
  assert.equal(isClientGone(new ResponseAborted()), true);
  // A timeout or a failed fetch inside the handler is still an error.
  assert.equal(isClientGone(new DOMException("The operation was aborted due to timeout", "TimeoutError")), false);
  assert.equal(isClientGone(new TypeError("fetch failed")), false);
  assert.equal(isClientGone("ResponseAborted"), false);
});
