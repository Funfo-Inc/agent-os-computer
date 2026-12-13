import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import {
  noteLineCountedSend,
  QUOTA_CHECK_INTERVAL_MS,
  quotaLevel,
  resetLineQuotaState,
  type LineQuotaAlert,
} from "./line-quota";

/** LINE's two quota endpoints, answering with the given numbers. */
function quotaFetch(quota: { type: string; value?: number }, used: number) {
  const urls: string[] = [];
  const fake = (async (url: string) => {
    urls.push(String(url));
    const body = String(url).endsWith("/quota/consumption") ? { totalUsage: used } : quota;
    return new Response(JSON.stringify(body), { status: 200 });
  }) as typeof fetch;
  return { fetch: fake, urls };
}

beforeEach(() => resetLineQuotaState());

describe("quotaLevel", () => {
  it("alerts at 80% and when the limit is reached", () => {
    assert.equal(quotaLevel({ limit: 200, used: 159 }), null);
    assert.equal(quotaLevel({ limit: 200, used: 160 }), "low");
    assert.equal(quotaLevel({ limit: 200, used: 200 }), "out");
  });

  it("stays quiet without a limit or a count", () => {
    assert.equal(quotaLevel({ limit: null, used: 5000 }), null);
    assert.equal(quotaLevel({ limit: 200, used: null }), null);
  });
});

describe("noteLineCountedSend", () => {
  it("checks the quota after a send and alerts low at 80%", async () => {
    const { fetch, urls } = quotaFetch({ type: "limited", value: 200 }, 170);
    const alerts: LineQuotaAlert[] = [];
    await noteLineCountedSend("lin", "tok", "sent", {
      fetch,
      now: () => 1_000,
      deliver: async (alert) => void alerts.push(alert),
    });
    assert.equal(urls.length, 2);
    assert.deepEqual(alerts, [{ agentSlug: "lin", level: "low", limit: 200, used: 170 }]);
  });

  it("checks at most once an hour per agent", async () => {
    const { fetch, urls } = quotaFetch({ type: "limited", value: 200 }, 10);
    const deliver = async () => {};
    await noteLineCountedSend("lin", "tok", "sent", { fetch, now: () => 0, deliver });
    await noteLineCountedSend("lin", "tok", "sent", { fetch, now: () => QUOTA_CHECK_INTERVAL_MS - 1, deliver });
    assert.equal(urls.length, 2);
    await noteLineCountedSend("lin", "tok", "sent", { fetch, now: () => QUOTA_CHECK_INTERVAL_MS, deliver });
    assert.equal(urls.length, 4);
    // Another agent has its own account and its own clock.
    await noteLineCountedSend("other", "tok2", "sent", { fetch, now: () => 1, deliver });
    assert.equal(urls.length, 6);
  });

  it("alerts out on the monthly-limit failure even right after a check", async () => {
    const { fetch } = quotaFetch({ type: "limited", value: 200 }, 200);
    const alerts: LineQuotaAlert[] = [];
    const deliver = async (alert: LineQuotaAlert) => void alerts.push(alert);
    await noteLineCountedSend("lin", "tok", "sent", { fetch, now: () => 0, deliver });
    await noteLineCountedSend("lin", "tok", "monthly_limit", { fetch, now: () => 10, deliver });
    // The check found it already out; the failure doesn't say it twice.
    assert.deepEqual(alerts.map((alert) => alert.level), ["out"]);
  });

  it("still alerts out when the quota can't be read", async () => {
    const failing = (async () => new Response("{}", { status: 500 })) as typeof fetch;
    const alerts: LineQuotaAlert[] = [];
    await noteLineCountedSend("lin", "tok", "monthly_limit", {
      fetch: failing,
      now: () => 0,
      deliver: async (alert) => void alerts.push(alert),
    });
    assert.deepEqual(alerts, [{ agentSlug: "lin", level: "out", limit: null, used: null }]);
  });

  it("never throws, even when delivery fails", async () => {
    const { fetch } = quotaFetch({ type: "limited", value: 200 }, 199);
    await noteLineCountedSend("lin", "tok", "sent", {
      fetch,
      now: () => 0,
      deliver: async () => {
        throw new Error("control plane down");
      },
    });
  });

  it("stays quiet for an account with no limit", async () => {
    const { fetch } = quotaFetch({ type: "none" }, 90_000);
    const alerts: LineQuotaAlert[] = [];
    await noteLineCountedSend("lin", "tok", "sent", {
      fetch,
      now: () => 0,
      deliver: async (alert) => void alerts.push(alert),
    });
    assert.deepEqual(alerts, []);
  });
});
