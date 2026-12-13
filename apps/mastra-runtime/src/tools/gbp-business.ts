import { readFile, stat } from "node:fs/promises";
import { extname, join } from "node:path";

import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import { loadEnv } from "../config.js";
import { isRecord, resolveContainedWorkspacePath } from "./common.js";
import {
  apiErrorMessage,
  BUSINESS_INFO_BASE,
  gbpPublishRefusal,
  getAccessToken,
  REVIEWS_BASE,
  scopeFromContext,
} from "./gbp.js";

/**
 * Running a Google Business Profile beyond its reviews: performance numbers,
 * posts, the listing's details, photos, and deleting a reply, a post or a
 * photo. Same agent-owned connection and token as `gbp.ts`
 * (docs/integrations/google-business-profile.md).
 *
 * Every call here is covered by `business.manage`, the one scope the sign-in
 * asks for, and needs the Cloud project's Business Profile API access (300
 * requests a minute). The Performance API is its own API in that project.
 *
 * The writes act immediately, like Facebook Fiona's: the agent's guidance
 * (`GBP_SYSTEM_PROMPT`, the specialist's prompt) has it show the draft and ask
 * in chat first. `gbp_update_listing` previews by default (Google's
 * `validateOnly`), so the before → after the person agrees to is the one that
 * is saved. A visitor on a public address and another product's user can read
 * but not publish (`gbpPublishRefusal` in gbp.ts).
 */

export const GBP_PERFORMANCE_TOOL_ID = "gbp_performance";
export const GBP_POSTS_TOOL_ID = "gbp_posts";
export const GBP_POST_TOOL_ID = "gbp_post";
export const GBP_LISTING_TOOL_ID = "gbp_listing";
export const GBP_UPDATE_LISTING_TOOL_ID = "gbp_update_listing";
export const GBP_PHOTOS_TOOL_ID = "gbp_photos";
export const GBP_ADD_PHOTO_TOOL_ID = "gbp_add_photo";
export const GBP_DELETE_TOOL_ID = "gbp_delete";

const PERFORMANCE_BASE = "https://businessprofileperformance.googleapis.com/v1";
const UPLOAD_BASE = "https://mybusiness.googleapis.com/upload/v1/media";

const status = z.enum(["ok", "needs_auth", "error"]);
const locationInput = z
  .string()
  .describe("Location resource name from gbp_list_locations, e.g. accounts/123/locations/456.");

type Fail = { status: "needs_auth" | "error"; message: string };

async function tokenFor(context: unknown): Promise<{ ok: true; token: string } | { ok: false; fail: Fail }> {
  const token = await getAccessToken(scopeFromContext(context));
  if (token.ok) return { ok: true, token: token.accessToken };
  return { ok: false, fail: { status: token.needsAuth ? "needs_auth" : "error", message: token.message } };
}

/**
 * `tokenFor`, for a call that publishes: refused first when the asker isn't
 * one of the business's people (gbp.ts `gbpPublishRefusal`).
 */
async function publishTokenFor(context: unknown): Promise<{ ok: true; token: string } | { ok: false; fail: Fail }> {
  const refusal = gbpPublishRefusal(context);
  if (refusal) return { ok: false, fail: { status: "error", message: refusal } };
  return tokenFor(context);
}

async function googleJson(
  token: string,
  url: string,
  init: { method?: string; body?: unknown } = {},
): Promise<{ status: number; json: unknown }> {
  const res = await fetch(url, {
    method: init.method ?? "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, json };
}

// --- names ------------------------------------------------------------------

const LOCATION_NAME = /^accounts\/[^/]+\/locations\/[^/]+$/;

/** `accounts/1/locations/2` → `locations/2`, the form the newer APIs use. */
export function bareLocation(location: string): string {
  const trimmed = location.trim();
  const match = /(?:^|\/)(locations\/[^/]+)$/.exec(trimmed);
  if (!match) throw new Error(`"${location}" isn't a location name. Use one from gbp_list_locations.`);
  return match[1]!;
}

/** The v4 endpoints (posts, photos) need the account in front. */
export function accountLocation(location: string): string {
  const trimmed = location.trim();
  if (!LOCATION_NAME.test(trimmed)) {
    throw new Error(`"${location}" needs its account too (accounts/…/locations/…). Use the name gbp_list_locations returns.`);
  }
  return trimmed;
}

export type DeleteTarget =
  | { kind: "reply"; url: string }
  | { kind: "post"; url: string }
  | { kind: "photo"; url: string };

/** What `gbp_delete` removes, from the resource name it was given. */
export function deleteTarget(name: string): DeleteTarget {
  const trimmed = name.trim().replace(/\/reply$/, "");
  if (/^accounts\/[^/]+\/locations\/[^/]+\/reviews\/[^/]+$/.test(trimmed)) {
    return { kind: "reply", url: `${REVIEWS_BASE}/${trimmed}/reply` };
  }
  if (/^accounts\/[^/]+\/locations\/[^/]+\/localPosts\/[^/]+$/.test(trimmed)) {
    return { kind: "post", url: `${REVIEWS_BASE}/${trimmed}` };
  }
  if (/^accounts\/[^/]+\/locations\/[^/]+\/media\/[^/]+$/.test(trimmed)) {
    return { kind: "photo", url: `${REVIEWS_BASE}/${trimmed}` };
  }
  throw new Error(
    `"${name}" isn't a review, post or photo name. Use the \`name\` gbp_list_reviews, gbp_posts or gbp_photos returned.`,
  );
}

// --- dates and times --------------------------------------------------------

type GoogleDate = { year: number; month: number; day: number };
type TimeOfDay = { hours?: number; minutes?: number };

export function parseDate(value: string): GoogleDate {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) throw new Error(`"${value}" isn't a date. Use YYYY-MM-DD.`);
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
    throw new Error(`"${value}" isn't a real date.`);
  }
  return { year, month, day };
}

export function formatDate(date: unknown): string | null {
  if (!isRecord(date) || typeof date.year !== "number" || typeof date.month !== "number") return null;
  const pad = (n: number) => String(n).padStart(2, "0");
  return typeof date.day === "number"
    ? `${date.year}-${pad(date.month)}-${pad(date.day)}`
    : `${date.year}-${pad(date.month)}`;
}

/** "09:30" → { hours: 9, minutes: 30 }; "24:00" is midnight at the end of the day. */
export function parseTime(value: string): TimeOfDay {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) throw new Error(`"${value}" isn't a time. Use HH:MM, 24-hour.`);
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 24 || minutes > 59 || (hours === 24 && minutes !== 0)) {
    throw new Error(`"${value}" isn't a time between 00:00 and 24:00.`);
  }
  // Google leaves zero fields out of TimeOfDay, so 00:00 is {}.
  return { ...(hours ? { hours } : {}), ...(minutes ? { minutes } : {}) };
}

export function formatTime(time: unknown): string {
  const hours = isRecord(time) && typeof time.hours === "number" ? time.hours : 0;
  const minutes = isRecord(time) && typeof time.minutes === "number" ? time.minutes : 0;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

function dateDaysAgo(days: number, from = new Date()): string {
  const d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate() - days));
  return d.toISOString().slice(0, 10);
}

// --- performance --------------------------------------------------------------

/** The daily metrics the Performance API still serves (the deprecated two are left out). */
export const DAILY_METRICS = [
  "BUSINESS_IMPRESSIONS_MOBILE_SEARCH",
  "BUSINESS_IMPRESSIONS_DESKTOP_SEARCH",
  "BUSINESS_IMPRESSIONS_MOBILE_MAPS",
  "BUSINESS_IMPRESSIONS_DESKTOP_MAPS",
  "CALL_CLICKS",
  "WEBSITE_CLICKS",
  "BUSINESS_DIRECTION_REQUESTS",
  "MESSAGING_CLICKS",
  "BUSINESS_BOOKINGS",
  "BUSINESS_FOOD_MENU_CLICKS",
] as const;

export function performanceUrl(location: string, metrics: readonly string[], start: GoogleDate, end: GoogleDate): string {
  const params = new URLSearchParams();
  for (const metric of metrics) params.append("dailyMetrics", metric);
  params.set("dailyRange.start_date.year", String(start.year));
  params.set("dailyRange.start_date.month", String(start.month));
  params.set("dailyRange.start_date.day", String(start.day));
  params.set("dailyRange.end_date.year", String(end.year));
  params.set("dailyRange.end_date.month", String(end.month));
  params.set("dailyRange.end_date.day", String(end.day));
  return `${PERFORMANCE_BASE}/${bareLocation(location)}:fetchMultiDailyMetricsTimeSeries?${params.toString()}`;
}

export function searchTermsUrl(location: string, start: GoogleDate, end: GoogleDate, pageToken?: string): string {
  const params = new URLSearchParams({
    "monthlyRange.start_month.year": String(start.year),
    "monthlyRange.start_month.month": String(start.month),
    "monthlyRange.end_month.year": String(end.year),
    "monthlyRange.end_month.month": String(end.month),
    pageSize: "100",
  });
  if (pageToken) params.set("pageToken", pageToken);
  return `${PERFORMANCE_BASE}/${bareLocation(location)}/searchkeywords/impressions/monthly?${params.toString()}`;
}

export type PerformanceSummary = {
  totals: Record<string, number>;
  daily: Array<{ date: string } & Record<string, number | string>>;
};

/**
 * Totals per metric and one row per day. Google leaves a day out of a series
 * when its value is zero, and sends each value as a string.
 */
export function summarizePerformance(json: unknown): PerformanceSummary {
  const totals: Record<string, number> = {};
  const byDate = new Map<string, Record<string, number>>();
  const outer = isRecord(json) && Array.isArray(json.multiDailyMetricTimeSeries) ? json.multiDailyMetricTimeSeries : [];
  for (const group of outer) {
    const series = isRecord(group) && Array.isArray(group.dailyMetricTimeSeries) ? group.dailyMetricTimeSeries : [];
    for (const entry of series) {
      if (!isRecord(entry) || typeof entry.dailyMetric !== "string") continue;
      const metric = entry.dailyMetric;
      totals[metric] ??= 0;
      const values =
        isRecord(entry.timeSeries) && Array.isArray(entry.timeSeries.datedValues) ? entry.timeSeries.datedValues : [];
      for (const point of values) {
        if (!isRecord(point)) continue;
        const date = formatDate(point.date);
        const value = Number(point.value ?? 0);
        if (!date || !Number.isFinite(value)) continue;
        totals[metric] += value;
        const row = byDate.get(date) ?? {};
        row[metric] = (row[metric] ?? 0) + value;
        byDate.set(date, row);
      }
    }
  }
  const daily = [...byDate.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, row]) => ({ date, ...row }));
  return { totals, daily };
}

export function searchTerms(json: unknown): Array<{ term: string; people: number | null; under: number | null }> {
  const list = isRecord(json) && Array.isArray(json.searchKeywordsCounts) ? json.searchKeywordsCounts : [];
  const out: Array<{ term: string; people: number | null; under: number | null }> = [];
  for (const item of list) {
    if (!isRecord(item) || typeof item.searchKeyword !== "string") continue;
    const value = isRecord(item.insightsValue) ? item.insightsValue : {};
    out.push({
      term: item.searchKeyword,
      people: value.value !== undefined ? Number(value.value) : null,
      under: value.threshold !== undefined ? Number(value.threshold) : null,
    });
  }
  return out;
}

export const gbpPerformanceTool = createTool({
  id: GBP_PERFORMANCE_TOOL_ID,
  description:
    "How people found and used a Google Business Profile location: daily views on Google Search and Maps (mobile and desktop), calls, website clicks, direction requests, messages, bookings and menu clicks, with totals. Optionally the monthly search terms people used to find it. Read-only. Google's numbers trail by a few days.",
  inputSchema: z.object({
    location: locationInput,
    start_date: z.string().optional().describe("First day, YYYY-MM-DD. Defaults to 28 days before end_date."),
    end_date: z.string().optional().describe("Last day, YYYY-MM-DD. Defaults to yesterday."),
    metrics: z.array(z.enum(DAILY_METRICS)).optional().describe("Which numbers; all of them when left out."),
    daily: z.boolean().optional().describe("Also return one row per day (otherwise totals only)."),
    search_terms: z
      .boolean()
      .optional()
      .describe("Also return the search terms people used, for the months the range touches."),
  }),
  outputSchema: z.object({
    status,
    start_date: z.string().nullable(),
    end_date: z.string().nullable(),
    totals: z.record(z.string(), z.number()),
    daily: z.array(z.record(z.string(), z.union([z.string(), z.number()]))),
    search_terms: z.array(
      z.object({ term: z.string(), people: z.number().nullable(), under: z.number().nullable() }),
    ),
    message: z.string(),
  }),
  execute: async (input, context) => {
    const empty = { start_date: null, end_date: null, totals: {}, daily: [], search_terms: [] };
    const auth = await tokenFor(context);
    if (!auth.ok) return { ...empty, ...auth.fail };
    let start: GoogleDate;
    let end: GoogleDate;
    let url: string;
    try {
      const endText = input.end_date ?? dateDaysAgo(1);
      end = parseDate(endText);
      const endDay = new Date(Date.UTC(end.year, end.month - 1, end.day));
      start = parseDate(input.start_date ?? dateDaysAgo(27, endDay));
      if (Date.UTC(start.year, start.month - 1, start.day) > endDay.getTime()) {
        throw new Error("start_date is after end_date.");
      }
      url = performanceUrl(input.location, input.metrics ?? DAILY_METRICS, start, end);
    } catch (err) {
      return { ...empty, status: "error" as const, message: err instanceof Error ? err.message : String(err) };
    }
    const res = await googleJson(auth.token, url);
    if (res.status !== 200) {
      return { ...empty, status: "error" as const, message: apiErrorMessage(res.status, res.json) };
    }
    const summary = summarizePerformance(res.json);
    let terms: ReturnType<typeof searchTerms> = [];
    let termsNote = "";
    if (input.search_terms) {
      let pageToken: string | undefined;
      for (let page = 0; page < 5; page += 1) {
        const termsRes = await googleJson(auth.token, searchTermsUrl(input.location, start, end, pageToken));
        if (termsRes.status !== 200) {
          termsNote = ` Search terms failed: ${apiErrorMessage(termsRes.status, termsRes.json)}`;
          break;
        }
        terms = terms.concat(searchTerms(termsRes.json));
        pageToken =
          isRecord(termsRes.json) && typeof termsRes.json.nextPageToken === "string"
            ? termsRes.json.nextPageToken
            : undefined;
        if (!pageToken) break;
      }
      terms.sort((a, b) => (b.people ?? b.under ?? 0) - (a.people ?? a.under ?? 0));
      terms = terms.slice(0, 50);
    }
    return {
      status: "ok" as const,
      start_date: formatDate(start),
      end_date: formatDate(end),
      totals: summary.totals,
      daily: input.daily ? summary.daily : [],
      search_terms: terms,
      message:
        "Views count each person once per day. A search term with `under` instead of `people` had fewer people than that number." +
        termsNote,
    };
  },
});

// --- posts --------------------------------------------------------------------

const BUTTONS = ["BOOK", "ORDER", "SHOP", "LEARN_MORE", "SIGN_UP", "CALL"] as const;
const POST_SUMMARY_MAX = 1500;

export const postInput = z.object({
  location: locationInput,
  topic_type: z
    .enum(["STANDARD", "EVENT", "OFFER"])
    .optional()
    .describe("STANDARD (an update, the default), EVENT or OFFER."),
  summary: z.string().min(1).describe(`The post's text, up to ${POST_SUMMARY_MAX} characters.`),
  language_code: z.string().optional().describe("The text's language, e.g. ja or en."),
  button: z
    .object({
      type: z.enum(BUTTONS),
      url: z.string().optional().describe("Where the button goes; left out for CALL, which calls the listing's phone."),
    })
    .optional(),
  event: z
    .object({
      title: z.string().min(1),
      start_date: z.string().describe("YYYY-MM-DD"),
      end_date: z.string().describe("YYYY-MM-DD"),
      start_time: z.string().optional().describe("HH:MM, 24-hour"),
      end_time: z.string().optional().describe("HH:MM, 24-hour"),
    })
    .optional()
    .describe("Required for EVENT and OFFER: the title and the dates it runs."),
  offer: z
    .object({
      coupon_code: z.string().optional(),
      redeem_url: z.string().optional(),
      terms: z.string().optional(),
    })
    .optional()
    .describe("OFFER only."),
  photo_url: z.string().optional().describe("One photo from a public https address."),
});

/** The LocalPost body Google takes, or a plain-language reason it can't be built. */
export function buildLocalPost(input: z.infer<typeof postInput>): Record<string, unknown> {
  const topicType = input.topic_type ?? "STANDARD";
  const summary = input.summary.trim();
  if (summary.length > POST_SUMMARY_MAX) {
    throw new Error(`The text is ${summary.length} characters; Google takes up to ${POST_SUMMARY_MAX}.`);
  }
  const post: Record<string, unknown> = { topicType, summary };
  if (input.language_code) post.languageCode = input.language_code;
  if (topicType === "STANDARD" && (input.event || input.offer)) {
    throw new Error("An update (STANDARD) has no event or offer. Use EVENT or OFFER.");
  }
  if (topicType !== "STANDARD") {
    if (!input.event) throw new Error(`An ${topicType} post needs \`event\`: a title and the dates it runs.`);
    const startDate = parseDate(input.event.start_date);
    const endDate = parseDate(input.event.end_date);
    if (Date.UTC(startDate.year, startDate.month - 1, startDate.day) > Date.UTC(endDate.year, endDate.month - 1, endDate.day)) {
      throw new Error("The event ends before it starts.");
    }
    post.event = {
      title: input.event.title.trim(),
      schedule: {
        startDate,
        endDate,
        ...(input.event.start_time ? { startTime: parseTime(input.event.start_time) } : {}),
        ...(input.event.end_time ? { endTime: parseTime(input.event.end_time) } : {}),
      },
    };
  }
  if (input.offer) {
    if (topicType !== "OFFER") throw new Error("Only an OFFER post carries `offer`.");
    const offer: Record<string, string> = {};
    if (input.offer.coupon_code) offer.couponCode = input.offer.coupon_code;
    if (input.offer.redeem_url) offer.redeemOnlineUrl = httpsUrl(input.offer.redeem_url, "redeem_url");
    if (input.offer.terms) offer.termsConditions = input.offer.terms;
    post.offer = offer;
  }
  if (input.button) {
    if (input.button.type === "CALL") {
      if (input.button.url) throw new Error("A CALL button calls the listing's phone, so it takes no url.");
      post.callToAction = { actionType: "CALL" };
    } else {
      if (!input.button.url) throw new Error(`A ${input.button.type} button needs a url.`);
      post.callToAction = { actionType: input.button.type, url: httpsUrl(input.button.url, "button url") };
    }
  }
  if (input.photo_url) {
    post.media = [{ mediaFormat: "PHOTO", sourceUrl: httpsUrl(input.photo_url, "photo_url") }];
  }
  return post;
}

function httpsUrl(value: string, label: string): string {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error(`${label} "${value}" isn't a web address.`);
  }
  if (url.protocol !== "https:") throw new Error(`${label} must be an https address.`);
  return url.toString();
}

const postSchema = z.object({
  name: z.string().describe("Post resource name; pass to gbp_delete to remove it."),
  topic_type: z.string().nullable(),
  summary: z.string().nullable(),
  state: z.string().nullable().describe("PROCESSING, LIVE or REJECTED"),
  event_title: z.string().nullable(),
  starts: z.string().nullable(),
  ends: z.string().nullable(),
  button: z.string().nullable(),
  photo_url: z.string().nullable(),
  url: z.string().nullable().describe("Where the post shows on Google"),
  create_time: z.string().nullable(),
});

export function normalizePost(raw: unknown): z.infer<typeof postSchema> | null {
  if (!isRecord(raw) || typeof raw.name !== "string") return null;
  const event = isRecord(raw.event) ? raw.event : null;
  const schedule = event && isRecord(event.schedule) ? event.schedule : null;
  const cta = isRecord(raw.callToAction) ? raw.callToAction : null;
  const media = Array.isArray(raw.media) && isRecord(raw.media[0]) ? raw.media[0] : null;
  const str = (v: unknown) => (typeof v === "string" ? v : null);
  return {
    name: raw.name,
    topic_type: str(raw.topicType),
    summary: str(raw.summary),
    state: str(raw.state),
    event_title: event ? str(event.title) : null,
    starts: schedule ? formatDate(schedule.startDate) : null,
    ends: schedule ? formatDate(schedule.endDate) : null,
    button: cta && typeof cta.actionType === "string" ? [cta.actionType, str(cta.url)].filter(Boolean).join(" ") : null,
    photo_url: media ? (str(media.googleUrl) ?? str(media.sourceUrl)) : null,
    url: str(raw.searchUrl),
    create_time: str(raw.createTime),
  };
}

export const gbpPostsTool = createTool({
  id: GBP_POSTS_TOOL_ID,
  description:
    "List a Google Business Profile location's posts (updates, events, offers), newest first, with each post's state (PROCESSING, LIVE or REJECTED) and link. Read-only.",
  inputSchema: z.object({
    location: locationInput,
    pageToken: z.string().optional().describe("Token from a previous call's next_page_token."),
  }),
  outputSchema: z.object({
    status,
    posts: z.array(postSchema),
    next_page_token: z.string().nullable(),
    message: z.string(),
  }),
  execute: async (input, context) => {
    const empty = { posts: [], next_page_token: null };
    const auth = await tokenFor(context);
    if (!auth.ok) return { ...empty, ...auth.fail };
    let location: string;
    try {
      location = accountLocation(input.location);
    } catch (err) {
      return { ...empty, status: "error" as const, message: err instanceof Error ? err.message : String(err) };
    }
    const params = new URLSearchParams({ pageSize: "20" });
    if (input.pageToken) params.set("pageToken", input.pageToken);
    const res = await googleJson(auth.token, `${REVIEWS_BASE}/${location}/localPosts?${params.toString()}`);
    if (res.status !== 200) return { ...empty, status: "error" as const, message: apiErrorMessage(res.status, res.json) };
    const list = isRecord(res.json) && Array.isArray(res.json.localPosts) ? res.json.localPosts : [];
    const posts = list.map(normalizePost).filter((p): p is z.infer<typeof postSchema> => p !== null);
    return {
      status: "ok" as const,
      posts,
      next_page_token: isRecord(res.json) && typeof res.json.nextPageToken === "string" ? res.json.nextPageToken : null,
      message: `Returned ${posts.length} post(s).`,
    };
  },
});

export const gbpPostTool = createTool({
  id: GBP_POST_TOOL_ID,
  description:
    "Publish a post on a Google Business Profile location: an update (STANDARD), an EVENT or an OFFER, with up to one photo from a public https address and one button. Public under the business's name and immediate: show the person the post and get their go-ahead first unless they already gave you the exact post. Google checks each post, so it starts PROCESSING and becomes LIVE or REJECTED.",
  inputSchema: postInput,
  outputSchema: z.object({ status, post: postSchema.nullable(), message: z.string() }),
  execute: async (input, context) => {
    const auth = await publishTokenFor(context);
    if (!auth.ok) return { post: null, ...auth.fail };
    let body: Record<string, unknown>;
    let location: string;
    try {
      location = accountLocation(input.location);
      body = buildLocalPost(input);
    } catch (err) {
      return { status: "error" as const, post: null, message: err instanceof Error ? err.message : String(err) };
    }
    const res = await googleJson(auth.token, `${REVIEWS_BASE}/${location}/localPosts`, { method: "POST", body });
    if (res.status !== 200) {
      return { status: "error" as const, post: null, message: apiErrorMessage(res.status, res.json) };
    }
    const post = normalizePost(res.json);
    return {
      status: "ok" as const,
      post,
      message:
        post?.state === "REJECTED"
          ? "Google rejected the post. Check the text, link and photo against Google's content policy."
          : post?.state === "LIVE"
            ? "The post is live."
            : "Posted. Google is checking it; it shows once it is LIVE (gbp_posts shows its state).",
    };
  },
});

// --- the listing --------------------------------------------------------------

const DAYS = ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY"] as const;
type Day = (typeof DAYS)[number];
const LISTING_READ_MASK = "name,title,phoneNumbers,websiteUri,profile,regularHours,specialHours,openInfo,metadata";
const DESCRIPTION_MAX = 750;

const regularHoursInput = z
  .array(
    z.object({
      day: z.enum(DAYS),
      open: z.string().describe("HH:MM, 24-hour"),
      close: z.string().describe("HH:MM, 24-hour; 24:00 is midnight. A time earlier than open runs past midnight."),
    }),
  )
  .describe("Every open day (a day left out is closed). Two rows for one day give it two opening spans.");

const specialHoursInput = z
  .array(
    z.object({
      date: z.string().describe("YYYY-MM-DD"),
      closed: z.boolean().optional().describe("Closed all day."),
      open: z.string().optional().describe("HH:MM, when not closed"),
      close: z.string().optional().describe("HH:MM, when not closed"),
    }),
  )
  .describe("Every special day to keep (holidays, events); the list replaces what is there.");

export type ListingView = {
  title: string | null;
  description: string | null;
  primary_phone: string | null;
  additional_phones: string[];
  website: string | null;
  regular_hours: Array<{ day: string; open: string; close: string; close_day?: string }>;
  special_hours: Array<{ date: string; closed: boolean; open?: string; close?: string }>;
  open_status: string | null;
  has_pending_edits: boolean;
  has_google_updated: boolean;
  can_post: boolean | null;
  maps_url: string | null;
};

export function normalizeListing(raw: unknown): ListingView {
  const r = isRecord(raw) ? raw : {};
  const phones = isRecord(r.phoneNumbers) ? r.phoneNumbers : {};
  const profile = isRecord(r.profile) ? r.profile : {};
  const meta = isRecord(r.metadata) ? r.metadata : {};
  const openInfo = isRecord(r.openInfo) ? r.openInfo : {};
  const periods = isRecord(r.regularHours) && Array.isArray(r.regularHours.periods) ? r.regularHours.periods : [];
  const special =
    isRecord(r.specialHours) && Array.isArray(r.specialHours.specialHourPeriods) ? r.specialHours.specialHourPeriods : [];
  const str = (v: unknown) => (typeof v === "string" ? v : null);
  return {
    title: str(r.title),
    description: str(profile.description),
    primary_phone: str(phones.primaryPhone),
    additional_phones: Array.isArray(phones.additionalPhones)
      ? phones.additionalPhones.filter((p): p is string => typeof p === "string")
      : [],
    website: str(r.websiteUri),
    regular_hours: periods.filter(isRecord).map((p) => ({
      day: String(p.openDay ?? ""),
      open: formatTime(p.openTime),
      close: formatTime(p.closeTime),
      ...(p.closeDay && p.closeDay !== p.openDay ? { close_day: String(p.closeDay) } : {}),
    })),
    special_hours: special.filter(isRecord).map((p) => {
      const date = formatDate(p.startDate) ?? "";
      return p.closed === true
        ? { date, closed: true }
        : { date, closed: false, open: formatTime(p.openTime), close: formatTime(p.closeTime) };
    }),
    open_status: str(openInfo.status),
    has_pending_edits: meta.hasPendingEdits === true,
    has_google_updated: meta.hasGoogleUpdated === true,
    can_post: typeof meta.canOperateLocalPost === "boolean" ? meta.canOperateLocalPost : null,
    maps_url: str(meta.mapsUri),
  };
}

export const listingEditInput = z.object({
  location: locationInput,
  preview: z
    .boolean()
    .optional()
    .describe("true (the default): check the edit with Google and return before → after, saving nothing. false: save it."),
  description: z.string().optional().describe(`The business's description, up to ${DESCRIPTION_MAX} characters.`),
  primary_phone: z.string().optional().describe("The main phone number, ideally with the country code, e.g. +81 75 123 4567."),
  website: z.string().optional().describe("The website's https address."),
  regular_hours: regularHoursInput.optional(),
  special_hours: specialHoursInput.optional(),
});

/**
 * The Location fields to send and the matching updateMask.
 *
 * Google refuses a mask narrower than `phoneNumbers` ("primary or additional
 * phone numbers cannot be updated independently"), so a new main phone goes
 * with the listing's other numbers (`additionalPhones`), which stay as they are.
 */
export function buildListingPatch(
  input: z.infer<typeof listingEditInput>,
  additionalPhones: readonly string[] = [],
): { body: Record<string, unknown>; mask: string[] } {
  const body: Record<string, unknown> = {};
  const mask: string[] = [];
  if (input.description !== undefined) {
    const description = input.description.trim();
    if (description.length > DESCRIPTION_MAX) {
      throw new Error(`The description is ${description.length} characters; Google takes up to ${DESCRIPTION_MAX}.`);
    }
    body.profile = { description };
    mask.push("profile.description");
  }
  if (input.primary_phone !== undefined) {
    body.phoneNumbers = {
      primaryPhone: input.primary_phone.trim(),
      ...(additionalPhones.length > 0 ? { additionalPhones: [...additionalPhones] } : {}),
    };
    mask.push("phoneNumbers");
  }
  if (input.website !== undefined) {
    body.websiteUri = httpsUrl(input.website, "website");
    mask.push("websiteUri");
  }
  if (input.regular_hours !== undefined) {
    body.regularHours = {
      periods: input.regular_hours.map((row) => {
        const openTime = parseTime(row.open);
        const closeTime = parseTime(row.close);
        const runsPastMidnight = minutesOf(row.close) <= minutesOf(row.open) && row.close !== "24:00";
        return { openDay: row.day, openTime, closeDay: runsPastMidnight ? nextDay(row.day) : row.day, closeTime };
      }),
    };
    mask.push("regularHours");
  }
  if (input.special_hours !== undefined) {
    body.specialHours = {
      specialHourPeriods: input.special_hours.map((row) => {
        const startDate = parseDate(row.date);
        if (row.closed) return { startDate, closed: true };
        if (!row.open || !row.close) throw new Error(`${row.date}: give open and close, or closed: true.`);
        return { startDate, openTime: parseTime(row.open), endDate: startDate, closeTime: parseTime(row.close), closed: false };
      }),
    };
    mask.push("specialHours");
  }
  if (mask.length === 0) throw new Error("Nothing to change: give description, primary_phone, website, regular_hours or special_hours.");
  return { body, mask };
}

function minutesOf(value: string): number {
  const time = parseTime(value);
  return (time.hours ?? 0) * 60 + (time.minutes ?? 0);
}

function nextDay(day: Day): Day {
  return DAYS[(DAYS.indexOf(day) + 1) % DAYS.length]!;
}

const listingSchema = z.object({
  title: z.string().nullable(),
  description: z.string().nullable(),
  primary_phone: z.string().nullable(),
  additional_phones: z.array(z.string()),
  website: z.string().nullable(),
  regular_hours: z.array(
    z.object({ day: z.string(), open: z.string(), close: z.string(), close_day: z.string().optional() }),
  ),
  special_hours: z.array(
    z.object({ date: z.string(), closed: z.boolean(), open: z.string().optional(), close: z.string().optional() }),
  ),
  open_status: z.string().nullable(),
  has_pending_edits: z.boolean(),
  has_google_updated: z.boolean(),
  can_post: z.boolean().nullable(),
  maps_url: z.string().nullable(),
});

async function readListing(token: string, location: string): Promise<{ ok: true; listing: ListingView } | { ok: false; message: string }> {
  const res = await googleJson(token, `${BUSINESS_INFO_BASE}/${bareLocation(location)}?readMask=${LISTING_READ_MASK}`);
  if (res.status !== 200) return { ok: false, message: apiErrorMessage(res.status, res.json) };
  return { ok: true, listing: normalizeListing(res.json) };
}

export const gbpListingTool = createTool({
  id: GBP_LISTING_TOOL_ID,
  description:
    "Read a Google Business Profile location's details as last set by the business: name, description, phone, website, opening hours, special (holiday) hours and open status, plus whether Google is holding an edit for review and its Maps link. Read-only.",
  inputSchema: z.object({ location: locationInput }),
  outputSchema: z.object({ status, listing: listingSchema.nullable(), message: z.string() }),
  execute: async (input, context) => {
    const auth = await tokenFor(context);
    if (!auth.ok) return { listing: null, ...auth.fail };
    try {
      const read = await readListing(auth.token, input.location);
      if (!read.ok) return { status: "error" as const, listing: null, message: read.message };
      return {
        status: "ok" as const,
        listing: read.listing,
        message: read.listing.has_pending_edits
          ? "Google is still reviewing an earlier edit, so Maps and Search may show something different for now."
          : "These are the details as the business last set them.",
      };
    } catch (err) {
      return { status: "error" as const, listing: null, message: err instanceof Error ? err.message : String(err) };
    }
  },
});

function pick(listing: ListingView, mask: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const field of mask) {
    if (field === "profile.description") out.description = listing.description;
    if (field === "phoneNumbers") out.primary_phone = listing.primary_phone;
    if (field === "websiteUri") out.website = listing.website;
    if (field === "regularHours") out.regular_hours = listing.regular_hours;
    if (field === "specialHours") out.special_hours = listing.special_hours;
  }
  return out;
}

export const gbpUpdateListingTool = createTool({
  id: GBP_UPDATE_LISTING_TOOL_ID,
  description:
    "Change a Google Business Profile location's description, main phone, website, opening hours or special (holiday) hours. Previews by default: Google checks the edit without saving it and you get before → after to show the person. Call again with preview: false to save, only after they agree. Each field you send replaces the whole field. Google may review a saved edit before Maps and Search show it.",
  inputSchema: listingEditInput,
  outputSchema: z.object({
    status,
    saved: z.boolean(),
    before: z.record(z.string(), z.unknown()).nullable(),
    after: z.record(z.string(), z.unknown()).nullable(),
    message: z.string(),
  }),
  execute: async (input, context) => {
    const none = { saved: false, before: null, after: null };
    // A preview saves nothing, so anyone may ask for one; a save is a publish.
    const auth = await (input.preview === false ? publishTokenFor(context) : tokenFor(context));
    if (!auth.ok) return { ...none, ...auth.fail };
    let bare: string;
    try {
      bare = bareLocation(input.location);
      // Refuse an impossible edit before asking Google anything.
      buildListingPatch(input);
    } catch (err) {
      return { ...none, status: "error" as const, message: err instanceof Error ? err.message : String(err) };
    }
    const current = await readListing(auth.token, input.location);
    if (!current.ok) return { ...none, status: "error" as const, message: current.message };
    const patch = buildListingPatch(input, current.listing.additional_phones);
    const before = pick(current.listing, patch.mask);
    const afterView = normalizeListing({ ...patch.body, metadata: {} });
    const after = pick(afterView, patch.mask);
    const preview = input.preview !== false;
    const params = new URLSearchParams({ updateMask: patch.mask.join(",") });
    if (preview) params.set("validateOnly", "true");
    const res = await googleJson(auth.token, `${BUSINESS_INFO_BASE}/${bare}?${params.toString()}`, {
      method: "PATCH",
      body: patch.body,
    });
    if (res.status !== 200) {
      return { ...none, before, after, status: "error" as const, message: `Google refused the edit: ${apiErrorMessage(res.status, res.json)}` };
    }
    if (preview) {
      return {
        status: "ok" as const,
        saved: false,
        before,
        after,
        message: "Google accepts this edit; nothing is saved yet. Show the person before → after, and save with preview: false once they agree.",
      };
    }
    return {
      status: "ok" as const,
      saved: true,
      before,
      after: isRecord(res.json) ? pick(normalizeListing(res.json), patch.mask) : after,
      message: "Saved. Google may review the edit before Maps and Search show it (gbp_listing shows has_pending_edits).",
    };
  },
});

// --- photos -------------------------------------------------------------------

export const PHOTO_CATEGORIES = [
  "COVER",
  "PROFILE",
  "EXTERIOR",
  "INTERIOR",
  "PRODUCT",
  "AT_WORK",
  "FOOD_AND_DRINK",
  "MENU",
  "COMMON_AREA",
  "ROOMS",
  "TEAMS",
  "ADDITIONAL",
] as const;
const PHOTO_TYPES: Record<string, string> = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png" };
const PHOTO_MIN_BYTES = 10 * 1024;
const PHOTO_MAX_BYTES = 5 * 1024 * 1024;

const photoSchema = z.object({
  name: z.string().describe("Photo resource name; pass to gbp_delete to remove it."),
  category: z.string().nullable(),
  url: z.string().nullable(),
  thumbnail_url: z.string().nullable(),
  description: z.string().nullable(),
  create_time: z.string().nullable(),
});

export function normalizePhoto(raw: unknown): z.infer<typeof photoSchema> | null {
  if (!isRecord(raw) || typeof raw.name !== "string") return null;
  const str = (v: unknown) => (typeof v === "string" ? v : null);
  const association = isRecord(raw.locationAssociation) ? raw.locationAssociation : {};
  return {
    name: raw.name,
    category: str(association.category),
    url: str(raw.googleUrl),
    thumbnail_url: str(raw.thumbnailUrl),
    description: str(raw.description),
    create_time: str(raw.createTime),
  };
}

export const gbpPhotosTool = createTool({
  id: GBP_PHOTOS_TOOL_ID,
  description:
    "List a Google Business Profile location's photos the business added, with category, link and when added. Read-only.",
  inputSchema: z.object({
    location: locationInput,
    pageToken: z.string().optional().describe("Token from a previous call's next_page_token."),
  }),
  outputSchema: z.object({
    status,
    photos: z.array(photoSchema),
    total: z.number().nullable(),
    next_page_token: z.string().nullable(),
    message: z.string(),
  }),
  execute: async (input, context) => {
    const empty = { photos: [], total: null, next_page_token: null };
    const auth = await tokenFor(context);
    if (!auth.ok) return { ...empty, ...auth.fail };
    let location: string;
    try {
      location = accountLocation(input.location);
    } catch (err) {
      return { ...empty, status: "error" as const, message: err instanceof Error ? err.message : String(err) };
    }
    const params = new URLSearchParams({ pageSize: "50" });
    if (input.pageToken) params.set("pageToken", input.pageToken);
    const res = await googleJson(auth.token, `${REVIEWS_BASE}/${location}/media?${params.toString()}`);
    if (res.status !== 200) return { ...empty, status: "error" as const, message: apiErrorMessage(res.status, res.json) };
    const list = isRecord(res.json) && Array.isArray(res.json.mediaItems) ? res.json.mediaItems : [];
    const photos = list.map(normalizePhoto).filter((p): p is z.infer<typeof photoSchema> => p !== null);
    return {
      status: "ok" as const,
      photos,
      total: isRecord(res.json) && typeof res.json.totalMediaItemCount === "number" ? res.json.totalMediaItemCount : null,
      next_page_token: isRecord(res.json) && typeof res.json.nextPageToken === "string" ? res.json.nextPageToken : null,
      message: `Returned ${photos.length} photo(s).`,
    };
  },
});

function agentRoot(agentSlug: string): string {
  return join(loadEnv().root, "agents", agentSlug);
}

async function readPhoto(agentSlug: string, path: string): Promise<{ bytes: Buffer; mime: string }> {
  const mime = PHOTO_TYPES[extname(path).toLowerCase()];
  if (!mime) throw new Error(`\`${path}\` isn't a JPG or PNG, the photos Google Business Profile takes.`);
  const abs = resolveContainedWorkspacePath(agentRoot(agentSlug), path.trim());
  const info = await stat(abs).catch(() => null);
  if (!info?.isFile()) throw new Error(`No photo at \`${path}\`. Paths are relative to your workspace.`);
  if (info.size < PHOTO_MIN_BYTES) throw new Error(`\`${path}\` is under 10 KB; Google needs a larger photo.`);
  if (info.size > PHOTO_MAX_BYTES) {
    throw new Error(`\`${path}\` is ${(info.size / 1024 / 1024).toFixed(1)} MB; Google takes photos up to 5 MB.`);
  }
  return { bytes: await readFile(abs), mime };
}

export const gbpAddPhotoTool = createTool({
  id: GBP_ADD_PHOTO_TOOL_ID,
  description:
    "Add a photo to a Google Business Profile location, from a workspace path (such as a chat attachment's `raw:` path) or a public https address, in a category (COVER, PROFILE, EXTERIOR, INTERIOR, PRODUCT, FOOD_AND_DRINK, MENU, AT_WORK, TEAMS, ADDITIONAL, …). Public and immediate: get the person's go-ahead first. JPG or PNG, at least 250 px on the short side and 10 KB, up to 5 MB.",
  inputSchema: z.object({
    location: locationInput,
    path: z.string().optional().describe("Workspace-relative path to the photo."),
    url: z.string().optional().describe("Or a public https address of the photo."),
    category: z.enum(PHOTO_CATEGORIES).optional().describe("Where it shows on the profile; ADDITIONAL when left out."),
    description: z.string().optional(),
  }),
  outputSchema: z.object({ status, photo: photoSchema.nullable(), message: z.string() }),
  execute: async (input, context) => {
    const auth = await publishTokenFor(context);
    if (!auth.ok) return { photo: null, ...auth.fail };
    const fail = (message: string) => ({ status: "error" as const, photo: null, message });
    if (Boolean(input.path) === Boolean(input.url)) return fail("Give either `path` or `url`, one photo.");
    let location: string;
    try {
      location = accountLocation(input.location);
    } catch (err) {
      return fail(err instanceof Error ? err.message : String(err));
    }
    const body: Record<string, unknown> = {
      mediaFormat: "PHOTO",
      locationAssociation: { category: input.category ?? "ADDITIONAL" },
      ...(input.description ? { description: input.description } : {}),
    };
    if (input.url) {
      try {
        body.sourceUrl = httpsUrl(input.url, "url");
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    } else {
      const agentSlug = scopeFromContext(context).agentSlug;
      if (!agentSlug) return fail("No agent workspace to read the photo from; give a public https `url` instead.");
      let photo: { bytes: Buffer; mime: string };
      try {
        photo = await readPhoto(agentSlug, input.path!);
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
      // Bytes go up in two steps: a data reference, then the upload to it.
      const started = await googleJson(auth.token, `${REVIEWS_BASE}/${location}/media:startUpload`, { method: "POST", body: {} });
      const resourceName =
        started.status === 200 && isRecord(started.json) && typeof started.json.resourceName === "string"
          ? started.json.resourceName
          : null;
      if (!resourceName) return fail(`Google didn't start the upload: ${apiErrorMessage(started.status, started.json)}`);
      const uploaded = await fetch(`${UPLOAD_BASE}/${resourceName}?upload_type=media`, {
        method: "POST",
        headers: { Authorization: `Bearer ${auth.token}`, "Content-Type": photo.mime },
        body: new Uint8Array(photo.bytes),
      });
      if (!uploaded.ok) {
        const json = await uploaded.json().catch(() => null);
        return fail(`The upload failed: ${apiErrorMessage(uploaded.status, json)}`);
      }
      body.dataRef = { resourceName };
    }
    const res = await googleJson(auth.token, `${REVIEWS_BASE}/${location}/media`, { method: "POST", body });
    if (res.status !== 200) return fail(apiErrorMessage(res.status, res.json));
    return { status: "ok" as const, photo: normalizePhoto(res.json), message: "The photo is on the profile." };
  },
});

// --- deleting -----------------------------------------------------------------

export const gbpDeleteTool = createTool({
  id: GBP_DELETE_TOOL_ID,
  description:
    "Remove the business's reply to a review (pass the review's name), a post, or a photo, by the `name` gbp_list_reviews, gbp_posts or gbp_photos returned. Can't be undone: get the person's go-ahead first.",
  inputSchema: z.object({
    name: z.string().describe("A review name (removes the reply), a post name, or a photo name."),
  }),
  outputSchema: z.object({ status, removed: z.enum(["reply", "post", "photo"]).nullable(), message: z.string() }),
  execute: async (input, context) => {
    const auth = await publishTokenFor(context);
    if (!auth.ok) return { removed: null, ...auth.fail };
    let target: DeleteTarget;
    try {
      target = deleteTarget(input.name);
    } catch (err) {
      return { status: "error" as const, removed: null, message: err instanceof Error ? err.message : String(err) };
    }
    const res = await googleJson(auth.token, target.url, { method: "DELETE" });
    if (res.status !== 200 && res.status !== 204) {
      return { status: "error" as const, removed: null, message: apiErrorMessage(res.status, res.json) };
    }
    const what = target.kind === "reply" ? "The reply" : target.kind === "post" ? "The post" : "The photo";
    return { status: "ok" as const, removed: target.kind, message: `${what} is removed.` };
  },
});

