import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import { loadEnv } from "../config.js";
import { callAgentOsApi } from "../tool-http.js";
import { isRecord, truncate } from "./common.js";
import {
  GA_ADMIN_BASE,
  GA_DATA_BASE,
  MAX_ROWS_PER_CALL,
  SEARCH_CONSOLE_BASE,
  buildRealtimeBody,
  buildRunReportBody,
  buildSearchAnalyticsBody,
  describeGoogleError,
  googleAnalyticsNeedsAuthMessage,
  normalizePropertyId,
  propertyIdProblem,
  scopeUntickedMessage,
  searchAnalyticsUrl,
  searchFields,
  shapeReport,
  shapeSearchRows,
  siteUrlProblem,
  sitemapsUrl,
  type GoogleApiKind,
  type GoogleFailure,
} from "./google-analytics-api.js";

/**
 * Google Analytics (GA4) and Search Console, read-only, as the Google account
 * connected to THIS agent (the `google-analytics` lane;
 * docs/integrations/google-analytics.md).
 *
 * The connection signs in through the agent computer's own Google Cloud
 * project (its OAuth client, under Google Cloud projects in Settings → Keychain),
 * so the quota these calls spend is that project's, counted per GA4 property
 * and per Search Console site: nothing is shared with other agent computers,
 * and unlike Google Ads there is no proxy. Each call asks the control plane
 * for the agent's short-lived access token (`/api/runtime/google-analytics/
 * token`), calls Google directly with it, and keeps nothing.
 *
 * One sign-in carries two consents, `analytics.readonly` and
 * `webmasters.readonly`. Google lets a person untick either on its consent
 * screen, so the token says which were granted and a tool whose half is
 * missing says so before calling Google.
 *
 * The reads mirror Google's own Analytics MCP server (account summaries,
 * property details, custom definitions, run report, realtime report) plus
 * Search Console's sites, search analytics, URL inspection and sitemaps.
 */

export const GOOGLE_ANALYTICS_PROPERTIES_TOOL_ID = "google_analytics_properties";
export const GOOGLE_ANALYTICS_PROPERTY_TOOL_ID = "google_analytics_property";
export const GOOGLE_ANALYTICS_FIELDS_TOOL_ID = "google_analytics_fields";
export const GOOGLE_ANALYTICS_REPORT_TOOL_ID = "google_analytics_report";
export const GOOGLE_ANALYTICS_REALTIME_TOOL_ID = "google_analytics_realtime";
export const SEARCH_CONSOLE_SITES_TOOL_ID = "search_console_sites";
export const SEARCH_CONSOLE_PERFORMANCE_TOOL_ID = "search_console_performance";
export const SEARCH_CONSOLE_INSPECT_URL_TOOL_ID = "search_console_inspect_url";
export const SEARCH_CONSOLE_SITEMAPS_TOOL_ID = "search_console_sitemaps";

/** Every tool of the `google-analytics` lane, in the order the catalog lists them. */
export const GOOGLE_ANALYTICS_TOOL_IDS = [
  GOOGLE_ANALYTICS_PROPERTIES_TOOL_ID,
  GOOGLE_ANALYTICS_PROPERTY_TOOL_ID,
  GOOGLE_ANALYTICS_FIELDS_TOOL_ID,
  GOOGLE_ANALYTICS_REPORT_TOOL_ID,
  GOOGLE_ANALYTICS_REALTIME_TOOL_ID,
  SEARCH_CONSOLE_SITES_TOOL_ID,
  SEARCH_CONSOLE_PERFORMANCE_TOOL_ID,
  SEARCH_CONSOLE_INSPECT_URL_TOOL_ID,
  SEARCH_CONSOLE_SITEMAPS_TOOL_ID,
] as const;

export const GOOGLE_ANALYTICS_SYSTEM_PROMPT = `GOOGLE ANALYTICS AND SEARCH CONSOLE: You read the team's website numbers — Google Analytics (GA4: visitors, sessions, sources, pages, key events, revenue) and Search Console (how people find the site on Google Search: queries, impressions, clicks, ranking position, indexing) — as the Google account connected to you. Read-only: you can't change a property, submit a sitemap or ask Google to index a page; say what to do by hand instead.

HOW YOU WORK:
- Start with \`google_analytics_properties\` and \`search_console_sites\` to see what the connected account can reach. If the user names a site or property, match it; if several match, ask which.
- Before a report, check field names you aren't sure of with \`google_analytics_fields\`: GA4 takes camelCase API names (\`sessionDefaultChannelGroup\`, \`landingPagePlusQueryString\`, \`keyEvents\` — \`conversions\` was renamed \`keyEvents\`), not the labels in Google's screens. Read the \`google-analytics\` skill before your first report.
- One wide report beats many narrow ones: each call spends the property's quota in the agent computer's own Google project. Use \`date_ranges\` to compare periods in one call.
- Always say which property or site, which date range and which time zone a number covers (GA uses the property's time zone; Search Console uses Pacific time). Search Console runs 2–3 days behind, and GA's last day may still be filling in.
- GA and Search Console count different things: GA counts sessions and users on the site (only where the tag fired and consent allowed it), Search Console counts Google Search impressions and clicks. A GA landing page is a path (\`landingPage\`, \`landingPagePlusQueryString\`); a Search Console \`page\` is the full URL. Join them by path and never expect clicks to equal sessions — say why when you compare.
- Use a table for comparisons. Name the metric you used (CTR = clicks ÷ impressions; engagement rate = engaged sessions ÷ sessions).

CONNECTING: The connection signs in through the agent computer's own Google Cloud project (its OAuth client, saved in Settings → Keychain). Call it the agent computer's Google Cloud project, the name the card and Settings → Keychain use, never a "Google app". When a tool returns \`status: "needs_auth"\`, its message says which case it is. If the agent computer has no Google Cloud project yet, or someone asks to connect Google Analytics or Search Console and hasn't set one up, use the \`google-app-setup\` skill: walk them through it one step per message, and show the connect card (\`request_connection\`, lane 'google-analytics') at the step the skill says, then END YOUR TURN. If the project is saved, connecting is one Google sign-in: show the card straight away, together with the link from the tool's message that turns the three APIs on in that project (a project set up for another Google agent often has them off), and END YOUR TURN — the user's next message confirms the connection. Both permissions on Google's consent screen must stay ticked. When a tool says an API is turned off in the Google Cloud project, give the person the link it names. Never ask for the Client secret, tokens or other credentials in chat.`;

// --- token ---------------------------------------------------------------------------

export type GoogleAnalyticsAuth = {
  accessToken: string;
  email: string | null;
  /** The person granted `analytics.readonly`. */
  analytics: boolean;
  /** The person granted `webmasters.readonly`. */
  searchConsole: boolean;
};

export type AuthOutcome = ({ ok: true; auth: GoogleAnalyticsAuth }) | ({ ok: false } & GoogleFailure);
export type TokenFetch = (agentSlug: string) => Promise<AuthOutcome>;
export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

/** Pull the agent's Google token from the control plane — per call, never stored. */
export const fetchGoogleAnalyticsAuth: TokenFetch = async (agentSlug) => {
  const env = loadEnv();
  if (!env.agentOsApiUrl) {
    return { ok: false, status: "error", message: "The control plane isn't configured on this agent computer." };
  }
  let res: Response;
  try {
    res = await callAgentOsApi(
      `${env.agentOsApiUrl}/api/runtime/google-analytics/token`,
      env.gatewaySecret,
      { tenantId: env.tenantId, agentSlug },
      { timeoutMs: 15_000 },
    );
  } catch (err) {
    return {
      ok: false,
      status: "error",
      message: `Couldn't reach Agent OS for the Google sign-in: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  const body = (await res.json().catch(() => null)) as unknown;
  return readTokenAnswer(res.status, body);
};

/** The control plane's token answer, as the tools read it. */
export function readTokenAnswer(httpStatus: number, body: unknown): AuthOutcome {
  if (httpStatus >= 200 && httpStatus < 300 && isRecord(body) && typeof body.accessToken === "string") {
    return {
      ok: true,
      auth: {
        accessToken: body.accessToken,
        email: typeof body.email === "string" ? body.email : null,
        // Absent ⇒ granted: only an explicit false means the box was unticked.
        analytics: body.analytics !== false,
        searchConsole: body.searchConsole !== false,
      },
    };
  }
  if (httpStatus === 404) return { ok: false, status: "needs_auth", message: googleAnalyticsNeedsAuthMessage("not_connected", body) };
  if (httpStatus === 409) return { ok: false, status: "needs_auth", message: googleAnalyticsNeedsAuthMessage("reconnect", body) };
  const reason = isRecord(body) && typeof body.error === "string" ? body.error : `HTTP ${httpStatus}`;
  return { ok: false, status: "error", message: `Couldn't get the Google sign-in: ${truncate(reason, 300)}` };
}

let tokenFetch: TokenFetch = fetchGoogleAnalyticsAuth;
let apiFetch: FetchLike = (url, init) => fetch(url, init);
let clock: () => Date = () => new Date();

/** Tests swap the control-plane mint, Google's HTTP and the clock for fakes. */
export function setGoogleAnalyticsTestHooks(
  hooks: { tokenFetch?: TokenFetch; fetch?: FetchLike; now?: () => Date } | null,
): void {
  tokenFetch = hooks?.tokenFetch ?? fetchGoogleAnalyticsAuth;
  apiFetch = hooks?.fetch ?? ((url, init) => fetch(url, init));
  clock = hooks?.now ?? (() => new Date());
}

type ToolContext =
  | {
      agent?: { agentId?: unknown };
      requestContext?: { get?: (key: string) => unknown };
    }
  | undefined;

/**
 * The agent whose connection to use. The slug bound at resolve time
 * (`bindToolToAgentSlug`; these tools are AGENT_SCOPED) wins, so a delegated
 * run reads with the connection of the agent that owns the tools, never its
 * caller's.
 */
export function googleAnalyticsAgentSlug(context: unknown): string | null {
  const ctx = context as ToolContext;
  const bound = ctx?.requestContext?.get?.("agent_slug");
  if (typeof bound === "string" && bound.trim()) return bound.trim();
  const slug = ctx?.agent?.agentId;
  return typeof slug === "string" && slug.trim() ? slug.trim() : null;
}

type Authorized = { ok: true; auth: GoogleAnalyticsAuth } | ({ ok: false } & GoogleFailure);

async function authFor(context: unknown, toolId: string, api: GoogleApiKind): Promise<Authorized> {
  const slug = googleAnalyticsAgentSlug(context);
  if (!slug) {
    return { ok: false, status: "error", message: `${toolId} could not tell which agent is calling, so it can't pick the Google connection.` };
  }
  const outcome = await tokenFetch(slug);
  if (!outcome.ok) return outcome;
  if (api === "analytics" && !outcome.auth.analytics) return { ok: false, status: "needs_auth", message: scopeUntickedMessage(api) };
  if (api === "searchConsole" && !outcome.auth.searchConsole) {
    return { ok: false, status: "needs_auth", message: scopeUntickedMessage(api) };
  }
  return outcome;
}

type Called = { ok: true; data: unknown } | ({ ok: false } & GoogleFailure);

/** One Google call with the agent's token. Errors come back in the agent's words. */
async function googleCall(
  auth: GoogleAnalyticsAuth,
  api: GoogleApiKind,
  service: string,
  request: { method: "GET" | "POST"; url: string; body?: unknown },
): Promise<Called> {
  let res: Response;
  try {
    res = await apiFetch(request.url, {
      method: request.method,
      headers: {
        authorization: `Bearer ${auth.accessToken}`,
        accept: "application/json",
        ...(request.body !== undefined ? { "content-type": "application/json" } : {}),
      },
      ...(request.body !== undefined ? { body: JSON.stringify(request.body) } : {}),
      signal: AbortSignal.timeout(45_000),
    });
  } catch (err) {
    const timedOut = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
    return {
      ok: false,
      status: "error",
      message: timedOut
        ? "Google took too long to answer. Try a smaller request (a shorter date range, fewer dimensions)."
        : `Couldn't reach Google: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = text;
  }
  if (!res.ok) return { ok: false, ...describeGoogleError(res.status, data, api, service) };
  return { ok: true, data };
}

const DATA = "analyticsdata.googleapis.com";
const ADMIN = "analyticsadmin.googleapis.com";
const CONSOLE = "searchconsole.googleapis.com";

const statusEnum = z.enum(["ok", "needs_auth", "error"]);
const failureShape = { status: statusEnum, message: z.string() };

function failed(failure: GoogleFailure) {
  return { status: failure.status, message: failure.message };
}

function str(value: unknown): string | null {
  return typeof value === "string" && value ? value : null;
}

/** `properties/123` / `accounts/45` → `123` / `45`. */
function tail(name: unknown): string | null {
  const value = str(name);
  return value ? (value.split("/").pop() ?? null) : null;
}

const PROPERTY_TYPES: Record<string, string> = {
  PROPERTY_TYPE_ORDINARY: "standard",
  PROPERTY_TYPE_SUBPROPERTY: "subproperty",
  PROPERTY_TYPE_ROLLUP: "roll-up",
};

// --- google_analytics_properties -----------------------------------------------------

/** Pages of account summaries read per call (200 accounts a page). */
const MAX_SUMMARY_PAGES = 5;

export const googleAnalyticsPropertiesTool = createTool({
  id: GOOGLE_ANALYTICS_PROPERTIES_TOOL_ID,
  description:
    "List every Google Analytics (GA4) account and property the Google account connected to this agent can open, with each property's numeric id — what the other google_analytics_* tools take. Call this first. Read-only. Returns status \"needs_auth\" when this agent isn't connected (its message says whether to walk the person through the `google-app-setup` skill or just show the card with request_connection, lane 'google-analytics').",
  inputSchema: z.object({}),
  outputSchema: z.object({
    ...failureShape,
    connected_as: z.string().nullable().optional(),
    accounts: z
      .array(
        z.object({
          account_id: z.string().nullable(),
          account_name: z.string().nullable(),
          properties: z.array(
            z.object({ property_id: z.string().nullable(), name: z.string().nullable(), type: z.string().nullable() }),
          ),
        }),
      )
      .optional(),
    property_count: z.number().optional(),
  }),
  execute: async (_input, context) => {
    const authed = await authFor(context, GOOGLE_ANALYTICS_PROPERTIES_TOOL_ID, "analytics");
    if (!authed.ok) return failed(authed);
    const accounts: { account_id: string | null; account_name: string | null; properties: { property_id: string | null; name: string | null; type: string | null }[] }[] = [];
    let pageToken: string | null = null;
    let pages = 0;
    let more = false;
    do {
      const url = `${GA_ADMIN_BASE}/accountSummaries?pageSize=200${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}`;
      const res = await googleCall(authed.auth, "analytics", ADMIN, { method: "GET", url });
      if (!res.ok) return failed(res);
      const body = isRecord(res.data) ? res.data : {};
      for (const summary of Array.isArray(body.accountSummaries) ? body.accountSummaries : []) {
        if (!isRecord(summary)) continue;
        const properties = (Array.isArray(summary.propertySummaries) ? summary.propertySummaries : []).flatMap((p) =>
          isRecord(p)
            ? [
                {
                  property_id: tail(p.property),
                  name: str(p.displayName),
                  type: PROPERTY_TYPES[String(p.propertyType)] ?? str(p.propertyType),
                },
              ]
            : [],
        );
        accounts.push({ account_id: tail(summary.account), account_name: str(summary.displayName), properties });
      }
      pageToken = str(body.nextPageToken);
      pages += 1;
      more = Boolean(pageToken) && pages >= MAX_SUMMARY_PAGES;
    } while (pageToken && pages < MAX_SUMMARY_PAGES);
    const count = accounts.reduce((sum, account) => sum + account.properties.length, 0);
    const who = authed.auth.email ? ` (${authed.auth.email})` : "";
    return {
      status: "ok" as const,
      connected_as: authed.auth.email,
      accounts,
      property_count: count,
      message:
        count === 0
          ? `The connected Google account${who} can't open any Google Analytics property. Someone with admin rights adds it in Google Analytics → Admin → Property access management (Viewer is enough), or the person reconnects with the account that has access.`
          : `${count} propert${count === 1 ? "y" : "ies"} in ${accounts.length} account${accounts.length === 1 ? "" : "s"}${more ? " (more accounts exist past the first 1,000)" : ""}. Pass a property_id to the other google_analytics_* tools.`,
    };
  },
});

// --- google_analytics_property -------------------------------------------------------

const SERVICE_LEVELS: Record<string, string> = {
  GOOGLE_ANALYTICS_STANDARD: "standard",
  GOOGLE_ANALYTICS_360: "360",
};

/** The Data API name of a custom definition (`customEvent:…`, `customUser:…`, `customItem:…`). */
function customReportName(scope: unknown, parameter: string | null): string | null {
  if (!parameter) return null;
  if (scope === "USER") return `customUser:${parameter}`;
  if (scope === "ITEM") return `customItem:${parameter}`;
  return `customEvent:${parameter}`;
}

function listOf(data: unknown, key: string): Record<string, unknown>[] {
  return isRecord(data) && Array.isArray(data[key]) ? (data[key] as unknown[]).filter(isRecord) : [];
}

export const googleAnalyticsPropertyTool = createTool({
  id: GOOGLE_ANALYTICS_PROPERTY_TOOL_ID,
  description:
    "Details of one GA4 property: its time zone and currency (which every report uses), its data streams (the website's address and G-… measurement id, or the app), its key events, and its custom dimensions and metrics with the names to use in google_analytics_report (customEvent:…, customUser:…). Read-only.",
  inputSchema: z.object({
    property: z.string().describe("The numeric property id from google_analytics_properties (properties/123 works too)."),
  }),
  outputSchema: z.object({
    ...failureShape,
    property: z.record(z.string(), z.unknown()).optional(),
    streams: z.array(z.record(z.string(), z.unknown())).optional(),
    key_events: z.array(z.record(z.string(), z.unknown())).optional(),
    custom_dimensions: z.array(z.record(z.string(), z.unknown())).optional(),
    custom_metrics: z.array(z.record(z.string(), z.unknown())).optional(),
    warnings: z.array(z.string()).optional(),
  }),
  execute: async ({ property }, context) => {
    const id = normalizePropertyId(property);
    if (!id) return { status: "error" as const, message: propertyIdProblem(property) };
    const authed = await authFor(context, GOOGLE_ANALYTICS_PROPERTY_TOOL_ID, "analytics");
    if (!authed.ok) return failed(authed);
    const base = `${GA_ADMIN_BASE}/properties/${id}`;
    const get = (url: string) => googleCall(authed.auth, "analytics", ADMIN, { method: "GET", url });
    const [main, streams, keyEvents, dims, mets] = await Promise.all([
      get(base),
      get(`${base}/dataStreams?pageSize=200`),
      get(`${base}/keyEvents?pageSize=200`),
      get(`${base}/customDimensions?pageSize=200`),
      get(`${base}/customMetrics?pageSize=200`),
    ]);
    if (!main.ok) return failed(main);
    const warnings: string[] = [];
    const part = (res: Called, label: string) => {
      if (res.ok) return res.data;
      warnings.push(`${label}: ${truncate(res.message, 200)}`);
      return null;
    };
    const p = isRecord(main.data) ? main.data : {};
    const details = {
      property_id: id,
      name: str(p.displayName),
      type: PROPERTY_TYPES[String(p.propertyType)] ?? str(p.propertyType),
      time_zone: str(p.timeZone),
      currency: str(p.currencyCode),
      industry: str(p.industryCategory),
      service_level: SERVICE_LEVELS[String(p.serviceLevel)] ?? str(p.serviceLevel),
      created: str(p.createTime),
      account_id: tail(p.account ?? p.parent),
    };
    return {
      status: "ok" as const,
      property: details,
      streams: listOf(part(streams, "data streams"), "dataStreams").map((s) => {
        const web = isRecord(s.webStreamData) ? s.webStreamData : {};
        const android = isRecord(s.androidAppStreamData) ? s.androidAppStreamData : {};
        const ios = isRecord(s.iosAppStreamData) ? s.iosAppStreamData : {};
        return {
          name: str(s.displayName),
          type: str(s.type)?.replace(/_DATA_STREAM$/, "").toLowerCase() ?? null,
          website: str(web.defaultUri),
          measurement_id: str(web.measurementId),
          app: str(android.packageName) ?? str(ios.bundleId),
        };
      }),
      key_events: listOf(part(keyEvents, "key events"), "keyEvents").map((e) => ({
        event_name: str(e.eventName),
        counting: e.countingMethod === "ONCE_PER_SESSION" ? "once per session" : "once per event",
        custom: e.custom === true,
      })),
      custom_dimensions: listOf(part(dims, "custom dimensions"), "customDimensions").map((d) => ({
        display_name: str(d.displayName),
        parameter: str(d.parameterName),
        scope: str(d.scope)?.toLowerCase() ?? null,
        report_name: customReportName(d.scope, str(d.parameterName)),
      })),
      custom_metrics: listOf(part(mets, "custom metrics"), "customMetrics").map((m) => ({
        display_name: str(m.displayName),
        parameter: str(m.parameterName),
        unit: str(m.measurementUnit)?.toLowerCase() ?? null,
        report_name: customReportName(m.scope, str(m.parameterName)),
      })),
      warnings,
      message: `${details.name ?? id}: reports use the ${details.time_zone ?? "property's"} time zone${details.currency ? ` and ${details.currency}` : ""}.`,
    };
  },
});

// --- google_analytics_fields ---------------------------------------------------------

export const googleAnalyticsFieldsTool = createTool({
  id: GOOGLE_ANALYTICS_FIELDS_TOOL_ID,
  description:
    "Find the exact GA4 dimension and metric names a property's reports take, with their labels and descriptions, custom definitions included — so google_analytics_report never guesses a name. Search by words (\"channel\", \"landing page\", \"revenue\", \"key event\"). Costs no report quota beyond one light call. Read-only.",
  inputSchema: z.object({
    property: z.string().describe("The numeric property id from google_analytics_properties."),
    search: z.string().nullish().describe("Words to match in the name, label, category or description (all must match). Empty lists everything, capped."),
    kind: z.enum(["dimensions", "metrics", "both"]).nullish().describe("Default both."),
    limit: z.number().int().min(1).max(200).nullish().describe("Fields to return (default 80)."),
  }),
  outputSchema: z.object({
    ...failureShape,
    dimensions: z.array(z.record(z.string(), z.unknown())).optional(),
    metrics: z.array(z.record(z.string(), z.unknown())).optional(),
    matched: z.object({ dimensions: z.number(), metrics: z.number() }).optional(),
  }),
  execute: async ({ property, search, kind, limit }, context) => {
    const id = normalizePropertyId(property);
    if (!id) return { status: "error" as const, message: propertyIdProblem(property) };
    const authed = await authFor(context, GOOGLE_ANALYTICS_FIELDS_TOOL_ID, "analytics");
    if (!authed.ok) return failed(authed);
    const res = await googleCall(authed.auth, "analytics", DATA, { method: "GET", url: `${GA_DATA_BASE}/properties/${id}/metadata` });
    if (!res.ok) return failed(res);
    const found = searchFields(res.data, search, kind ?? "both", limit ?? 80);
    const shown = found.dimensions.length + found.metrics.length;
    const total = found.matched.dimensions + found.matched.metrics;
    return {
      status: "ok" as const,
      ...found,
      message:
        total === 0
          ? "No field matched. Try another word, or fewer words."
          : `${total} field${total === 1 ? "" : "s"} matched (${found.matched.dimensions} dimensions, ${found.matched.metrics} metrics)${shown < total ? `; showing ${shown} — narrow the search to see the rest` : ""}. Use api_name in google_analytics_report.`,
    };
  },
});

// --- google_analytics_report ---------------------------------------------------------

const dimensionFilterSchema = z.object({
  field: z.string().describe("A dimension's api name, e.g. sessionDefaultChannelGroup, pagePath, country."),
  match: z
    .enum(["exact", "contains", "begins_with", "ends_with", "full_regexp", "partial_regexp", "in_list"])
    .nullish()
    .describe("Default exact."),
  value: z.string().nullish().describe("The value to match (every match but in_list)."),
  values: z.array(z.string()).nullish().describe("The values for in_list."),
  case_sensitive: z.boolean().nullish(),
  not: z.boolean().nullish().describe("True to keep the rows that DON'T match."),
});

const reportOutput = z.object({
  ...failureShape,
  property_id: z.string().optional(),
  date_ranges: z.array(z.record(z.string(), z.unknown())).optional(),
  dimensions: z.array(z.string()).optional(),
  metrics: z.array(z.object({ name: z.string(), type: z.string().nullable() })).optional(),
  rows: z.array(z.record(z.string(), z.unknown())).optional(),
  totals: z.array(z.record(z.string(), z.unknown())).optional(),
  row_count: z.number().optional(),
  returned: z.number().optional(),
  truncated: z.boolean().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
  quota_remaining: z.record(z.string(), z.number()).nullable().optional(),
});

/** What to say about a report beyond its rows. */
function reportNotes(shaped: ReturnType<typeof shapeReport>, offset: number): string {
  const notes = [`${shaped.returned} row${shaped.returned === 1 ? "" : "s"} of ${shaped.rowCount}`];
  if (shaped.truncated) notes.push(`more rows wait: call again with offset ${offset + shaped.returned}, or narrow with filters`);
  if (shaped.metadata.timeZone) notes.push(`dates in ${shaped.metadata.timeZone}`);
  if (shaped.metadata.currencyCode) notes.push(`money in ${shaped.metadata.currencyCode}`);
  if (shaped.metadata.subjectToThresholding) {
    notes.push("Google withheld some rows to protect user privacy (thresholding): small numbers may be missing — say so");
  }
  if (shaped.metadata.dataLossFromOtherRow) notes.push("some values were grouped into (other) because the property hit its cardinality limit");
  if (shaped.metadata.sampled) notes.push(`sampled (${shaped.metadata.samplingNote}): the numbers are estimates`);
  if (shaped.quota?.tokensPerHour !== undefined && shaped.quota.tokensPerHour < 1000) {
    notes.push(`only ${shaped.quota.tokensPerHour} quota tokens left this hour for this property — slow down`);
  }
  return `${notes.join("; ")}.`;
}

export const googleAnalyticsReportTool = createTool({
  id: GOOGLE_ANALYTICS_REPORT_TOOL_ID,
  description:
    `Run a GA4 report on one property: any dimensions and metrics over up to four date ranges (compare periods in one call), with filters and sorting. Defaults to the 28 days ending yesterday. Rows come back keyed by field name, plus totals, the property's time zone and currency, privacy-threshold and sampling flags, and the quota left. At most ${MAX_ROWS_PER_CALL.toLocaleString("en-US")} rows a call — page with offset. Field names are GA4 API names (check them with google_analytics_fields). Read-only. Returns "needs_auth" when this agent isn't connected (show the card with request_connection, lane 'google-analytics').`,
  inputSchema: z.object({
    property: z.string().describe("The numeric property id from google_analytics_properties."),
    metrics: z.array(z.string()).min(1).max(10).describe("Up to 10 metric api names, e.g. sessions, activeUsers, keyEvents, totalRevenue."),
    dimensions: z.array(z.string()).max(9).nullish().describe("Up to 9 dimension api names, e.g. date, sessionDefaultChannelGroup, landingPagePlusQueryString."),
    date_ranges: z
      .array(
        z.object({
          start_date: z.string().describe("YYYY-MM-DD, today, yesterday or NdaysAgo."),
          end_date: z.string().describe("YYYY-MM-DD, today, yesterday or NdaysAgo."),
          name: z.string().nullish().describe("A label for the range (rows then carry it in dateRange)."),
        }),
      )
      .max(4)
      .nullish()
      .describe("Up to 4 ranges; several add a dateRange column to every row. Default: 28daysAgo → yesterday."),
    dimension_filter: z.array(dimensionFilterSchema).nullish().describe("Conditions on dimensions, all of which must hold."),
    metric_filter: z
      .array(
        z.object({
          field: z.string(),
          op: z.enum(["equal", "less_than", "less_than_or_equal", "greater_than", "greater_than_or_equal"]),
          value: z.number(),
          not: z.boolean().nullish(),
        }),
      )
      .nullish()
      .describe("Conditions on metrics (applied after aggregation), all of which must hold."),
    order_by: z
      .array(z.object({ field: z.string().describe("One of the report's dimensions or metrics."), desc: z.boolean().nullish() }))
      .nullish(),
    limit: z.number().int().min(1).max(MAX_ROWS_PER_CALL).nullish().describe("Rows to return (default 100)."),
    offset: z.number().int().min(0).nullish().describe("Rows to skip, to page through a long report."),
    keep_empty_rows: z.boolean().nullish().describe("Keep rows whose metrics are all zero."),
  }),
  outputSchema: reportOutput,
  execute: async (input, context) => {
    const id = normalizePropertyId(input.property);
    if (!id) return { status: "error" as const, message: propertyIdProblem(input.property) };
    const built = buildRunReportBody(input);
    if (!built.ok) return { status: "error" as const, message: built.message };
    const authed = await authFor(context, GOOGLE_ANALYTICS_REPORT_TOOL_ID, "analytics");
    if (!authed.ok) return failed(authed);
    const res = await googleCall(authed.auth, "analytics", DATA, {
      method: "POST",
      url: `${GA_DATA_BASE}/properties/${id}:runReport`,
      body: built.body,
    });
    if (!res.ok) return failed(res);
    const offset = typeof built.body.offset === "number" ? built.body.offset : 0;
    const shaped = shapeReport(res.data, offset);
    return {
      status: "ok" as const,
      property_id: id,
      date_ranges: built.body.dateRanges as Record<string, unknown>[],
      dimensions: shaped.dimensions,
      metrics: shaped.metrics,
      rows: shaped.rows,
      totals: shaped.totals,
      row_count: shaped.rowCount,
      returned: shaped.returned,
      truncated: shaped.truncated,
      metadata: shaped.metadata,
      quota_remaining: shaped.quota,
      message: reportNotes(shaped, offset),
    };
  },
});

// --- google_analytics_realtime -------------------------------------------------------

export const googleAnalyticsRealtimeTool = createTool({
  id: GOOGLE_ANALYTICS_REALTIME_TOOL_ID,
  description:
    "What is happening on a GA4 property right now: active users and events in the last 30 minutes (a standard property reaches back 29 minutes), by country, city, device, page or screen (unifiedScreenName), event name, or minutesAgo. Realtime takes its own, shorter list of dimensions and metrics. Read-only.",
  inputSchema: z.object({
    property: z.string().describe("The numeric property id from google_analytics_properties."),
    metrics: z.array(z.string()).max(10).nullish().describe("Default activeUsers. Also eventCount, screenPageViews, keyEvents."),
    dimensions: z.array(z.string()).max(9).nullish().describe("e.g. country, city, deviceCategory, unifiedScreenName, eventName, minutesAgo."),
    minute_ranges: z
      .array(
        z.object({
          start_minutes_ago: z.number().int().min(0).max(59),
          end_minutes_ago: z.number().int().min(0).max(59).nullish(),
          name: z.string().nullish(),
        }),
      )
      .max(2)
      .nullish()
      .describe("Default: the last 30 minutes."),
    dimension_filter: z.array(dimensionFilterSchema).nullish(),
    limit: z.number().int().min(1).max(MAX_ROWS_PER_CALL).nullish().describe("Rows to return (default 50)."),
  }),
  outputSchema: reportOutput,
  execute: async (input, context) => {
    const id = normalizePropertyId(input.property);
    if (!id) return { status: "error" as const, message: propertyIdProblem(input.property) };
    const built = buildRealtimeBody(input);
    if (!built.ok) return { status: "error" as const, message: built.message };
    const authed = await authFor(context, GOOGLE_ANALYTICS_REALTIME_TOOL_ID, "analytics");
    if (!authed.ok) return failed(authed);
    const res = await googleCall(authed.auth, "analytics", DATA, {
      method: "POST",
      url: `${GA_DATA_BASE}/properties/${id}:runRealtimeReport`,
      body: built.body,
    });
    if (!res.ok) return failed(res);
    const shaped = shapeReport(res.data, 0);
    return {
      status: "ok" as const,
      property_id: id,
      dimensions: shaped.dimensions,
      metrics: shaped.metrics,
      rows: shaped.rows,
      totals: shaped.totals,
      row_count: shaped.rowCount,
      returned: shaped.returned,
      truncated: shaped.truncated,
      metadata: shaped.metadata,
      quota_remaining: shaped.quota,
      message: reportNotes(shaped, 0),
    };
  },
});

// --- search_console_sites ------------------------------------------------------------

const PERMISSIONS: Record<string, string> = {
  siteOwner: "owner",
  siteFullUser: "full user",
  siteRestrictedUser: "restricted user",
  siteUnverifiedUser: "unverified (no data)",
};

export const searchConsoleSitesTool = createTool({
  id: SEARCH_CONSOLE_SITES_TOOL_ID,
  description:
    "List the Search Console properties (sites) the Google account connected to this agent can open, with its permission on each. A domain property reads sc-domain:example.com; a URL-prefix property is the full URL with its trailing slash. Pass site_url exactly as listed to the other search_console_* tools. An unverified site has no data. Read-only.",
  inputSchema: z.object({}),
  outputSchema: z.object({
    ...failureShape,
    connected_as: z.string().nullable().optional(),
    sites: z.array(z.object({ site_url: z.string(), permission: z.string(), has_data: z.boolean() })).optional(),
  }),
  execute: async (_input, context) => {
    const authed = await authFor(context, SEARCH_CONSOLE_SITES_TOOL_ID, "searchConsole");
    if (!authed.ok) return failed(authed);
    const res = await googleCall(authed.auth, "searchConsole", CONSOLE, {
      method: "GET",
      url: `${SEARCH_CONSOLE_BASE}/webmasters/v3/sites`,
    });
    if (!res.ok) return failed(res);
    const sites = listOf(res.data, "siteEntry").flatMap((entry) => {
      const siteUrl = str(entry.siteUrl);
      if (!siteUrl) return [];
      const level = String(entry.permissionLevel ?? "");
      return [{ site_url: siteUrl, permission: PERMISSIONS[level] ?? level, has_data: level !== "siteUnverifiedUser" && level !== "" }];
    });
    const usable = sites.filter((site) => site.has_data).length;
    const who = authed.auth.email ? ` (${authed.auth.email})` : "";
    return {
      status: "ok" as const,
      connected_as: authed.auth.email,
      sites,
      message:
        usable === 0
          ? `The connected Google account${who} has no verified Search Console site. A site's owner adds it in Search Console → Settings → Users and permissions, or the person reconnects with the account that has access.`
          : `${usable} site${usable === 1 ? "" : "s"} with data${sites.length > usable ? ` (${sites.length - usable} unverified, no data)` : ""}. Pass site_url exactly as listed.`,
    };
  },
});

// --- search_console_performance ------------------------------------------------------

export const searchConsolePerformanceTool = createTool({
  id: SEARCH_CONSOLE_PERFORMANCE_TOOL_ID,
  description:
    `Google Search performance for one Search Console site: clicks, impressions, CTR (as a percentage) and average position, by query, page, country, device, date or search appearance, with filters. Dates are Pacific time and the data runs 2–3 days behind, so the default is the 28 days ending 3 days ago. At most ${MAX_ROWS_PER_CALL.toLocaleString("en-US")} rows a call — page with start_row. Read-only. Returns "needs_auth" when this agent isn't connected (show the card with request_connection, lane 'google-analytics').`,
  inputSchema: z.object({
    site_url: z.string().describe("Exactly as search_console_sites lists it (https://www.example.com/ or sc-domain:example.com)."),
    start_date: z.string().nullish().describe("YYYY-MM-DD (Pacific time). Default: 27 days before end_date."),
    end_date: z.string().nullish().describe("YYYY-MM-DD (Pacific time). Default: 3 days ago."),
    dimensions: z
      .array(z.enum(["query", "page", "country", "device", "date", "searchAppearance"]))
      .max(5)
      .nullish()
      .describe("Group by these. None = one total row. Ask for searchAppearance on its own: Google may refuse it combined with others."),
    type: z.enum(["web", "image", "video", "news", "discover", "googleNews"]).nullish().describe("Search type (default web)."),
    filters: z
      .array(
        z.object({
          dimension: z.enum(["query", "page", "country", "device", "searchAppearance"]),
          operator: z.enum(["equals", "notEquals", "contains", "notContains", "includingRegex", "excludingRegex"]).nullish(),
          expression: z.string().describe("country is a 3-letter code (jpn, usa); device is DESKTOP, MOBILE or TABLET."),
        }),
      )
      .nullish()
      .describe("Conditions that must all hold."),
    aggregation_type: z.enum(["auto", "byPage", "byProperty"]).nullish(),
    data_state: z.enum(["final", "all"]).nullish().describe("all includes the freshest, still-changing days."),
    row_limit: z.number().int().min(1).max(MAX_ROWS_PER_CALL).nullish().describe("Rows to return (default 100)."),
    start_row: z.number().int().min(0).nullish().describe("Rows to skip, to page through."),
  }),
  outputSchema: z.object({
    ...failureShape,
    site_url: z.string().optional(),
    start_date: z.string().optional(),
    end_date: z.string().optional(),
    type: z.string().optional(),
    dimensions: z.array(z.string()).optional(),
    rows: z.array(z.record(z.string(), z.unknown())).optional(),
    returned: z.number().optional(),
    more_rows_possible: z.boolean().optional(),
    aggregation: z.string().nullable().optional(),
  }),
  execute: async (input, context) => {
    const problem = siteUrlProblem(input.site_url);
    if (problem) return { status: "error" as const, message: problem };
    const built = buildSearchAnalyticsBody(input, clock());
    if (!built.ok) return { status: "error" as const, message: built.message };
    const authed = await authFor(context, SEARCH_CONSOLE_PERFORMANCE_TOOL_ID, "searchConsole");
    if (!authed.ok) return failed(authed);
    const res = await googleCall(authed.auth, "searchConsole", CONSOLE, {
      method: "POST",
      url: searchAnalyticsUrl(input.site_url),
      body: built.body,
    });
    if (!res.ok) return failed(res);
    const dimensions = (built.body.dimensions as string[] | undefined) ?? [];
    const rows = shapeSearchRows(res.data, dimensions);
    const more = rows.length >= built.rowLimit;
    const startRow = typeof built.body.startRow === "number" ? built.body.startRow : 0;
    return {
      status: "ok" as const,
      site_url: input.site_url.trim(),
      start_date: built.startDate,
      end_date: built.endDate,
      type: String(built.body.type),
      dimensions,
      rows,
      returned: rows.length,
      more_rows_possible: more,
      aggregation: isRecord(res.data) ? str(res.data.responseAggregationType) : null,
      message:
        rows.length === 0
          ? "No rows: nothing matched, or the site had no Google Search impressions in that range."
          : `${rows.length} row${rows.length === 1 ? "" : "s"}, ${built.startDate} → ${built.endDate} (Pacific time)${more ? `; more may exist: call again with start_row ${startRow + rows.length}` : ""}. Position 1 is the top of the page.`,
    };
  },
});

// --- search_console_inspect_url ------------------------------------------------------

export const searchConsoleInspectUrlTool = createTool({
  id: SEARCH_CONSOLE_INSPECT_URL_TOOL_ID,
  description:
    "Ask Search Console how Google sees one page of a site: indexed or not and why, when Google last crawled it, robots.txt and page-fetch state, the canonical Google chose versus the one the page declares, the sitemaps and links that point to it, and rich-result checks. 2,000 inspections a day per site. There is no way to request indexing from here: that stays the Request indexing button in Search Console, which the person presses themselves. Read-only.",
  inputSchema: z.object({
    url: z.string().describe("The full page URL to inspect; it must belong to site_url."),
    site_url: z.string().describe("The Search Console site exactly as search_console_sites lists it."),
    language: z.string().nullish().describe("Language for Google's messages, e.g. ja-JP or en-US (default en-US)."),
  }),
  outputSchema: z.object({
    ...failureShape,
    url: z.string().optional(),
    verdict: z.string().nullable().optional(),
    coverage: z.string().nullable().optional(),
    indexing_allowed: z.string().nullable().optional(),
    robots_txt: z.string().nullable().optional(),
    page_fetch: z.string().nullable().optional(),
    last_crawl: z.string().nullable().optional(),
    crawled_as: z.string().nullable().optional(),
    google_canonical: z.string().nullable().optional(),
    user_canonical: z.string().nullable().optional(),
    sitemaps: z.array(z.string()).optional(),
    referring_urls: z.array(z.string()).optional(),
    rich_results: z.record(z.string(), z.unknown()).nullable().optional(),
    link: z.string().nullable().optional(),
  }),
  execute: async ({ url, site_url, language }, context) => {
    const problem = siteUrlProblem(site_url);
    if (problem) return { status: "error" as const, message: problem };
    if (!/^https?:\/\/\S+$/i.test(url.trim())) return { status: "error" as const, message: "`url` must be a full page address starting with https://." };
    const authed = await authFor(context, SEARCH_CONSOLE_INSPECT_URL_TOOL_ID, "searchConsole");
    if (!authed.ok) return failed(authed);
    const res = await googleCall(authed.auth, "searchConsole", CONSOLE, {
      method: "POST",
      url: `${SEARCH_CONSOLE_BASE}/v1/urlInspection/index:inspect`,
      body: { inspectionUrl: url.trim(), siteUrl: site_url.trim(), languageCode: language?.trim() || "en-US" },
    });
    if (!res.ok) return failed(res);
    const result = isRecord(res.data) && isRecord(res.data.inspectionResult) ? res.data.inspectionResult : {};
    const index = isRecord(result.indexStatusResult) ? result.indexStatusResult : {};
    const rich = isRecord(result.richResultsResult) ? result.richResultsResult : null;
    const strings = (value: unknown, max: number) =>
      Array.isArray(value) ? value.filter((v): v is string => typeof v === "string").slice(0, max) : [];
    const richResults = rich
      ? {
          verdict: str(rich.verdict),
          types: (Array.isArray(rich.detectedItems) ? rich.detectedItems : []).filter(isRecord).map((item) => ({
            type: str(item.richResultType),
            issues: (Array.isArray(item.items) ? item.items : [])
              .filter(isRecord)
              .flatMap((entry) => (Array.isArray(entry.issues) ? entry.issues : []))
              .filter(isRecord)
              .slice(0, 10)
              .map((issue) => `${str(issue.severity) ?? "ISSUE"}: ${str(issue.issueMessage) ?? ""}`),
          })),
        }
      : null;
    const verdict = str(index.verdict);
    const coverage = str(index.coverageState);
    return {
      status: "ok" as const,
      url: url.trim(),
      verdict,
      coverage,
      indexing_allowed: str(index.indexingState),
      robots_txt: str(index.robotsTxtState),
      page_fetch: str(index.pageFetchState),
      last_crawl: str(index.lastCrawlTime),
      crawled_as: str(index.crawledAs),
      google_canonical: str(index.googleCanonical),
      user_canonical: str(index.userCanonical),
      sitemaps: strings(index.sitemap, 10),
      referring_urls: strings(index.referringUrls, 10),
      rich_results: richResults,
      link: str(result.inspectionResultLink),
      message: `${verdict === "PASS" ? "On Google" : verdict === "FAIL" ? "Not on Google" : (verdict ?? "Unknown")}${coverage ? `: ${coverage}` : ""}. Requesting indexing is the person's own press in Search Console (the link opens this page's report).`,
    };
  },
});

// --- search_console_sitemaps ---------------------------------------------------------

export const searchConsoleSitemapsTool = createTool({
  id: SEARCH_CONSOLE_SITEMAPS_TOOL_ID,
  description:
    "The sitemaps submitted for a Search Console site: when each was submitted and last read by Google, whether it is still pending, its errors and warnings, and how many pages it lists. Submitting or removing a sitemap can't be done from here (read-only): say how to do it in Search Console → Sitemaps.",
  inputSchema: z.object({
    site_url: z.string().describe("The Search Console site exactly as search_console_sites lists it."),
  }),
  outputSchema: z.object({
    ...failureShape,
    site_url: z.string().optional(),
    sitemaps: z.array(z.record(z.string(), z.unknown())).optional(),
  }),
  execute: async ({ site_url }, context) => {
    const problem = siteUrlProblem(site_url);
    if (problem) return { status: "error" as const, message: problem };
    const authed = await authFor(context, SEARCH_CONSOLE_SITEMAPS_TOOL_ID, "searchConsole");
    if (!authed.ok) return failed(authed);
    const res = await googleCall(authed.auth, "searchConsole", CONSOLE, { method: "GET", url: sitemapsUrl(site_url) });
    if (!res.ok) return failed(res);
    const sitemaps = listOf(res.data, "sitemap").map((map) => ({
      path: str(map.path),
      type: str(map.type),
      index: map.isSitemapsIndex === true,
      pending: map.isPending === true,
      last_submitted: str(map.lastSubmitted),
      last_downloaded: str(map.lastDownloaded),
      errors: Number(map.errors ?? 0),
      warnings: Number(map.warnings ?? 0),
      contents: (Array.isArray(map.contents) ? map.contents : []).filter(isRecord).map((content) => ({
        type: str(content.type),
        submitted: Number(content.submitted ?? 0),
      })),
    }));
    const withErrors = sitemaps.filter((map) => map.errors > 0).length;
    return {
      status: "ok" as const,
      site_url: site_url.trim(),
      sitemaps,
      message:
        sitemaps.length === 0
          ? "No sitemap is submitted for this site. Submitting one is done in Search Console → Sitemaps (read-only here)."
          : `${sitemaps.length} sitemap${sitemaps.length === 1 ? "" : "s"}${withErrors ? `, ${withErrors} with errors` : ""}.`,
    };
  },
});
