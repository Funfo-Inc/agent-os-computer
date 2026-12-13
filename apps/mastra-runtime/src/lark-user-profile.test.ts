import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { parseLarkUserResponse } from "./lark-user-profile.js";

describe("parseLarkUserResponse", () => {
  it("extracts name and prefers the enterprise email", () => {
    const profile = parseLarkUserResponse({
      code: 0,
      msg: "success",
      data: {
        user: {
          open_id: "ou_9f2b3c",
          name: "佐藤花",
          email: "personal@example.com",
          enterprise_email: "hana.sato@example.com",
        },
      },
    });
    assert.deepEqual(profile, { name: "佐藤花", email: "hana.sato@example.com" });
  });

  it("falls back to the personal email and tolerates a missing name", () => {
    const profile = parseLarkUserResponse({
      code: 0,
      data: { user: { email: "personal@example.com", name: "  " } },
    });
    assert.deepEqual(profile, { name: null, email: "personal@example.com" });
  });

  it("returns null for API errors and malformed bodies", () => {
    // Missing contact scope / user outside visible scope.
    assert.equal(
      parseLarkUserResponse({ code: 99991672, msg: "permission denied" }),
      null,
    );
    assert.equal(parseLarkUserResponse({ code: 0, data: {} }), null);
    assert.equal(parseLarkUserResponse(null), null);
    assert.equal(parseLarkUserResponse("nope"), null);
  });
});
