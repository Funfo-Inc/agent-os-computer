import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { japanMonth, parseLineQuotaAlertPayload } from "./line-quota-alert";

describe("japanMonth", () => {
  it("rolls over at midnight Japan time, not UTC", () => {
    // 2026-11-30 15:00 UTC is 2026-12-01 00:00 in Japan.
    assert.equal(japanMonth(new Date("2026-11-30T14:59:59Z")), "2026-11");
    assert.equal(japanMonth(new Date("2026-11-30T15:00:00Z")), "2026-12");
    assert.equal(japanMonth(new Date("2026-12-31T15:00:00Z")), "2027-01");
  });
});

describe("parseLineQuotaAlertPayload", () => {
  it("reads a stored payload", () => {
    assert.deepEqual(
      parseLineQuotaAlertPayload({
        agentSlug: "line-c639fcc9",
        agentName: "Lin",
        level: "low",
        limit: 200,
        used: 170,
        month: "2026-11",
      }),
      { agentSlug: "line-c639fcc9", agentName: "Lin", level: "low", limit: 200, used: 170, month: "2026-11" },
    );
  });

  it("keeps the row without numbers, and names the agent by slug when the name is missing", () => {
    assert.deepEqual(parseLineQuotaAlertPayload({ agentSlug: "lin", level: "out" }), {
      agentSlug: "lin",
      agentName: "lin",
      level: "out",
      limit: null,
      used: null,
      month: "",
    });
  });

  it("drops a payload without an agent or a known level", () => {
    assert.equal(parseLineQuotaAlertPayload({ level: "low" }), null);
    assert.equal(parseLineQuotaAlertPayload({ agentSlug: "lin", level: "high" }), null);
    assert.equal(parseLineQuotaAlertPayload(null), null);
  });
});
