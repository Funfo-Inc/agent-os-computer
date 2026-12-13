import assert from "node:assert/strict";
import { test } from "node:test";

import { createRateLimiter, isSameOriginRequest } from "./request-guards";

test("Fetch Metadata decides when the browser sends it", () => {
  assert.equal(isSameOriginRequest(new Headers({ "sec-fetch-site": "same-origin" })), true);
  for (const site of ["same-site", "cross-site", "none"]) {
    // Even with a matching Origin: Sec-Fetch-Site is the browser's own verdict.
    const headers = new Headers({
      "sec-fetch-site": site,
      origin: "https://app.agent-os.example",
      host: "app.agent-os.example",
    });
    assert.equal(isSameOriginRequest(headers), false, site);
  }
});

test("without Fetch Metadata, Origin must match the request host", () => {
  assert.equal(
    isSameOriginRequest(new Headers({ origin: "https://app.agent-os.example", host: "app.agent-os.example" })),
    true,
  );
  assert.equal(
    isSameOriginRequest(
      new Headers({
        origin: "https://app.agent-os.example",
        host: "internal:3000",
        "x-forwarded-host": "app.agent-os.example",
      }),
    ),
    true,
  );
  assert.equal(
    isSameOriginRequest(new Headers({ origin: "https://evil.example", host: "app.agent-os.example" })),
    false,
  );
  assert.equal(isSameOriginRequest(new Headers({ origin: "null", host: "app.agent-os.example" })), false);
  assert.equal(isSameOriginRequest(new Headers({ host: "app.agent-os.example" })), false, "no signal at all");
});

test("the limiter allows a burst up to the limit per window, then says when to retry", () => {
  const limit = createRateLimiter(3, 60_000);
  assert.equal(limit("t:u", 0).limited, false);
  assert.equal(limit("t:u", 1).limited, false);
  assert.equal(limit("t:u", 2).limited, false);
  const blocked = limit("t:u", 10_000);
  assert.deepEqual(blocked, { limited: true, retryAfterSeconds: 50 });
  // Other callers have their own budget.
  assert.equal(limit("t:other", 10_000).limited, false);
  // A new window starts fresh.
  assert.equal(limit("t:u", 60_000).limited, false);
});
