import assert from "node:assert/strict";
import { test } from "node:test";

import {
  MAX_CHANGES_PER_SET,
  PREVIEW_TTL_MS,
  checkPreview,
  mutateOperations,
  parseGoogleAdsChanges,
  parseResourceName,
  readStateRows,
  recommendationChanges,
  reviewChanges,
  signPreview,
  stateQueries,
  type GoogleAdsChange,
  type ResourceState,
} from "@/lib/google-ads/changes";

// The changes Google Ads Max may make and the limits on them
// (docs/integrations/google-ads.md, "Changes"). A wrong answer here either
// spends an advertiser's money or lets a stale preview through, so each rule
// is pinned.

const CID = "1234567890";
const c = (path: string) => `customers/${CID}/${path}`;

function parsed(raw: unknown): GoogleAdsChange[] {
  const result = parseGoogleAdsChanges(CID, raw);
  assert.ok(result.ok, result.ok ? "" : result.error);
  return result.changes;
}

function state(name: string, fields: Partial<ResourceState>): ResourceState {
  const kind = fields.kind ?? "campaign";
  return {
    kind,
    name,
    label: name,
    status: "ENABLED",
    amountMicros: null,
    shared: false,
    cpcBidMicros: null,
    inheritedBidMicros: null,
    biddingStrategy: "MANUAL_CPC",
    negative: false,
    dismissed: false,
    ...fields,
  };
}

test("a resource name must be in this account, and the id part is safe to quote into GAQL", () => {
  assert.deepEqual(parseResourceName(CID, c("campaigns/111")), { kind: "campaign", name: c("campaigns/111") });
  assert.deepEqual(parseResourceName(CID, "customers/123-456-7890/adGroupCriteria/222~444"), {
    kind: "ad_group_criterion",
    name: c("adGroupCriteria/222~444"),
  });
  assert.equal(parseResourceName(CID, "customers/9999999999/campaigns/111"), null);
  assert.equal(parseResourceName(CID, c("campaigns/1' OR '1'='1")), null);
  assert.equal(parseResourceName(CID, c("billingSetups/1")), null);
  assert.equal(parseResourceName(CID, 42), null);
});

test("parsing accepts the runtime's snake_case and each action's fields", () => {
  const changes = parsed([
    { action: "pause", resource: c("campaigns/1") },
    { action: "set_budget", resource: c("campaignBudgets/2"), amount_micros: 24_000_000 },
    { action: "set_bid", resource: c("adGroupCriteria/3~4"), cpc_bid_micros: "1500000" },
    { action: "add_keyword", ad_group: c("adGroups/3"), text: "  red   shoes ", match_type: "phrase" },
    { action: "add_negative_keyword", campaign: c("campaigns/1"), text: "free", match_type: "BROAD" },
    { action: "apply_recommendation", resource: c("recommendations/abc~1") },
  ]);
  assert.deepEqual(changes, [
    { action: "pause", resource: c("campaigns/1") },
    { action: "set_budget", resource: c("campaignBudgets/2"), amountMicros: 24_000_000 },
    { action: "set_bid", resource: c("adGroupCriteria/3~4"), cpcBidMicros: 1_500_000 },
    { action: "add_keyword", adGroup: c("adGroups/3"), text: "red shoes", matchType: "PHRASE" },
    { action: "add_negative_keyword", campaign: c("campaigns/1"), text: "free", matchType: "BROAD" },
    { action: "apply_recommendation", resource: c("recommendations/abc~1") },
  ]);
});

test("parsing refuses what the list does not allow", () => {
  const refuse = (raw: unknown, pattern: RegExp) => {
    const result = parseGoogleAdsChanges(CID, raw);
    assert.equal(result.ok, false);
    if (!result.ok) assert.match(result.error, pattern);
  };
  refuse([], /non-empty/);
  refuse([{ action: "remove", resource: c("campaigns/1") }], /action must be one of/);
  refuse([{ action: "set_budget", resource: c("campaigns/1"), amount_micros: 5 }], /can't target a campaign/);
  refuse([{ action: "pause", resource: "customers/9999999999/campaigns/1" }], /in account 1234567890/);
  refuse([{ action: "set_budget", resource: c("campaignBudgets/2"), amount_micros: -1 }], /positive whole number/);
  refuse([{ action: "set_bid", resource: c("adGroups/2"), cpc_bid_micros: 1.5 }], /positive whole number/);
  refuse(
    [
      { action: "pause", resource: c("campaigns/1") },
      { action: "enable", resource: c("campaigns/1") },
    ],
    /appears twice/,
  );
  refuse([{ action: "add_keyword", ad_group: c("adGroups/3"), text: "x".repeat(81), match_type: "EXACT" }], /1–80/);
  refuse([{ action: "add_keyword", ad_group: c("adGroups/3"), text: "shoes", match_type: "FUZZY" }], /match_type/);
  refuse(
    [{ action: "add_negative_keyword", ad_group: c("adGroups/3"), campaign: c("campaigns/1"), text: "x", match_type: "EXACT" }],
    /either ad_group or campaign/,
  );
  refuse(
    Array.from({ length: MAX_CHANGES_PER_SET + 1 }, (_, i) => ({ action: "pause", resource: c(`campaigns/${i + 1}`) })),
    /at most 25 changes/,
  );
  refuse(
    Array.from({ length: 21 }, (_, i) => ({ action: "add_keyword", ad_group: c("adGroups/3"), text: `kw ${i}`, match_type: "EXACT" })),
    /at most 20 new keywords/,
  );
});

test("one state query per kind, reading the add's parent for an add", () => {
  const queries = stateQueries(
    parsed([
      { action: "pause", resource: c("campaigns/1") },
      { action: "enable", resource: c("campaigns/2") },
      { action: "add_keyword", ad_group: c("adGroups/3"), text: "shoes", match_type: "EXACT" },
      { action: "add_negative_keyword", ad_group: c("adGroups/3"), text: "free", match_type: "EXACT" },
    ]),
  );
  assert.equal(queries.length, 2);
  const campaign = queries.find((q) => q.kind === "campaign")!;
  assert.match(campaign.query, /FROM campaign WHERE campaign\.resource_name IN \('customers\/1234567890\/campaigns\/1', 'customers\/1234567890\/campaigns\/2'\) LIMIT 2$/);
  const adGroup = queries.find((q) => q.kind === "ad_group")!;
  assert.match(adGroup.query, /campaign\.bidding_strategy_type/);
  assert.match(adGroup.query, /IN \('customers\/1234567890\/adGroups\/3'\) LIMIT 1$/);
});

test("state rows are read from Google's camelCase JSON", () => {
  const rows = readStateRows("ad_group_criterion", [
    {
      adGroupCriterion: {
        resourceName: c("adGroupCriteria/3~4"),
        status: "ENABLED",
        cpcBidMicros: "0",
        negative: false,
        keyword: { text: "red shoes", matchType: "PHRASE" },
      },
      adGroup: { name: "Shoes", cpcBidMicros: "1000000" },
      campaign: { name: "Spring", biddingStrategyType: "MANUAL_CPC" },
    },
  ]);
  const s = rows.get(c("adGroupCriteria/3~4"))!;
  assert.equal(s.label, 'Campaign "Spring" › ad group "Shoes" › keyword "red shoes" (PHRASE)');
  assert.equal(s.cpcBidMicros, 0);
  assert.equal(s.inheritedBidMicros, 1_000_000);
  assert.equal(s.biddingStrategy, "MANUAL_CPC");

  const budget = readStateRows("campaign_budget", [
    { campaignBudget: { resourceName: c("campaignBudgets/2"), name: "Main", amountMicros: "18000000", explicitlyShared: true, status: "ENABLED" } },
  ]).get(c("campaignBudgets/2"))!;
  assert.equal(budget.amountMicros, 18_000_000);
  assert.equal(budget.shared, true);
});

test("a budget may rise at most 50% in one change, and fall without limit", () => {
  const budget = c("campaignBudgets/2");
  const states = new Map([[budget, state(budget, { kind: "campaign_budget", amountMicros: 18_000_000 })]]);
  const review = (amount: number) =>
    reviewChanges(parsed([{ action: "set_budget", resource: budget, amount_micros: amount }]), states)[0]!;
  const ok = review(27_000_000);
  assert.equal(ok.ok, true);
  assert.equal(ok.before, "18000000");
  assert.equal(ok.after, "27000000");
  const tooMuch = review(27_000_001);
  assert.equal(tooMuch.ok, false);
  assert.match(tooMuch.problem!, /more than 50%.*18\.00 → 27\.00.*at most 27\.00/);
  assert.equal(review(1_000_000).ok, true);
  assert.match(review(18_000_000).problem!, /already that amount/);
});

test("shared budgets, removed things and unknown resources are refused", () => {
  const budget = c("campaignBudgets/2");
  const campaign = c("campaigns/1");
  const states = new Map([
    [budget, state(budget, { kind: "campaign_budget", amountMicros: 10_000_000, shared: true })],
    [campaign, state(campaign, { status: "REMOVED" })],
  ]);
  const [shared, removed, missing] = reviewChanges(
    parsed([
      { action: "set_budget", resource: budget, amount_micros: 11_000_000 },
      { action: "enable", resource: campaign },
      { action: "pause", resource: c("campaigns/9") },
    ]),
    states,
  );
  assert.match(shared!.problem!, /shared budget/);
  assert.match(removed!.problem!, /removed/);
  assert.match(missing!.problem!, /not found/);
});

test("pause and enable say before → after, and refuse a no-op", () => {
  const campaign = c("campaigns/1");
  const states = new Map([[campaign, state(campaign, { status: "ENABLED" })]]);
  const [pause] = reviewChanges(parsed([{ action: "pause", resource: campaign }]), states);
  assert.deepEqual([pause!.ok, pause!.before, pause!.after], [true, "ENABLED", "PAUSED"]);
  const [enable] = reviewChanges(parsed([{ action: "enable", resource: campaign }]), states);
  assert.match(enable!.problem!, /already enabled/);
});

test("bids change only under manual CPC, compared with the keyword's own or inherited bid", () => {
  const keyword = c("adGroupCriteria/3~4");
  const auto = new Map([[keyword, state(keyword, { kind: "ad_group_criterion", biddingStrategy: "TARGET_CPA", cpcBidMicros: 1_000_000 })]]);
  const [refused] = reviewChanges(parsed([{ action: "set_bid", resource: keyword, cpc_bid_micros: 1_100_000 }]), auto);
  assert.match(refused!.problem!, /TARGET_CPA bidding.*only manual CPC/);

  const inherited = new Map([
    [keyword, state(keyword, { kind: "ad_group_criterion", cpcBidMicros: 0, inheritedBidMicros: 2_000_000 })],
  ]);
  const [ok] = reviewChanges(parsed([{ action: "set_bid", resource: keyword, cpc_bid_micros: 3_000_000 }]), inherited);
  assert.deepEqual([ok!.ok, ok!.before], [true, "2000000"]);
  const [tooMuch] = reviewChanges(parsed([{ action: "set_bid", resource: keyword, cpc_bid_micros: 3_000_001 }]), inherited);
  assert.match(tooMuch!.problem!, /more than 50%/);
});

test("new keywords are created paused; a bid on one needs manual CPC", () => {
  const adGroup = c("adGroups/3");
  const states = new Map([[adGroup, state(adGroup, { kind: "ad_group", cpcBidMicros: 1_000_000, biddingStrategy: "MAXIMIZE_CONVERSIONS" })]]);
  const [plain, bid] = reviewChanges(
    parsed([
      { action: "add_keyword", ad_group: adGroup, text: "red shoes", match_type: "EXACT" },
      { action: "add_keyword", ad_group: adGroup, text: "blue shoes", match_type: "EXACT", cpc_bid_micros: 900_000 },
    ]),
    states,
  );
  assert.deepEqual([plain!.ok, plain!.before, plain!.after], [true, null, '"red shoes" (EXACT), created PAUSED']);
  assert.match(bid!.problem!, /manual CPC/);
});

test("a dismissed recommendation can't be applied or dismissed again", () => {
  const rec = c("recommendations/r1");
  const states = new Map([[rec, state(rec, { kind: "recommendation", status: null, dismissed: true })]]);
  const [apply] = reviewChanges(parsed([{ action: "apply_recommendation", resource: rec }]), states);
  assert.match(apply!.problem!, /already been dismissed/);
});

test("Google is sent one mutate operation per change, recommendations apart", () => {
  const changes = parsed([
    { action: "pause", resource: c("adGroupAds/3~5") },
    { action: "apply_recommendation", resource: c("recommendations/r1") },
    { action: "set_budget", resource: c("campaignBudgets/2"), amount_micros: 24_000_000 },
    { action: "set_bid", resource: c("adGroups/3"), cpc_bid_micros: 1_200_000 },
    { action: "add_keyword", ad_group: c("adGroups/3"), text: "red shoes", match_type: "EXACT", cpc_bid_micros: 900_000 },
    { action: "add_negative_keyword", campaign: c("campaigns/1"), text: "free", match_type: "BROAD" },
    { action: "dismiss_recommendation", resource: c("recommendations/r2") },
  ]);
  assert.deepEqual(mutateOperations(changes), [
    { number: 1, operation: { adGroupAdOperation: { update: { resourceName: c("adGroupAds/3~5"), status: "PAUSED" }, updateMask: "status" } } },
    {
      number: 3,
      operation: { campaignBudgetOperation: { update: { resourceName: c("campaignBudgets/2"), amountMicros: "24000000" }, updateMask: "amountMicros" } },
    },
    { number: 4, operation: { adGroupOperation: { update: { resourceName: c("adGroups/3"), cpcBidMicros: "1200000" }, updateMask: "cpcBidMicros" } } },
    {
      number: 5,
      operation: {
        adGroupCriterionOperation: {
          create: { adGroup: c("adGroups/3"), status: "PAUSED", keyword: { text: "red shoes", matchType: "EXACT" }, cpcBidMicros: "900000" },
        },
      },
    },
    {
      number: 6,
      operation: { campaignCriterionOperation: { create: { campaign: c("campaigns/1"), negative: true, keyword: { text: "free", matchType: "BROAD" } } } },
    },
  ]);
  assert.deepEqual(recommendationChanges(changes), {
    apply: [{ number: 2, resource: c("recommendations/r1") }],
    dismiss: [{ number: 7, resource: c("recommendations/r2") }],
  });
});

test("a preview token holds for the same set against the same state, within the hour", () => {
  const secret = "test-secret";
  const budget = c("campaignBudgets/2");
  const changes = parsed([{ action: "set_budget", resource: budget, amount_micros: 20_000_000 }]);
  const reviewedAt = (amount: number) =>
    reviewChanges(changes, new Map([[budget, state(budget, { kind: "campaign_budget", amountMicros: amount })]]));
  const binding = { tenantId: "t1", agentId: "a1", customerId: CID, changes, reviewed: reviewedAt(18_000_000) };
  const now = 1_800_000_000_000;
  const token = signPreview(secret, binding, now);

  assert.deepEqual(checkPreview(secret, token, binding, now + 1000), { ok: true });
  // Someone moved the budget in Google Ads after the preview.
  assert.deepEqual(checkPreview(secret, token, { ...binding, reviewed: reviewedAt(19_000_000) }, now + 1000), {
    ok: false,
    reason: "mismatch",
  });
  // The agent edited the set after showing it.
  const edited = parsed([{ action: "set_budget", resource: budget, amount_micros: 21_000_000 }]);
  assert.equal(checkPreview(secret, token, { ...binding, changes: edited }, now + 1000).ok, false);
  // Another agent, or another agent computer.
  assert.equal(checkPreview(secret, token, { ...binding, agentId: "a2" }, now + 1000).ok, false);
  assert.equal(checkPreview(secret, token, { ...binding, tenantId: "t2" }, now + 1000).ok, false);
  assert.deepEqual(checkPreview(secret, token, binding, now + PREVIEW_TTL_MS + 1), { ok: false, reason: "expired" });
  assert.deepEqual(checkPreview(secret, "nonsense", binding, now), { ok: false, reason: "malformed" });
  assert.deepEqual(checkPreview(secret, undefined, binding, now), { ok: false, reason: "malformed" });
  assert.equal(checkPreview("other-secret", token, binding, now + 1000).ok, false);
});
