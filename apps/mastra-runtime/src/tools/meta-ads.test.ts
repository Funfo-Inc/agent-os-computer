import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { agentScopedSecretKey } from "../secrets.js";
import { TOOL_AUTH_REQUIREMENTS } from "./auth-requirements.js";
import {
  META_ADS_CONNECTION_TOOL_ID,
  META_ADS_NOT_CONNECTED,
  META_ADS_TOKEN_KEY,
  dropMetaAdsConnection,
  guardMetaAdsChangeTool,
  isMetaAdsReadTool,
  listMetaAdsTools,
  metaAdsChangeRefusal,
  metaAdsConnectionReport,
  metaAdsSecretName,
  pickMetaAdsToken,
  resolveMetaAdsTools,
  type MetaAdsDeps,
} from "./meta-ads.js";

const MEMBER = "7f1c0a52-1111-4222-8333-444455556666";
const TOKEN = `EAA${"b".repeat(60)}`;

function turn(values: Record<string, unknown>) {
  return { requestContext: { get: (key: string) => values[key] } };
}

type FakeTool = {
  id: string;
  execute: (input: unknown, context: unknown) => unknown;
  mcp?: { annotations?: { readOnlyHint?: boolean } };
};

function tool(id: string, annotations?: { readOnlyHint?: boolean }): FakeTool {
  return { id, execute: (input) => ({ ran: id, input }), ...(annotations ? { mcp: { annotations } } : {}) };
}

/** Meta's server as a test sees it: each connect is counted, and answers what `answer` says. */
function fakeMeta(
  answer: (seen: { refused: number | null; detail: string }) => {
    tools: Record<string, unknown>;
    errors?: Record<string, string>;
  },
) {
  const log = { connects: 0, closes: 0, tokens: [] as string[] };
  const connect: NonNullable<MetaAdsDeps["connect"]> = (token, seen) => {
    log.connects += 1;
    log.tokens.push(token);
    return {
      list: async () => {
        const listed = answer(seen);
        return { tools: listed.tools, errors: listed.errors ?? {} };
      },
      close: async () => {
        log.closes += 1;
      },
    };
  };
  return { connect, log };
}

const TOOLS = {
  meta_ads_get_ad_accounts: tool("meta_ads_get_ad_accounts"),
  meta_ads_insights_get: tool("meta_ads_insights_get"),
  meta_ads_update_entity: tool("meta_ads_update_entity"),
  meta_ads_activate_entity: tool("meta_ads_activate_entity"),
};

describe("the per-agent token", () => {
  it("is stored under the name the secret store gives a per-agent key", () => {
    for (const slug of ["meta-ads-c639fcc9", "Meta.Ads agent", "--x--"]) {
      assert.equal(metaAdsSecretName(slug), agentScopedSecretKey(META_ADS_TOKEN_KEY, slug), slug);
    }
    assert.equal(metaAdsSecretName("meta-ads-c639fcc9"), "META_ADS_TOKEN__META_ADS_C639FCC9");
  });

  it("is the calling agent's own, with no agent-computer-wide fallback", () => {
    const env = { META_ADS_TOKEN: "shared", META_ADS_TOKEN__MILO: ` ${TOKEN} ` };
    assert.equal(pickMetaAdsToken(env, "milo"), TOKEN);
    assert.equal(pickMetaAdsToken(env, "other"), null);
    assert.equal(pickMetaAdsToken(env, null), null);
  });

  it("marks the lane on the connection tool", () => {
    assert.deepEqual(
      { kind: TOOL_AUTH_REQUIREMENTS[META_ADS_CONNECTION_TOOL_ID]?.kind, lane: TOOL_AUTH_REQUIREMENTS[META_ADS_CONNECTION_TOOL_ID]?.lane },
      { kind: "connection", lane: "meta-ads" },
    );
  });
});

describe("which of Meta's tools only read", () => {
  it("knows the read tools Meta documents", () => {
    for (const name of [
      "ads_get_ad_accounts",
      "ads_get_ad_entities",
      "ads_get_field_context",
      "ads_get_opportunity_score",
      "ads_get_ad_preview",
      "ads_get_errors",
      "ads_get_help_article",
      "ads_insights_get",
      "ads_insights_benchmarks",
      "ads_library_search",
      "ads_account_get_activity_logs",
      "ads_catalog_list_products",
      "ads_catalog_get_diagnostics",
    ]) {
      assert.equal(isMetaAdsReadTool(name), true, name);
    }
  });

  it("treats everything that changes ads as a change", () => {
    for (const name of [
      "ads_create_campaign",
      "ads_create_ad_set",
      "ads_create_ad",
      "ads_update_entity",
      "ads_activate_entity",
      "ads_boost_ig_post",
      "ads_delete_entity",
      "ads_catalog_create_product_set",
      "ads_custom_audience_create",
      "ads_custom_audience_add_users",
    ]) {
      assert.equal(isMetaAdsReadTool(name), false, name);
    }
  });

  it("treats a name it doesn't know as a change", () => {
    // Meta adds tools without notice; a new one that spends must not pass as a read.
    for (const name of ["ads_spend_everything", "ads_getaway", "ads_library_search_and_boost", "something_else"]) {
      assert.equal(isMetaAdsReadTool(name), false, name);
    }
  });

  it("lets Meta's own annotation decide when it sends one", () => {
    assert.equal(isMetaAdsReadTool("ads_brand_new_report", { readOnlyHint: true }), true);
    assert.equal(isMetaAdsReadTool("ads_get_and_fix", { readOnlyHint: false }), false);
    assert.equal(isMetaAdsReadTool("ads_get_ad_accounts", {}), true);
    assert.equal(isMetaAdsReadTool("ads_get_ad_accounts", null), true);
  });
});

describe("who may change ads", () => {
  it("lets a member's own turn through", () => {
    assert.equal(metaAdsChangeRefusal(turn({ user_id: MEMBER, session_id: "s1" })), null);
    for (const trigger_kind of ["chat", "feed_channel", "project_topic", "project_artifact"]) {
      assert.equal(metaAdsChangeRefusal(turn({ user_id: MEMBER, trigger_kind })), null, trigger_kind);
    }
  });

  it("refuses a task's run, and says how the change gets made", () => {
    const why = metaAdsChangeRefusal(turn({ owner_user_id: MEMBER, trigger_kind: "task_ticket" }));
    assert.match(why ?? "", /task's run/);
    assert.match(why ?? "", /replying in a chat/);
  });

  it("refuses a visitor, a caller, another agent's run and an evaluation", () => {
    assert.ok(metaAdsChangeRefusal(turn({ user_id: MEMBER, visitor_turn: true })));
    assert.ok(metaAdsChangeRefusal(turn({ user_id: MEMBER, call_origin: "phone" })));
    assert.ok(metaAdsChangeRefusal(turn({ user_id: MEMBER, assessment_mode: true })));
    assert.ok(metaAdsChangeRefusal(turn({ user_id: MEMBER, eval_run_id: "e1" })));
    assert.ok(metaAdsChangeRefusal(turn({ user_id: MEMBER, trigger_kind: "agent_run" })));
    assert.ok(metaAdsChangeRefusal(turn({ user_id: MEMBER, trigger_kind: "webhook" })));
  });

  it("refuses when nobody is behind the message", () => {
    assert.match(metaAdsChangeRefusal(turn({ channel: "lark" })) ?? "", /No member/);
    assert.ok(metaAdsChangeRefusal(undefined));
  });

  it("guards a change tool without touching the tool itself", async () => {
    class Listed {
      id = "meta_ads_update_entity";
      calls = 0;
      execute(input: unknown) {
        this.calls += 1;
        return { ok: true, input };
      }
      describe() {
        return this.id;
      }
    }
    const original = new Listed();
    const guarded = guardMetaAdsChangeTool(original);

    assert.notEqual(guarded, original);
    assert.equal(guarded.id, original.id);
    assert.equal(guarded.describe(), "meta_ads_update_entity", "the copy keeps the tool's own methods");
    const run = guarded.execute as unknown as (input: unknown, context: unknown) => unknown;
    assert.throws(() => run({}, turn({ trigger_kind: "task_ticket", owner_user_id: MEMBER })), /task's run/);
    assert.equal(original.calls, 0, "a refused call never reaches Meta");

    assert.deepEqual(await run({ budget: 6000 }, turn({ user_id: MEMBER })), { ok: true, input: { budget: 6000 } });
    assert.equal(original.calls, 1);
  });

  it("leaves a thing with nothing to run alone", () => {
    const bare = { id: "x" };
    assert.equal(guardMetaAdsChangeTool(bare), bare);
  });
});

describe("listing Meta's tools for an agent", () => {
  it("says needs_auth with no token, and asks Meta nothing", async () => {
    const meta = fakeMeta(() => ({ tools: TOOLS }));
    const listing = await listMetaAdsTools("no-token", {}, { env: {}, connect: meta.connect });
    assert.deepEqual(listing, { status: "needs_auth" });
    assert.equal(meta.log.connects, 0);
    assert.deepEqual(await resolveMetaAdsTools("no-token", { env: {}, connect: meta.connect }), {});
  });

  it("hands back every tool, with the ones that change ads guarded", async () => {
    const slug = "listing-a";
    const meta = fakeMeta(() => ({ tools: TOOLS }));
    const env = { [metaAdsSecretName(slug)]: TOKEN };
    const listing = await listMetaAdsTools(slug, {}, { env, connect: meta.connect, now: () => 1_000 });

    assert.equal(listing.status, "connected");
    if (listing.status !== "connected") return;
    assert.deepEqual(meta.log.tokens, [TOKEN]);
    assert.deepEqual(listing.readTools.sort(), ["meta_ads_get_ad_accounts", "meta_ads_insights_get"]);
    assert.deepEqual(listing.changeTools.sort(), ["meta_ads_activate_entity", "meta_ads_update_entity"]);
    assert.equal(listing.tools.meta_ads_get_ad_accounts, TOOLS.meta_ads_get_ad_accounts, "a read tool is Meta's own");

    const change = listing.tools.meta_ads_update_entity as FakeTool;
    assert.notEqual(change, TOOLS.meta_ads_update_entity);
    assert.throws(() => change.execute({}, turn({ user_id: MEMBER, visitor_turn: true })), /can't be made/);
    assert.deepEqual(change.execute({ a: 1 }, turn({ user_id: MEMBER })), { ran: "meta_ads_update_entity", input: { a: 1 } });
    dropMetaAdsConnection(slug);
  });

  it("reuses a listing for five minutes, then asks again", async () => {
    const slug = "listing-b";
    const meta = fakeMeta(() => ({ tools: TOOLS }));
    const env = { [metaAdsSecretName(slug)]: TOKEN };
    let now = 0;
    const deps: MetaAdsDeps = { env, connect: meta.connect, now: () => now };

    await listMetaAdsTools(slug, {}, deps);
    now = 4 * 60 * 1000;
    await listMetaAdsTools(slug, {}, deps);
    assert.equal(meta.log.connects, 1);

    now = 6 * 60 * 1000;
    await listMetaAdsTools(slug, {}, deps);
    assert.equal(meta.log.connects, 2);
    assert.equal(meta.log.closes, 1, "the connection it replaced is closed");

    await listMetaAdsTools(slug, { fresh: true }, deps);
    assert.equal(meta.log.connects, 3, "the connection tool always asks Meta");
    dropMetaAdsConnection(slug);
  });

  it("sees a replaced token on the next turn", async () => {
    const slug = "listing-c";
    const meta = fakeMeta(() => ({ tools: TOOLS }));
    const env: Record<string, string> = { [metaAdsSecretName(slug)]: TOKEN };
    const deps: MetaAdsDeps = { env, connect: meta.connect, now: () => 0 };

    await listMetaAdsTools(slug, {}, deps);
    const next = `EAA${"c".repeat(60)}`;
    env[metaAdsSecretName(slug)] = next;
    await listMetaAdsTools(slug, {}, deps);
    assert.deepEqual(meta.log.tokens, [TOKEN, next]);

    delete env[metaAdsSecretName(slug)];
    assert.deepEqual(await listMetaAdsTools(slug, {}, deps), { status: "needs_auth" });
    assert.equal(meta.log.closes, 2, "removing the token closes what was open");
  });

  it("says refused when Meta answers 401, and doesn't ask again for a minute", async () => {
    const slug = "listing-d";
    const meta = fakeMeta((seen) => {
      seen.refused = 401;
      seen.detail = "invalid_token";
      return { tools: {}, errors: { meta: "HTTP 401" } };
    });
    const env = { [metaAdsSecretName(slug)]: TOKEN };
    let now = 0;
    const deps: MetaAdsDeps = { env, connect: meta.connect, now: () => now };

    assert.deepEqual(await listMetaAdsTools(slug, {}, deps), { status: "refused", detail: "invalid_token" });
    assert.equal(meta.log.closes, 1, "a connection that gave nothing is closed");
    now = 30 * 1000;
    await listMetaAdsTools(slug, {}, deps);
    assert.equal(meta.log.connects, 1);
    now = 61 * 1000;
    await listMetaAdsTools(slug, {}, deps);
    assert.equal(meta.log.connects, 2);
    assert.deepEqual(await resolveMetaAdsTools(slug, deps), {}, "a turn starts with no Meta tools, not an error");
    dropMetaAdsConnection(slug);
  });

  it("tells a refusal from an outage", async () => {
    const env = { [metaAdsSecretName("listing-e")]: TOKEN, [metaAdsSecretName("listing-f")]: TOKEN, [metaAdsSecretName("listing-g")]: TOKEN };

    const down = fakeMeta(() => ({ tools: {}, errors: { meta: "fetch failed" } }));
    assert.deepEqual(await listMetaAdsTools("listing-e", {}, { env, connect: down.connect }), {
      status: "error",
      detail: "fetch failed",
    });

    const thrown = fakeMeta(() => {
      throw new Error("socket hang up");
    });
    assert.deepEqual(await listMetaAdsTools("listing-f", {}, { env, connect: thrown.connect }), {
      status: "error",
      detail: "socket hang up",
    });

    const empty = fakeMeta(() => ({ tools: {} }));
    const listing = await listMetaAdsTools("listing-g", {}, { env, connect: empty.connect });
    assert.equal(listing.status, "refused", "signed in with nothing offered = the token lacks a permission");
    for (const slug of ["listing-e", "listing-f", "listing-g"]) dropMetaAdsConnection(slug);
  });
});

describe("what meta_ads_connection reports", () => {
  it("counts the tools and says where changes run", () => {
    const report = metaAdsConnectionReport({
      status: "connected",
      tools: {},
      readTools: ["meta_ads_get_ad_accounts", "meta_ads_insights_get"],
      changeTools: ["meta_ads_update_entity"],
    });
    assert.deepEqual([report.status, report.tool_count, report.change_tool_count], ["connected", 3, 1]);
    assert.match(report.message, /only in a chat a member started/);
  });

  it("says a read-only token only reads", () => {
    const report = metaAdsConnectionReport({ status: "connected", tools: {}, readTools: ["meta_ads_get_ad_accounts"], changeTools: [] });
    assert.equal(report.change_tool_count, 0);
    assert.match(report.message, /only reads/);
  });

  it("points at the setup skill and the card, never at a token in chat", () => {
    const missing = metaAdsConnectionReport({ status: "needs_auth" });
    assert.equal(missing.message, META_ADS_NOT_CONNECTED);
    assert.match(missing.message, /meta-ads-setup/);
    assert.match(missing.message, /request_connection/);
    assert.match(missing.message, /Never ask for a token in a chat message/);

    const refused = metaAdsConnectionReport({ status: "refused", detail: "invalid_token" });
    assert.equal(refused.status, "refused");
    assert.match(refused.message, /Employee role/);
    assert.match(refused.message, /request_connection/);

    const down = metaAdsConnectionReport({ status: "error", detail: "fetch failed" });
    assert.equal(down.status, "error");
    assert.match(down.message, /before asking anyone to reconnect/);
  });
});
