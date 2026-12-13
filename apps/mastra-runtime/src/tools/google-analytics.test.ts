import assert from "node:assert/strict";
import { HOSTING_NAMES } from "../hosting-names.js";
import { afterEach, describe, it } from "node:test";

import { TOOL_BUNDLES } from "../bundles.js";
import { LANE_LABELS, LANE_TOKEN_PATHS, TOOL_AUTH_REQUIREMENTS } from "./auth-requirements.js";
import {
  buildRealtimeBody,
  buildRunReportBody,
  buildSearchAnalyticsBody,
  describeGoogleError,
  googleAnalyticsNeedsAuthMessage,
  normalizePropertyId,
  pacificIsoDay,
  propertyIdProblem,
  searchAnalyticsUrl,
  searchFields,
  shapeReport,
  shapeSearchRows,
  siteUrlProblem,
  sitemapsUrl,
} from "./google-analytics-api.js";
import {
  GOOGLE_ANALYTICS_SYSTEM_PROMPT,
  GOOGLE_ANALYTICS_TOOL_IDS,
  googleAnalyticsAgentSlug,
  googleAnalyticsPropertiesTool,
  googleAnalyticsPropertyTool,
  googleAnalyticsReportTool,
  readTokenAnswer,
  searchConsoleInspectUrlTool,
  searchConsolePerformanceTool,
  searchConsoleSitesTool,
  setGoogleAnalyticsTestHooks,
  type AuthOutcome,
  type FetchLike,
  type GoogleAnalyticsAuth,
} from "./google-analytics.js";
import { REQUEST_CONNECTION_SYSTEM_PROMPT } from "./request-connection.js";

const SLUG = "web-analytics-wren";
const context = { requestContext: { get: (key: string) => (key === "agent_slug" ? SLUG : undefined) } };

const AUTH: GoogleAnalyticsAuth = {
  accessToken: "ya29.analytics",
  email: "wren@example.com",
  analytics: true,
  searchConsole: true,
};

type Call = { url: string; method: string; headers: Record<string, string>; body: unknown };

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** A scripted Google: each route matches a call and answers it. */
function fakeGoogle(routes: Array<{ match: (call: Call) => boolean; respond: (call: Call) => Response }>) {
  const calls: Call[] = [];
  const fetchImpl: FetchLike = async (url, init) => {
    const headers: Record<string, string> = {};
    for (const [key, value] of Object.entries((init.headers ?? {}) as Record<string, string>)) headers[key.toLowerCase()] = value;
    const body = typeof init.body === "string" ? (JSON.parse(init.body) as unknown) : undefined;
    const call: Call = { url, method: init.method ?? "GET", headers, body };
    calls.push(call);
    const route = routes.find((candidate) => candidate.match(call));
    return route ? route.respond(call) : json({ error: { message: `unexpected ${call.method} ${url}` } }, 599);
  };
  return { fetch: fetchImpl, calls };
}

function hooks(options: { auth?: AuthOutcome; routes?: Parameters<typeof fakeGoogle>[0]; now?: Date }) {
  const google = fakeGoogle(options.routes ?? []);
  const slugs: string[] = [];
  setGoogleAnalyticsTestHooks({
    tokenFetch: async (slug) => {
      slugs.push(slug);
      return options.auth ?? { ok: true, auth: AUTH };
    },
    fetch: google.fetch,
    ...(options.now ? { now: () => options.now! } : {}),
  });
  return { calls: google.calls, slugs };
}

type ToolLike = { execute?: (input: never, context: never) => Promise<unknown> };
const run = async (tool: ToolLike, input: unknown, ctx: unknown = context) =>
  (await tool.execute!(input as never, ctx as never)) as Record<string, unknown>;

afterEach(() => setGoogleAnalyticsTestHooks(null));

describe("google analytics: the token answer", () => {
  it("reads the token and the two permissions", () => {
    const outcome = readTokenAnswer(200, {
      accessToken: "ya29.x",
      expiresAt: "2026-12-04T10:00:00Z",
      email: "a@example.com",
      analytics: true,
      searchConsole: false,
    });
    assert.deepEqual(outcome, {
      ok: true,
      auth: { accessToken: "ya29.x", email: "a@example.com", analytics: true, searchConsole: false },
    });
  });

  it("treats a missing permission flag as granted", () => {
    const outcome = readTokenAnswer(200, { accessToken: "ya29.x" });
    assert.ok(outcome.ok);
    assert.equal(outcome.auth.analytics, true);
    assert.equal(outcome.auth.searchConsole, true);
    assert.equal(outcome.auth.email, null);
  });

  it("with no Google app, points at the google-app-setup walkthrough", () => {
    for (const status of [404, 409]) {
      const outcome = readTokenAnswer(status, { error: "not connected", googleApp: "missing" });
      assert.ok(!outcome.ok);
      assert.equal(outcome.status, "needs_auth");
      assert.match(outcome.message, /`google-app-setup`/);
      assert.match(outcome.message, /lane 'google-analytics'/);
    }
  });

  it("with the app saved, it is one sign-in and no walkthrough", () => {
    const outcome = readTokenAnswer(409, { error: "reconnect", googleApp: "saved" });
    assert.ok(!outcome.ok);
    assert.equal(outcome.status, "needs_auth");
    assert.match(outcome.message, /reconnected/);
    assert.match(outcome.message, /one Google sign-in/);
    assert.doesNotMatch(outcome.message, /google-app-setup/);
  });

  // The saved app is often one made for another Google agent, whose project
  // never turned the three APIs on, and Google says so only after the sign-in
  // (2026-12-04: the first real try went straight to the sign-in).
  it("with the app saved, the link that turns the three APIs on comes with the card", () => {
    const url =
      "https://console.cloud.google.com/flows/enableapi?apiid=analyticsadmin.googleapis.com,analyticsdata.googleapis.com,searchconsole.googleapis.com&project=251058045443";
    const outcome = readTokenAnswer(404, { error: "not connected", googleApp: "saved", enableApisUrl: url });
    assert.ok(!outcome.ok);
    assert.ok(outcome.message.includes(url));
    assert.match(outcome.message, /Google Analytics Admin API/);
    assert.match(outcome.message, /Google Search Console API/);
    assert.match(outcome.message, /request_connection/);
    const plain = googleAnalyticsNeedsAuthMessage("not_connected", { googleApp: "saved" });
    assert.ok(plain.includes("apiid=analyticsadmin.googleapis.com,analyticsdata.googleapis.com,searchconsole.googleapis.com "));
  });

  it("says neither when the control plane doesn't say", () => {
    const message = googleAnalyticsNeedsAuthMessage("not_connected", { error: "no connection" });
    assert.doesNotMatch(message, /google-app-setup|one Google sign-in/);
    assert.match(message, /request_connection/);
  });

  it("a 401 or 502 from the control plane is an error, not needs_auth", () => {
    for (const status of [401, 502]) {
      const outcome = readTokenAnswer(status, { error: "boom" });
      assert.ok(!outcome.ok);
      assert.equal(outcome.status, "error");
      assert.match(outcome.message, /boom/);
    }
  });
});

describe("google analytics: which agent's connection", () => {
  it("the slug bound at resolve time wins over the running agent", () => {
    const ctx = { agent: { agentId: "caller" }, requestContext: { get: (k: string) => (k === "agent_slug" ? "owner" : undefined) } };
    assert.equal(googleAnalyticsAgentSlug(ctx), "owner");
    assert.equal(googleAnalyticsAgentSlug({ agent: { agentId: "caller" } }), "caller");
    assert.equal(googleAnalyticsAgentSlug(undefined), null);
  });

  it("asks the control plane for the bound agent's token", async () => {
    const { slugs } = hooks({ routes: [{ match: () => true, respond: () => json({ siteEntry: [] }) }] });
    await run(searchConsoleSitesTool, {});
    assert.deepEqual(slugs, [SLUG]);
  });

  it("refuses when no agent can be told", async () => {
    const { calls } = hooks({});
    const result = await run(searchConsoleSitesTool, {}, {});
    assert.equal(result.status, "error");
    assert.equal(calls.length, 0);
  });
});

describe("google analytics: an unticked permission", () => {
  it("stops a Google Analytics tool before calling Google", async () => {
    const { calls } = hooks({ auth: { ok: true, auth: { ...AUTH, analytics: false } } });
    const result = await run(googleAnalyticsReportTool, { property: "123", metrics: ["sessions"] });
    assert.equal(result.status, "needs_auth");
    assert.match(String(result.message), /Google Analytics permission was left unticked/);
    assert.match(String(result.message), /both boxes ticked/);
    assert.equal(calls.length, 0);
  });

  it("stops a Search Console tool, and leaves the other half working", async () => {
    const auth: AuthOutcome = { ok: true, auth: { ...AUTH, searchConsole: false } };
    const { calls } = hooks({
      auth,
      routes: [{ match: (c) => c.url.includes("accountSummaries"), respond: () => json({ accountSummaries: [] }) }],
    });
    const sc = await run(searchConsoleSitesTool, {});
    assert.equal(sc.status, "needs_auth");
    assert.match(String(sc.message), /Search Console permission/);
    assert.equal(calls.length, 0);
    const ga = await run(googleAnalyticsPropertiesTool, {});
    assert.equal(ga.status, "ok");
    assert.equal(calls.length, 1);
  });

  it("passes a needs_auth from the token mint straight through", async () => {
    const { calls } = hooks({ auth: readTokenAnswer(404, { googleApp: "missing" }) });
    const result = await run(googleAnalyticsPropertiesTool, {});
    assert.equal(result.status, "needs_auth");
    assert.match(String(result.message), /google-app-setup/);
    assert.equal(calls.length, 0);
  });
});

describe("google analytics: Google's errors in the agent's words", () => {
  it("an API turned off names it and gives Google's own link", () => {
    const body = {
      error: {
        code: 403,
        status: "PERMISSION_DENIED",
        message: "Google Analytics Data API has not been used in project 555 before or it is disabled.",
        details: [
          {
            "@type": "type.googleapis.com/google.rpc.ErrorInfo",
            reason: "SERVICE_DISABLED",
            metadata: {
              service: "analyticsdata.googleapis.com",
              consumer: "projects/555",
              activationUrl: "https://console.developers.google.com/apis/api/analyticsdata.googleapis.com/overview?project=555",
            },
          },
        ],
      },
    };
    const failure = describeGoogleError(403, body, "analytics", "analyticsdata.googleapis.com");
    assert.equal(failure.status, "error");
    assert.match(failure.message, /Google Analytics Data API is turned off/);
    assert.match(failure.message, /apis\/api\/analyticsdata\.googleapis\.com\/overview\?project=555/);
  });

  it("an API turned off with no link builds one for the project", () => {
    const body = {
      error: {
        status: "PERMISSION_DENIED",
        message: "it is disabled",
        details: [{ reason: "SERVICE_DISABLED", metadata: { consumer: "projects/777" } }],
      },
    };
    const failure = describeGoogleError(403, body, "searchConsole", "searchconsole.googleapis.com");
    assert.match(failure.message, /Google Search Console API is turned off/);
    assert.match(failure.message, /flows\/enableapi\?apiid=searchconsole\.googleapis\.com&project=777/);
  });

  it("a refused sign-in asks for a reconnect", () => {
    const failure = describeGoogleError(401, { error: { status: "UNAUTHENTICATED", message: "Invalid Credentials" } }, "analytics", "x");
    assert.equal(failure.status, "needs_auth");
    assert.match(failure.message, /lane 'google-analytics'/);
  });

  it("a scope Google says is missing is the unticked box", () => {
    const body = {
      error: {
        status: "PERMISSION_DENIED",
        message: "Request had insufficient authentication scopes.",
        details: [{ reason: "ACCESS_TOKEN_SCOPE_INSUFFICIENT" }],
      },
    };
    const failure = describeGoogleError(403, body, "searchConsole", "searchconsole.googleapis.com");
    assert.equal(failure.status, "needs_auth");
    assert.match(failure.message, /Search Console permission was left unticked/);
  });

  it("no access to a property or site says who grants it", () => {
    const denied = { error: { status: "PERMISSION_DENIED", message: "User does not have sufficient permissions for this property." } };
    assert.match(describeGoogleError(403, denied, "analytics", "x").message, /Property access management/);
    assert.match(describeGoogleError(403, denied, "searchConsole", "x").message, /Users and permissions/);
  });

  it("quota, bad requests and Google's own trouble", () => {
    assert.match(describeGoogleError(429, { error: { status: "RESOURCE_EXHAUSTED", message: "Exhausted" } }, "analytics", "x").message, /quota/);
    assert.match(describeGoogleError(429, {}, "searchConsole", "x").message, /15 minutes/);
    assert.match(
      describeGoogleError(400, { error: { status: "INVALID_ARGUMENT", message: "Field conversions is not a valid metric." } }, "analytics", "x").message,
      /google_analytics_fields/,
    );
    assert.match(describeGoogleError(503, "upstream", "analytics", "x").message, /Try once more/);
  });
});

describe("google analytics: report bodies", () => {
  it("defaults to the 28 days ending yesterday, 100 rows, totals and quota", () => {
    const built = buildRunReportBody({ metrics: ["sessions", " sessions ", "activeUsers"] });
    assert.ok(built.ok);
    assert.deepEqual(built.body, {
      dateRanges: [{ startDate: "28daysAgo", endDate: "yesterday" }],
      metrics: [{ name: "sessions" }, { name: "activeUsers" }],
      limit: 100,
      metricAggregations: ["TOTAL"],
      returnPropertyQuota: true,
    });
  });

  it("builds filters, order and paging the way Google takes them", () => {
    const built = buildRunReportBody({
      metrics: ["sessions"],
      dimensions: ["sessionDefaultChannelGroup", "landingPage"],
      date_ranges: [
        { start_date: "2026-11-01", end_date: "2026-11-30", name: "november" },
        { start_date: "2026-10-01", end_date: "2026-10-31", name: "october" },
      ],
      dimension_filter: [
        { field: "sessionDefaultChannelGroup", value: "Organic Search" },
        { field: "landingPage", match: "begins_with", value: "/blog", not: true },
      ],
      metric_filter: [{ field: "sessions", op: "greater_than", value: 10 }],
      order_by: [{ field: "sessions", desc: true }],
      limit: 50_000,
      offset: 1000,
    });
    assert.ok(built.ok);
    const body = built.body;
    assert.equal(body.limit, 1000);
    assert.equal(body.offset, 1000);
    assert.deepEqual(body.dateRanges, [
      { startDate: "2026-11-01", endDate: "2026-11-30", name: "november" },
      { startDate: "2026-10-01", endDate: "2026-10-31", name: "october" },
    ]);
    assert.deepEqual(body.dimensionFilter, {
      andGroup: {
        expressions: [
          { filter: { fieldName: "sessionDefaultChannelGroup", stringFilter: { matchType: "EXACT", value: "Organic Search", caseSensitive: false } } },
          {
            notExpression: {
              filter: { fieldName: "landingPage", stringFilter: { matchType: "BEGINS_WITH", value: "/blog", caseSensitive: false } },
            },
          },
        ],
      },
    });
    assert.deepEqual(body.metricFilter, {
      filter: { fieldName: "sessions", numericFilter: { operation: "GREATER_THAN", value: { doubleValue: 10 } } },
    });
    assert.deepEqual(body.orderBys, [{ metric: { metricName: "sessions" }, desc: true }]);
  });

  it("takes in_list filters", () => {
    const built = buildRunReportBody({ metrics: ["sessions"], dimension_filter: [{ field: "country", match: "in_list", values: ["Japan", "Taiwan"] }] });
    assert.ok(built.ok);
    assert.deepEqual(built.body.dimensionFilter, {
      filter: { fieldName: "country", inListFilter: { values: ["Japan", "Taiwan"], caseSensitive: false } },
    });
  });

  it("refuses what Google would refuse, in words", () => {
    const cases: Array<[Parameters<typeof buildRunReportBody>[0], RegExp]> = [
      [{ metrics: [] }, /at least one metric/],
      [{ metrics: ["sessions"], date_ranges: [{ start_date: "last month", end_date: "today" }] }, /YYYY-MM-DD/],
      [{ metrics: ["sessions"], date_ranges: [{ start_date: "2026-12-01", end_date: "2026-11-01" }] }, /starts after it ends/],
      [{ metrics: ["sessions"], order_by: [{ field: "country" }] }, /order_by `country`/],
      [{ metrics: ["sessions"], dimension_filter: [{ field: "country", match: "contains" }] }, /needs a `value`/],
    ];
    for (const [input, pattern] of cases) {
      const built = buildRunReportBody(input);
      assert.ok(!built.ok);
      assert.match(built.message, pattern);
    }
  });

  it("realtime defaults to active users over Google's window", () => {
    const built = buildRealtimeBody({ dimensions: ["country"] });
    assert.ok(built.ok);
    assert.deepEqual(built.body, {
      dimensions: [{ name: "country" }],
      metrics: [{ name: "activeUsers" }],
      limit: 50,
      metricAggregations: ["TOTAL"],
      returnPropertyQuota: true,
    });
  });
});

describe("google analytics: report rows", () => {
  const response = {
    dimensionHeaders: [{ name: "sessionDefaultChannelGroup" }],
    metricHeaders: [
      { name: "sessions", type: "TYPE_INTEGER" },
      { name: "engagementRate", type: "TYPE_FLOAT" },
    ],
    rows: [
      { dimensionValues: [{ value: "Organic Search" }], metricValues: [{ value: "1200" }, { value: "0.61" }] },
      { dimensionValues: [{ value: "Direct" }], metricValues: [{ value: "800" }, { value: "0.48" }] },
    ],
    totals: [{ dimensionValues: [{ value: "RESERVED_TOTAL" }], metricValues: [{ value: "2500" }, { value: "0.55" }] }],
    rowCount: 5,
    metadata: { currencyCode: "JPY", timeZone: "Asia/Tokyo", subjectToThresholding: true },
    propertyQuota: { tokensPerDay: { consumed: 10, remaining: 199_990 }, tokensPerHour: { consumed: 10, remaining: 39_990 } },
  };

  it("keys rows by field, numbers as numbers, totals without the reserved dimension", () => {
    const shaped = shapeReport(response, 0);
    assert.deepEqual(shaped.rows, [
      { sessionDefaultChannelGroup: "Organic Search", sessions: 1200, engagementRate: 0.61 },
      { sessionDefaultChannelGroup: "Direct", sessions: 800, engagementRate: 0.48 },
    ]);
    assert.deepEqual(shaped.totals, [{ sessions: 2500, engagementRate: 0.55 }]);
    assert.equal(shaped.rowCount, 5);
    assert.equal(shaped.truncated, true);
    assert.equal(shaped.metadata.timeZone, "Asia/Tokyo");
    assert.equal(shaped.metadata.subjectToThresholding, true);
    assert.deepEqual(shaped.quota, { tokensPerDay: 199_990, tokensPerHour: 39_990 });
  });

  it("the last page is not truncated", () => {
    assert.equal(shapeReport(response, 3).truncated, false);
  });

  it("the report tool posts to runReport with the agent's token and says what's left", async () => {
    const { calls } = hooks({ routes: [{ match: (c) => c.url.endsWith(":runReport"), respond: () => json(response) }] });
    const result = await run(googleAnalyticsReportTool, {
      property: "properties/123456",
      metrics: ["sessions", "engagementRate"],
      dimensions: ["sessionDefaultChannelGroup"],
      limit: 2,
    });
    assert.equal(result.status, "ok");
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.url, "https://analyticsdata.googleapis.com/v1beta/properties/123456:runReport");
    assert.equal(calls[0]?.method, "POST");
    assert.equal(calls[0]?.headers.authorization, `Bearer ${AUTH.accessToken}`);
    assert.equal((calls[0]?.body as { limit: number }).limit, 2);
    assert.equal(result.truncated, true);
    assert.match(String(result.message), /2 rows of 5/);
    assert.match(String(result.message), /offset 2/);
    assert.match(String(result.message), /Asia\/Tokyo/);
    assert.match(String(result.message), /thresholding/);
  });

  it("refuses a measurement id before asking for a token", async () => {
    const { calls, slugs } = hooks({});
    const result = await run(googleAnalyticsReportTool, { property: "G-ABC123", metrics: ["sessions"] });
    assert.equal(result.status, "error");
    assert.match(String(result.message), /measurement id/);
    assert.equal(calls.length + slugs.length, 0);
  });

  it("finds fields by every word", () => {
    const metadata = {
      dimensions: [
        { apiName: "sessionDefaultChannelGroup", uiName: "Session default channel group", category: "Traffic source" },
        { apiName: "landingPage", uiName: "Landing page", category: "Page / screen" },
        { apiName: "customEvent:plan", uiName: "Plan", customDefinition: true },
      ],
      metrics: [{ apiName: "keyEvents", uiName: "Key events", type: "TYPE_FLOAT", description: "The count of key events." }],
    };
    const found = searchFields(metadata, "channel group", "both", 10);
    assert.deepEqual(found.dimensions.map((d) => d.api_name), ["sessionDefaultChannelGroup"]);
    assert.equal(found.metrics.length, 0);
    const custom = searchFields(metadata, "plan", "dimensions", 10);
    assert.equal(custom.dimensions[0]?.custom, true);
    const key = searchFields(metadata, "key events", "metrics", 10);
    assert.equal(key.metrics[0]?.type, "TYPE_FLOAT");
  });
});

describe("google analytics: properties and their details", () => {
  it("pages through account summaries", async () => {
    const { calls } = hooks({
      routes: [
        {
          match: (c) => c.url.includes("accountSummaries") && !c.url.includes("pageToken"),
          respond: () =>
            json({
              accountSummaries: [
                {
                  account: "accounts/1",
                  displayName: "Shop",
                  propertySummaries: [{ property: "properties/111", displayName: "shop.example", propertyType: "PROPERTY_TYPE_ORDINARY" }],
                },
              ],
              nextPageToken: "next",
            }),
        },
        {
          match: (c) => c.url.includes("pageToken=next"),
          respond: () => json({ accountSummaries: [{ account: "accounts/2", displayName: "Blog", propertySummaries: [] }] }),
        },
      ],
    });
    const result = await run(googleAnalyticsPropertiesTool, {});
    assert.equal(result.status, "ok");
    assert.equal(calls.length, 2);
    assert.equal(result.property_count, 1);
    assert.deepEqual(result.accounts, [
      { account_id: "1", account_name: "Shop", properties: [{ property_id: "111", name: "shop.example", type: "standard" }] },
      { account_id: "2", account_name: "Blog", properties: [] },
    ]);
  });

  it("a part Google refuses becomes a warning, not a failure", async () => {
    const base = "https://analyticsadmin.googleapis.com/v1beta/properties/111";
    hooks({
      routes: [
        {
          match: (c) => c.url === base,
          respond: () => json({ displayName: "shop.example", timeZone: "Asia/Tokyo", currencyCode: "JPY", serviceLevel: "GOOGLE_ANALYTICS_STANDARD" }),
        },
        {
          match: (c) => c.url.startsWith(`${base}/dataStreams`),
          respond: () =>
            json({
              dataStreams: [
                { type: "WEB_DATA_STREAM", displayName: "Web", webStreamData: { defaultUri: "https://shop.example", measurementId: "G-XYZ" } },
              ],
            }),
        },
        { match: (c) => c.url.startsWith(`${base}/keyEvents`), respond: () => json({ keyEvents: [{ eventName: "purchase", custom: false }] }) },
        {
          match: (c) => c.url.startsWith(`${base}/customDimensions`),
          respond: () => json({ customDimensions: [{ displayName: "Plan", parameterName: "plan", scope: "USER" }] }),
        },
        {
          match: (c) => c.url.startsWith(`${base}/customMetrics`),
          respond: () => json({ error: { status: "PERMISSION_DENIED", message: "nope" } }, 403),
        },
      ],
    });
    const result = await run(googleAnalyticsPropertyTool, { property: "111" });
    assert.equal(result.status, "ok");
    assert.equal((result.property as { service_level: string }).service_level, "standard");
    assert.deepEqual(result.streams, [{ name: "Web", type: "web", website: "https://shop.example", measurement_id: "G-XYZ", app: null }]);
    assert.deepEqual(result.custom_dimensions, [{ display_name: "Plan", parameter: "plan", scope: "user", report_name: "customUser:plan" }]);
    assert.deepEqual(result.custom_metrics, []);
    assert.equal((result.warnings as string[]).length, 1);
    assert.match(String((result.warnings as string[])[0]), /^custom metrics:/);
  });
});

describe("google analytics: Search Console", () => {
  it("defaults to the 28 days ending 3 days ago, in Pacific time", () => {
    // 2026-12-04 05:00 UTC is still 2026-12-03 in California.
    const now = new Date("2026-12-04T05:00:00Z");
    assert.equal(pacificIsoDay(0, now), "2026-12-03");
    const built = buildSearchAnalyticsBody({ dimensions: ["query", "query", "page"], row_limit: 99_999 }, now);
    assert.ok(built.ok);
    assert.equal(built.endDate, "2026-11-30");
    assert.equal(built.startDate, "2026-11-03");
    assert.deepEqual(built.body, {
      startDate: "2026-11-03",
      endDate: "2026-11-30",
      dimensions: ["query", "page"],
      type: "web",
      rowLimit: 1000,
    });
  });

  it("groups filters and refuses dates in the wrong order", () => {
    const built = buildSearchAnalyticsBody({
      start_date: "2026-11-01",
      end_date: "2026-11-27",
      filters: [{ dimension: "query", operator: "notContains", expression: "brand" }, { dimension: "country", expression: "jpn" }],
      start_row: 1000,
    });
    assert.ok(built.ok);
    assert.deepEqual(built.body.dimensionFilterGroups, [
      {
        groupType: "and",
        filters: [
          { dimension: "query", operator: "notContains", expression: "brand" },
          { dimension: "country", operator: "equals", expression: "jpn" },
        ],
      },
    ]);
    assert.equal(built.body.startRow, 1000);
    const backwards = buildSearchAnalyticsBody({ start_date: "2026-11-27", end_date: "2026-11-01" });
    assert.ok(!backwards.ok);
  });

  it("encodes the whole site in the path", () => {
    assert.equal(
      searchAnalyticsUrl("sc-domain:example.com"),
      "https://searchconsole.googleapis.com/webmasters/v3/sites/sc-domain%3Aexample.com/searchAnalytics/query",
    );
    assert.equal(
      sitemapsUrl("https://www.example.com/"),
      "https://searchconsole.googleapis.com/webmasters/v3/sites/https%3A%2F%2Fwww.example.com%2F/sitemaps",
    );
  });

  it("CTR as a percentage, position to one place", () => {
    const rows = shapeSearchRows({ rows: [{ keys: ["shoes", "https://x.example/"], clicks: 12, impressions: 345, ctr: 0.034782, position: 4.2857 }] }, [
      "query",
      "page",
    ]);
    assert.deepEqual(rows, [{ query: "shoes", page: "https://x.example/", clicks: 12, impressions: 345, ctr_percent: 3.48, position: 4.3 }]);
  });

  it("the performance tool says when more rows may wait", async () => {
    const { calls } = hooks({
      now: new Date("2026-12-04T05:00:00Z"),
      routes: [
        {
          match: (c) => c.url.endsWith("/searchAnalytics/query"),
          respond: () => json({ rows: [{ keys: ["a"], clicks: 1, impressions: 2, ctr: 0.5, position: 1 }], responseAggregationType: "byProperty" }),
        },
      ],
    });
    const result = await run(searchConsolePerformanceTool, { site_url: "sc-domain:example.com", dimensions: ["query"], row_limit: 1 });
    assert.equal(result.status, "ok");
    assert.equal((calls[0]?.body as { endDate: string }).endDate, "2026-11-30");
    assert.equal(result.more_rows_possible, true);
    assert.equal(result.aggregation, "byProperty");
    assert.match(String(result.message), /start_row 1/);
  });

  it("lists sites, and says an unverified one has no data", async () => {
    hooks({
      routes: [
        {
          match: (c) => c.url.endsWith("/webmasters/v3/sites"),
          respond: () =>
            json({
              siteEntry: [
                { siteUrl: "sc-domain:example.com", permissionLevel: "siteOwner" },
                { siteUrl: "https://old.example.com/", permissionLevel: "siteUnverifiedUser" },
              ],
            }),
        },
      ],
    });
    const result = await run(searchConsoleSitesTool, {});
    assert.deepEqual(result.sites, [
      { site_url: "sc-domain:example.com", permission: "owner", has_data: true },
      { site_url: "https://old.example.com/", permission: "unverified (no data)", has_data: false },
    ]);
    assert.equal(result.connected_as, AUTH.email);
  });

  it("inspects one URL and never offers to index it", async () => {
    const { calls } = hooks({
      routes: [
        {
          match: (c) => c.url.endsWith("/v1/urlInspection/index:inspect"),
          respond: () =>
            json({
              inspectionResult: {
                inspectionResultLink: "https://search.google.com/search-console/inspect?resource_id=x",
                indexStatusResult: {
                  verdict: "NEUTRAL",
                  coverageState: "Crawled - currently not indexed",
                  googleCanonical: "https://www.example.com/a",
                  sitemap: ["https://www.example.com/sitemap.xml"],
                },
              },
            }),
        },
      ],
    });
    const result = await run(searchConsoleInspectUrlTool, { url: "https://www.example.com/a", site_url: "sc-domain:example.com" });
    assert.equal(result.status, "ok");
    assert.deepEqual(calls[0]?.body, { inspectionUrl: "https://www.example.com/a", siteUrl: "sc-domain:example.com", languageCode: "en-US" });
    assert.equal(result.coverage, "Crawled - currently not indexed");
    assert.deepEqual(result.sitemaps, ["https://www.example.com/sitemap.xml"]);
    assert.match(String(result.message), /person's own press/);
  });
});

describe("google analytics: ids and sites", () => {
  it("normalises property ids and names the usual mix-ups", () => {
    assert.equal(normalizePropertyId("properties/123"), "123");
    assert.equal(normalizePropertyId(" 456 "), "456");
    assert.equal(normalizePropertyId("G-ABC"), null);
    assert.match(propertyIdProblem("G-ABC123"), /measurement id/);
    assert.match(propertyIdProblem("UA-1234-1"), /Universal Analytics/);
    assert.match(propertyIdProblem("shop"), /isn't a GA4 property id/);
  });

  it("takes both kinds of Search Console site", () => {
    assert.equal(siteUrlProblem("sc-domain:example.com"), null);
    assert.equal(siteUrlProblem("https://www.example.com/"), null);
    assert.match(String(siteUrlProblem("example.com")), /sc-domain:example\.com/);
  });
});

describe("google analytics: wiring", () => {
  it("every tool needs the agent's google-analytics connection", () => {
    assert.equal(GOOGLE_ANALYTICS_TOOL_IDS.length, 9);
    for (const id of GOOGLE_ANALYTICS_TOOL_IDS) {
      const req = TOOL_AUTH_REQUIREMENTS[id];
      assert.ok(req, id);
      assert.equal(req.kind, "connection", id);
      assert.equal(req.lane, "google-analytics", id);
      assert.match(req.note, /google-app-setup/, id);
    }
    assert.equal(LANE_LABELS["google-analytics"], "Google Analytics & Search Console");
    assert.equal(LANE_TOKEN_PATHS["google-analytics"], "/api/runtime/google-analytics/token");
  });

  it("travels as one bundle that brings the setup walkthrough", () => {
    const bundle = TOOL_BUNDLES.find((b) => b.id === "google-analytics");
    assert.ok(bundle);
    assert.deepEqual([...bundle.tools].sort(), [...GOOGLE_ANALYTICS_TOOL_IDS].sort());
    assert.deepEqual(bundle.skills, ["google-analytics"]);
    assert.deepEqual(bundle.with?.bundles, ["google-app-setup"]);
    const setup = TOOL_BUNDLES.find((b) => b.id === "google-app-setup");
    assert.deepEqual(setup?.skills, ["google-app-setup"]);
    assert.deepEqual(setup?.tools, []);
    // Google Ads keeps its own walkthrough.
    assert.ok(TOOL_BUNDLES.find((b) => b.id === "google-ads")?.skills.includes("google-ads-setup"));
  });

  it("the prompts point at the walkthrough and the lane", () => {
    assert.match(GOOGLE_ANALYTICS_SYSTEM_PROMPT, /`google-app-setup`/);
    assert.match(GOOGLE_ANALYTICS_SYSTEM_PROMPT, /lane 'google-analytics'/);
    assert.match(REQUEST_CONNECTION_SYSTEM_PROMPT, /'google-analytics'/);
    assert.match(REQUEST_CONNECTION_SYSTEM_PROMPT, /`google-app-setup`/);
    for (const banned of ["Mastra", ...HOSTING_NAMES, "Funfo"]) {
      assert.doesNotMatch(GOOGLE_ANALYTICS_SYSTEM_PROMPT, new RegExp(banned, "i"));
    }
  });
});
