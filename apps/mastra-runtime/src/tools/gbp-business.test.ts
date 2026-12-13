import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";

import { TOOL_BUNDLES } from "../bundles.js";
import { VOICE_BLOCKED_TOOL_IDS } from "../voice/tool-policy.js";
import { TOOL_AUTH_REQUIREMENTS } from "./auth-requirements.js";
import {
  accountLocation,
  bareLocation,
  buildListingPatch,
  buildLocalPost,
  DAILY_METRICS,
  deleteTarget,
  GBP_ADD_PHOTO_TOOL_ID,
  GBP_DELETE_TOOL_ID,
  GBP_LISTING_TOOL_ID,
  GBP_PERFORMANCE_TOOL_ID,
  GBP_PHOTOS_TOOL_ID,
  GBP_POST_TOOL_ID,
  GBP_POSTS_TOOL_ID,
  GBP_UPDATE_LISTING_TOOL_ID,
  normalizeListing,
  normalizePhoto,
  normalizePost,
  parseTime,
  performanceUrl,
  searchTerms,
  searchTermsUrl,
  summarizePerformance,
  gbpAddPhotoTool,
  gbpDeleteTool,
  gbpPostTool,
  gbpUpdateListingTool,
} from "./gbp-business.js";
import { apiErrorMessage, gbpPublishRefusal, gbpReplyReviewTool } from "./gbp.js";

const LOCATION = "accounts/111/locations/222";
const NEW_TOOLS = [
  GBP_PERFORMANCE_TOOL_ID,
  GBP_POSTS_TOOL_ID,
  GBP_POST_TOOL_ID,
  GBP_LISTING_TOOL_ID,
  GBP_UPDATE_LISTING_TOOL_ID,
  GBP_PHOTOS_TOOL_ID,
  GBP_ADD_PHOTO_TOOL_ID,
  GBP_DELETE_TOOL_ID,
];
const WRITES = [GBP_POST_TOOL_ID, GBP_UPDATE_LISTING_TOOL_ID, GBP_ADD_PHOTO_TOOL_ID, GBP_DELETE_TOOL_ID];

describe("Business Profile tools: wiring", () => {
  it("every new tool needs the agent's Business Profile connection", () => {
    for (const id of NEW_TOOLS) {
      const requirement = TOOL_AUTH_REQUIREMENTS[id];
      assert.equal(requirement?.kind, "connection", id);
      assert.equal(requirement && "lane" in requirement ? requirement.lane : null, "gbp", id);
    }
  });

  it("they travel in the Business Profile bundle", () => {
    const bundle = TOOL_BUNDLES.find((b) => b.id === "google-business-profile");
    for (const id of NEW_TOOLS) assert.ok(bundle?.tools.includes(id), id);
  });

  it("a phone call can't publish, edit or delete", () => {
    for (const id of WRITES) assert.ok(VOICE_BLOCKED_TOOL_IDS.has(id), id);
  });
});

describe("Business Profile tools: who may publish", () => {
  const turn = (entries: Record<string, unknown>) => ({ requestContext: { get: (key: string) => entries[key] } });
  const member = turn({ agent_slug: "reviews", user_id: "u1" });
  // Slack, Lark, Teams: the team's own chat, though nobody there is linked to a member.
  const teamChat = turn({ agent_slug: "reviews", channel: { platform: "slack" } });
  const visitor = turn({ agent_slug: "reviews", visitor_turn: "1" });
  const clientApp = turn({ agent_slug: "reviews", trigger_kind: "client_conversation", client_conversation_id: "c1" });

  it("a member, a task and the team's chat may; a visitor and another product's user may not", () => {
    assert.equal(gbpPublishRefusal(member), null);
    assert.equal(gbpPublishRefusal(teamChat), null);
    assert.equal(gbpPublishRefusal(turn({ agent_slug: "reviews", trigger_kind: "task_ticket" })), null);
    assert.equal(gbpPublishRefusal(undefined), null);
    assert.match(gbpPublishRefusal(visitor) ?? "", /isn't a member of this agent computer/);
    assert.match(gbpPublishRefusal(clientApp) ?? "", /isn't a member of this agent computer/);
  });

  it("every publishing tool refuses them before it asks for a token or calls Google", async (t) => {
    const calls: string[] = [];
    t.mock.method(globalThis, "fetch", async (input: unknown) => {
      calls.push(String(input));
      return new Response("{}", { status: 500 });
    });
    const run = (tool: { execute?: unknown }, input: unknown, context: unknown) =>
      (tool.execute as (i: unknown, c: unknown) => Promise<{ status: string; message: string }>)(input, context);
    for (const context of [visitor, clientApp]) {
      const results = [
        await run(gbpReplyReviewTool, { name: `${LOCATION}/reviews/r1`, comment: "Thank you!" }, context),
        await run(gbpPostTool, { location: LOCATION, summary: "Closed on December 31." }, context),
        await run(gbpUpdateListingTool, { location: LOCATION, website: "https://example.com", preview: false }, context),
        await run(gbpAddPhotoTool, { location: LOCATION, url: "https://example.com/a.jpg" }, context),
        await run(gbpDeleteTool, { name: `${LOCATION}/localPosts/p1` }, context),
      ];
      for (const result of results) {
        assert.equal(result.status, "error");
        assert.match(result.message, /isn't a member of this agent computer/);
      }
    }
    assert.deepEqual(calls, []);
  });

  it("a listing preview saves nothing, so it isn't refused", async (t) => {
    process.env.TENANT_ID = "test-tenant";
    process.env.FUNFO_GATEWAY_SECRET = "test-gateway-secret";
    process.env.MASTRA_ROOT = mkdtempSync(join(tmpdir(), "gbp-business-"));
    process.env.APP_URL = "https://agent-os.test";
    // The token call answers 404: the preview got as far as asking for one.
    t.mock.method(globalThis, "fetch", async () => new Response("{}", { status: 404 }));
    const result = await (
      gbpUpdateListingTool.execute as unknown as (i: unknown, c: unknown) => Promise<{ status: string; message: string }>
    )({ location: LOCATION, website: "https://example.com" }, visitor);
    assert.equal(result.status, "needs_auth");
    assert.match(result.message, /request_connection/);
  });
});

describe("Business Profile tools: what Google refused", () => {
  // Both bodies are Google's own, from validateOnly edits on a real profile.
  it("names the reason and the field, not just \"invalid argument\"", () => {
    const invalidUrl = {
      error: {
        code: 400,
        message: "Request contains an invalid argument.",
        status: "INVALID_ARGUMENT",
        details: [
          {
            "@type": "type.googleapis.com/google.rpc.ErrorInfo",
            reason: "INVALID_URL",
            domain: "mybusinessbusinessinformation.googleapis.com",
            metadata: { field_mask: "website_uri" },
          },
        ],
      },
    };
    assert.equal(apiErrorMessage(400, invalidUrl), "Request contains an invalid argument. (INVALID_URL in website_uri)");
    const badMask = {
      error: {
        code: 400,
        message: "Request contains an invalid argument.",
        details: [
          {
            "@type": "type.googleapis.com/google.rpc.BadRequest",
            fieldViolations: [
              { field: "update_mask", description: "primary or additional phone numbers cannot be updated independently." },
            ],
          },
        ],
      },
    };
    assert.match(apiErrorMessage(400, badMask), /update_mask: primary or additional phone numbers cannot be updated independently/);
  });

  it("keeps a plain message plain, and explains a 429", () => {
    assert.equal(apiErrorMessage(403, { error: { message: "The caller does not have permission" } }), "The caller does not have permission");
    assert.equal(apiErrorMessage(500, null), "HTTP 500");
    assert.match(apiErrorMessage(429, { error: { message: "Quota exceeded" } }), /Wait a minute and try again/);
  });
});

describe("Business Profile tools: names", () => {
  it("strips or requires the account as each API wants", () => {
    assert.equal(bareLocation(LOCATION), "locations/222");
    assert.equal(bareLocation("locations/222"), "locations/222");
    assert.equal(accountLocation(` ${LOCATION} `), LOCATION);
    assert.throws(() => accountLocation("locations/222"), /needs its account/);
    assert.throws(() => bareLocation("222"), /isn't a location name/);
  });

  it("deletes a review's reply, a post or a photo by its name", () => {
    assert.deepEqual(deleteTarget(`${LOCATION}/reviews/r1`), {
      kind: "reply",
      url: `https://mybusiness.googleapis.com/v4/${LOCATION}/reviews/r1/reply`,
    });
    assert.equal(deleteTarget(`${LOCATION}/reviews/r1/reply`).kind, "reply");
    assert.deepEqual(deleteTarget(`${LOCATION}/localPosts/p1`), {
      kind: "post",
      url: `https://mybusiness.googleapis.com/v4/${LOCATION}/localPosts/p1`,
    });
    assert.equal(deleteTarget(`${LOCATION}/media/m1`).kind, "photo");
    assert.throws(() => deleteTarget(LOCATION), /isn't a review, post or photo/);
  });
});

describe("Business Profile tools: performance", () => {
  it("asks for every metric and the date range", () => {
    const url = new URL(
      performanceUrl(LOCATION, DAILY_METRICS, { year: 2026, month: 10, day: 1 }, { year: 2026, month: 10, day: 28 }),
    );
    assert.equal(
      url.origin + url.pathname,
      "https://businessprofileperformance.googleapis.com/v1/locations/222:fetchMultiDailyMetricsTimeSeries",
    );
    assert.deepEqual(url.searchParams.getAll("dailyMetrics"), [...DAILY_METRICS]);
    assert.equal(url.searchParams.get("dailyRange.start_date.month"), "10");
    assert.equal(url.searchParams.get("dailyRange.end_date.day"), "28");
  });

  it("totals string values and fills days per metric (a zero day is missing)", () => {
    const json = {
      multiDailyMetricTimeSeries: [
        {
          dailyMetricTimeSeries: [
            {
              dailyMetric: "CALL_CLICKS",
              timeSeries: {
                datedValues: [
                  { date: { year: 2026, month: 10, day: 1 }, value: "2" },
                  { date: { year: 2026, month: 10, day: 2 } },
                  { date: { year: 2026, month: 10, day: 3 }, value: "5" },
                ],
              },
            },
            { dailyMetric: "WEBSITE_CLICKS", timeSeries: { datedValues: [] } },
          ],
        },
      ],
    };
    const summary = summarizePerformance(json);
    assert.deepEqual(summary.totals, { CALL_CLICKS: 7, WEBSITE_CLICKS: 0 });
    assert.deepEqual(summary.daily[0], { date: "2026-10-01", CALL_CLICKS: 2 });
    assert.deepEqual(summary.daily[2], { date: "2026-10-03", CALL_CLICKS: 5 });
  });

  it("reads search terms with a count or only a ceiling", () => {
    const url = new URL(searchTermsUrl(LOCATION, { year: 2026, month: 9, day: 1 }, { year: 2026, month: 10, day: 28 }));
    assert.equal(url.pathname, "/v1/locations/222/searchkeywords/impressions/monthly");
    assert.equal(url.searchParams.get("monthlyRange.start_month.month"), "9");
    assert.deepEqual(
      searchTerms({
        searchKeywordsCounts: [
          { searchKeyword: "ramen kyoto", insightsValue: { value: "120" } },
          { searchKeyword: "late lunch", insightsValue: { threshold: "15" } },
        ],
      }),
      [
        { term: "ramen kyoto", people: 120, under: null },
        { term: "late lunch", people: null, under: 15 },
      ],
    );
  });
});

describe("Business Profile tools: posts", () => {
  it("builds an update with a button and a photo", () => {
    assert.deepEqual(
      buildLocalPost({
        location: LOCATION,
        summary: "  New menu from Monday  ",
        button: { type: "LEARN_MORE", url: "https://example.com/menu" },
        photo_url: "https://example.com/menu.jpg",
      }),
      {
        topicType: "STANDARD",
        summary: "New menu from Monday",
        callToAction: { actionType: "LEARN_MORE", url: "https://example.com/menu" },
        media: [{ mediaFormat: "PHOTO", sourceUrl: "https://example.com/menu.jpg" }],
      },
    );
  });

  it("builds an offer with its dates and coupon", () => {
    const post = buildLocalPost({
      location: LOCATION,
      topic_type: "OFFER",
      summary: "10% off",
      event: { title: "Winter sale", start_date: "2026-12-01", end_date: "2026-12-24", start_time: "10:00" },
      offer: { coupon_code: "WINTER10", terms: "One per table" },
    });
    assert.deepEqual(post.event, {
      title: "Winter sale",
      schedule: {
        startDate: { year: 2026, month: 12, day: 1 },
        endDate: { year: 2026, month: 12, day: 24 },
        startTime: { hours: 10 },
      },
    });
    assert.deepEqual(post.offer, { couponCode: "WINTER10", termsConditions: "One per table" });
  });

  it("refuses what Google would refuse", () => {
    assert.throws(() => buildLocalPost({ location: LOCATION, topic_type: "EVENT", summary: "x" }), /needs `event`/);
    assert.throws(
      () => buildLocalPost({ location: LOCATION, summary: "x", button: { type: "CALL", url: "https://a.b" } }),
      /takes no url/,
    );
    assert.throws(() => buildLocalPost({ location: LOCATION, summary: "x", button: { type: "BOOK" } }), /needs a url/);
    assert.throws(() => buildLocalPost({ location: LOCATION, summary: "x", photo_url: "http://a.b/c.jpg" }), /https/);
    assert.throws(() => buildLocalPost({ location: LOCATION, summary: "x".repeat(1501) }), /up to 1500/);
    assert.throws(
      () =>
        buildLocalPost({
          location: LOCATION,
          topic_type: "EVENT",
          summary: "x",
          event: { title: "t", start_date: "2026-12-02", end_date: "2026-12-01" },
        }),
      /ends before it starts/,
    );
  });

  it("reads a post back", () => {
    assert.deepEqual(
      normalizePost({
        name: `${LOCATION}/localPosts/p1`,
        topicType: "EVENT",
        summary: "Live music",
        state: "LIVE",
        event: { title: "Jazz night", schedule: { startDate: { year: 2026, month: 12, day: 5 }, endDate: { year: 2026, month: 12, day: 5 } } },
        callToAction: { actionType: "BOOK", url: "https://example.com/book" },
        media: [{ googleUrl: "https://lh3.example/p.jpg" }],
        searchUrl: "https://local.google.com/place?id=1",
        createTime: "2026-11-27T01:00:00Z",
      }),
      {
        name: `${LOCATION}/localPosts/p1`,
        topic_type: "EVENT",
        summary: "Live music",
        state: "LIVE",
        event_title: "Jazz night",
        starts: "2026-12-05",
        ends: "2026-12-05",
        button: "BOOK https://example.com/book",
        photo_url: "https://lh3.example/p.jpg",
        url: "https://local.google.com/place?id=1",
        create_time: "2026-11-27T01:00:00Z",
      },
    );
  });
});

describe("Business Profile tools: the listing", () => {
  it("sends only the fields given, with the matching update mask", () => {
    const { body, mask } = buildListingPatch({
      location: LOCATION,
      description: " Kyoto ramen since 1998 ",
      website: "https://example.com",
    });
    assert.deepEqual(mask, ["profile.description", "websiteUri"]);
    assert.deepEqual(body, { profile: { description: "Kyoto ramen since 1998" }, websiteUri: "https://example.com/" });
  });

  it("changes the main phone with the whole phone field, keeping the other numbers", () => {
    // Google refuses the mask `phoneNumbers.primaryPhone`: "primary or
    // additional phone numbers cannot be updated independently" (checked
    // against a real profile with validateOnly, 2026-11-27).
    const alone = buildListingPatch({ location: LOCATION, primary_phone: " 03-6812-3456 " });
    assert.deepEqual(alone.mask, ["phoneNumbers"]);
    assert.deepEqual(alone.body, { phoneNumbers: { primaryPhone: "03-6812-3456" } });
    const withOthers = buildListingPatch({ location: LOCATION, primary_phone: "03-6812-3456" }, ["0120-000-000"]);
    assert.deepEqual(withOthers.body, {
      phoneNumbers: { primaryPhone: "03-6812-3456", additionalPhones: ["0120-000-000"] },
    });
  });

  it("turns hours into Google's periods, past midnight onto the next day", () => {
    const { body } = buildListingPatch({
      location: LOCATION,
      regular_hours: [
        { day: "MONDAY", open: "11:00", close: "15:00" },
        { day: "SATURDAY", open: "18:00", close: "02:00" },
        { day: "SUNDAY", open: "00:00", close: "24:00" },
      ],
      special_hours: [{ date: "2026-12-31", closed: true }, { date: "2027-01-02", open: "12:00", close: "17:30" }],
    });
    assert.deepEqual(body.regularHours, {
      periods: [
        { openDay: "MONDAY", openTime: { hours: 11 }, closeDay: "MONDAY", closeTime: { hours: 15 } },
        { openDay: "SATURDAY", openTime: { hours: 18 }, closeDay: "SUNDAY", closeTime: { hours: 2 } },
        { openDay: "SUNDAY", openTime: {}, closeDay: "SUNDAY", closeTime: { hours: 24 } },
      ],
    });
    assert.deepEqual(body.specialHours, {
      specialHourPeriods: [
        { startDate: { year: 2026, month: 12, day: 31 }, closed: true },
        {
          startDate: { year: 2027, month: 1, day: 2 },
          openTime: { hours: 12 },
          endDate: { year: 2027, month: 1, day: 2 },
          closeTime: { hours: 17, minutes: 30 },
          closed: false,
        },
      ],
    });
  });

  it("refuses an empty or impossible edit", () => {
    assert.throws(() => buildListingPatch({ location: LOCATION }), /Nothing to change/);
    assert.throws(() => buildListingPatch({ location: LOCATION, description: "x".repeat(751) }), /up to 750/);
    assert.throws(
      () => buildListingPatch({ location: LOCATION, special_hours: [{ date: "2026-02-30", closed: true }] }),
      /isn't a real date/,
    );
    assert.throws(() => buildListingPatch({ location: LOCATION, special_hours: [{ date: "2026-12-30" }] }), /open and close/);
    assert.throws(() => parseTime("25:00"), /between 00:00 and 24:00/);
  });

  it("reads Google's location back in the same shape", () => {
    const listing = normalizeListing({
      title: "Ramen Ray",
      phoneNumbers: { primaryPhone: "+81 75 123 4567" },
      websiteUri: "https://example.com",
      profile: { description: "Kyoto ramen" },
      regularHours: { periods: [{ openDay: "SATURDAY", openTime: { hours: 18 }, closeDay: "SUNDAY", closeTime: { hours: 2 } }] },
      specialHours: { specialHourPeriods: [{ startDate: { year: 2026, month: 12, day: 31 }, closed: true }] },
      openInfo: { status: "OPEN" },
      metadata: { hasPendingEdits: true, mapsUri: "https://maps.google.com/?cid=1", canOperateLocalPost: true },
    });
    assert.equal(listing.primary_phone, "+81 75 123 4567");
    assert.deepEqual(listing.regular_hours, [{ day: "SATURDAY", open: "18:00", close: "02:00", close_day: "SUNDAY" }]);
    assert.deepEqual(listing.special_hours, [{ date: "2026-12-31", closed: true }]);
    assert.equal(listing.has_pending_edits, true);
    assert.equal(listing.can_post, true);
  });
});

describe("Business Profile tools: photos", () => {
  it("reads a photo back", () => {
    assert.deepEqual(
      normalizePhoto({
        name: `${LOCATION}/media/m1`,
        locationAssociation: { category: "FOOD_AND_DRINK" },
        googleUrl: "https://lh3.example/m1",
        thumbnailUrl: "https://lh3.example/m1=s100",
        createTime: "2026-11-27T01:00:00Z",
      }),
      {
        name: `${LOCATION}/media/m1`,
        category: "FOOD_AND_DRINK",
        url: "https://lh3.example/m1",
        thumbnail_url: "https://lh3.example/m1=s100",
        description: null,
        create_time: "2026-11-27T01:00:00Z",
      },
    );
  });
});
