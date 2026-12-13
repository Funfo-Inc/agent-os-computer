import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";

import { RequestContext } from "@mastra/core/request-context";

import { loadEnv } from "../config.js";
import { loadRuntimeSecretStore, patchRuntimeSecrets } from "../secrets.js";
import { slackAccessSecretKeys } from "../slack-access-store.js";

import {
  explainSlackError,
  parseSlackTarget,
  renderSlackText,
  SLACK_TOOLS_SYSTEM_PROMPT,
  slackSearchMessagesTool,
  toSlackTs,
} from "./slack.js";

describe("parseSlackTarget", () => {
  it("reads conversation ids, names and people", () => {
    assert.deepEqual(parseSlackTarget("C0123ABCD"), { kind: "id", id: "C0123ABCD" });
    assert.deepEqual(parseSlackTarget("D0123ABCD"), { kind: "id", id: "D0123ABCD" });
    assert.deepEqual(parseSlackTarget("#General"), { kind: "name", name: "general" });
    assert.deepEqual(parseSlackTarget("sales-jp"), { kind: "name", name: "sales-jp" });
    assert.deepEqual(parseSlackTarget("U0456EFGH"), { kind: "user", ref: "U0456EFGH" });
    assert.deepEqual(parseSlackTarget("@mei"), { kind: "user", ref: "mei" });
    assert.deepEqual(parseSlackTarget("mei@acme.co.jp"), { kind: "user", ref: "mei@acme.co.jp" });
    assert.equal(parseSlackTarget("  "), null);
  });

  it("reads a message link, with or without its thread", () => {
    assert.deepEqual(parseSlackTarget("https://acme.slack.com/archives/C0123ABCD/p1729830000123456"), {
      kind: "permalink",
      channel: "C0123ABCD",
      ts: "1729830000.123456",
      threadTs: null,
    });
    assert.deepEqual(
      parseSlackTarget(
        "https://acme.slack.com/archives/C0123ABCD/p1729830500000100?thread_ts=1729830000.123456&cid=C0123ABCD",
      ),
      { kind: "permalink", channel: "C0123ABCD", ts: "1729830500.000100", threadTs: "1729830000.123456" },
    );
  });
});

describe("toSlackTs", () => {
  it("passes a ts through and turns dates into one", () => {
    assert.equal(toSlackTs("1729830000.123456"), "1729830000.123456");
    assert.equal(toSlackTs("2026-10-01T00:00:00Z"), String(Date.parse("2026-10-01T00:00:00Z") / 1000) + ".000000");
    assert.equal(toSlackTs("not a date"), null);
    assert.equal(toSlackTs(undefined), null);
  });
});

describe("renderSlackText", () => {
  it("turns Slack markup into plain words", () => {
    const names = new Map([["U1", "Mei"]]);
    assert.equal(
      renderSlackText("<@U1> see <#C9|sales> and <https://x.co|the doc> &amp; <!here>", names),
      "@Mei see #sales and the doc (https://x.co) & @here",
    );
    assert.equal(renderSlackText("ping <@U2>", names), "ping @U2");
  });
});

describe("explainSlackError", () => {
  it("sends a dead token to the connect card", () => {
    assert.match(explainSlackError("search.messages", "token_revoked"), /request_connection.*'slack'/);
    assert.match(explainSlackError("chat.postMessage", "missing_scope"), /reconnect/);
    assert.match(explainSlackError("conversations.history", "ratelimited", "30"), /30s/);
    assert.match(explainSlackError("chat.postMessage", "not_in_channel"), /isn't a member/);
  });
});

describe("slack tools without a connection", () => {
  it("point the agent at the connect card instead of failing opaquely", async () => {
    const saved = { root: process.env.MASTRA_ROOT, tenant: process.env.TENANT_ID, secret: process.env.FUNFO_GATEWAY_SECRET };
    const root = await mkdtemp(join(tmpdir(), "slack-tools-test-"));
    process.env.MASTRA_ROOT = root;
    process.env.TENANT_ID = "tenant-1";
    process.env.FUNFO_GATEWAY_SECRET = "gateway-secret";
    try {
      const rc = new RequestContext();
      rc.set("agent_slug", "never-connected-agent");
      await assert.rejects(
        slackSearchMessagesTool.execute!({ query: "launch" }, { requestContext: rc } as never),
        /request_connection.*'slack'/,
      );
    } finally {
      for (const [key, value] of [
        ["MASTRA_ROOT", saved.root],
        ["TENANT_ID", saved.tenant],
        ["FUNFO_GATEWAY_SECRET", saved.secret],
      ] as const) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      await rm(root, { recursive: true, force: true });
    }
  });

  it("refuse a teammate on someone else's connection, without retrying", async () => {
    const saved = { root: process.env.MASTRA_ROOT, tenant: process.env.TENANT_ID, secret: process.env.FUNFO_GATEWAY_SECRET };
    const root = await mkdtemp(join(tmpdir(), "slack-tools-guard-"));
    process.env.MASTRA_ROOT = root;
    process.env.TENANT_ID = "tenant-1";
    process.env.FUNFO_GATEWAY_SECRET = "gateway-secret";
    try {
      const env = loadEnv();
      const store = await loadRuntimeSecretStore(env);
      const keys = slackAccessSecretKeys("shared-agent");
      await patchRuntimeSecrets({
        env,
        store,
        namespace: "slack",
        patch: { [keys.userToken]: "xoxp-mei", [keys.connectedBy]: "user-mei", [keys.userName]: "Mei" },
        source: "test",
      });
      const rc = new RequestContext();
      rc.set("agent_slug", "shared-agent");
      rc.set("session_id", "s-1");
      rc.set("user_id", "user-ken");
      rc.set("owner_user_id", "user-mei");
      await assert.rejects(
        slackSearchMessagesTool.execute!({ query: "salary" }, { requestContext: rc } as never),
        /signed in as Mei.*only works on their behalf.*Do not retry/,
      );
    } finally {
      for (const [key, value] of [
        ["MASTRA_ROOT", saved.root],
        ["TENANT_ID", saved.tenant],
        ["FUNFO_GATEWAY_SECRET", saved.secret],
      ] as const) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      await rm(root, { recursive: true, force: true });
    }
  });

  it("guidance separates working in Slack from being reachable in Slack", () => {
    assert.match(SLACK_TOOLS_SYSTEM_PROMPT, /request_channel/);
    assert.match(SLACK_TOOLS_SYSTEM_PROMPT, /AS that person/);
  });
});
