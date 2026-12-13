/**
 * Google Analytics (GA4 Data API + Admin API) and Search Console API helpers
 * for the `google_analytics_*` and `search_console_*` tools — the
 * `google-analytics` connection lane (docs/integrations/google-analytics.md).
 *
 * Everything here is pure: building Google's request bodies, shaping its rows
 * into plain objects, and turning its errors into words the agent can act on,
 * so the tests need no network. The tools themselves (tools/google-analytics.ts)
 * fetch the agent's token from the control plane per call and call Google
 * directly with it.
 *
 * Read-only on purpose: the lane asks for `analytics.readonly` and
 * `webmasters.readonly` only. No property settings, no sitemap submits, and no
 * "request indexing" (the API has none; it stays a button in Search Console).
 *
 * Quota is the agent computer's own Google Cloud project's, counted per GA4
 * property (a standard property gives one project about 14,000 tokens an hour)
 * and per Search Console site (URL inspection: 2,000 a day per site).
 */

import { isRecord, truncate } from "./common.js";
import { enableApisUrlFrom, MULTIPLE_GOOGLE_APPS, ownAppSavedMessage } from "./google-own-app-hint.js";

export const GA_ADMIN_BASE = "https://analyticsadmin.googleapis.com/v1beta";
export const GA_DATA_BASE = "https://analyticsdata.googleapis.com/v1beta";
export const SEARCH_CONSOLE_BASE = "https://searchconsole.googleapis.com";

/** The connection lane these tools ride. */
export const GOOGLE_ANALYTICS_LANE = "google-analytics";

/** Which half of the connection a call needs: each is its own consent box. */
export type GoogleApiKind = "analytics" | "searchConsole";

export type GoogleFailure = { status: "needs_auth" | "error"; message: string };

/** Rows the tools hand back per call: enough to read, bounded for the model. */
export const MAX_ROWS_PER_CALL = 1000;

const CARD = "`request_connection` (lane 'google-analytics')";

// --- connecting ---------------------------------------------------------------------

const NEEDS_CONNECTION = `This agent has no Google Analytics & Search Console connection yet. Show the connect card with ${CARD} and end your turn; the user's next message confirms the connection.`;
const NEEDS_RECONNECT = `This agent's Google Analytics & Search Console connection needs to be reconnected. Show the connect card with ${CARD} and end your turn.`;
const NEEDS_APP_FIRST =
  " This agent computer has no Google Cloud project yet, so connecting starts with setting one up in Google Cloud, a first-time setup: walk the person through it one step per message with the `google-app-setup` skill, which says when to show the card.";
const LANE_APIS = "the Google Analytics Admin API, the Google Analytics Data API and the Google Search Console API";
const ENABLE_LANE_APIS =
  "https://console.cloud.google.com/flows/enableapi?apiid=analyticsadmin.googleapis.com,analyticsdata.googleapis.com,searchconsole.googleapis.com";

/**
 * What a `needs_auth` tells the agent. The control plane says whether the
 * agent computer has its own Google Cloud project yet (`googleApp`); without one
 * the agent walks the person through setting it up, with one it shows the card
 * along with the link that turns the three APIs on in that project.
 */
export function googleAnalyticsNeedsAuthMessage(code: "not_connected" | "reconnect", body: unknown): string {
  const base = code === "reconnect" ? NEEDS_RECONNECT : NEEDS_CONNECTION;
  const app = isRecord(body) ? body.googleApp : undefined;
  if (app === "multiple") return base + MULTIPLE_GOOGLE_APPS;
  if (app === "missing") return base + NEEDS_APP_FIRST;
  if (app === "saved") return base + ownAppSavedMessage(LANE_APIS, enableApisUrlFrom(body, ENABLE_LANE_APIS));
  return base;
}

/**
 * The person left one of the two permissions unticked on Google's consent
 * screen (Google lets them). The tools check before calling Google.
 */
export function scopeUntickedMessage(api: GoogleApiKind): string {
  const which = api === "analytics" ? "Google Analytics" : "Search Console";
  return `When this agent was connected, the ${which} permission was left unticked on Google's consent screen, so it can't read ${which}. Show the card with ${CARD} so the person reconnects, and ask them to keep both boxes ticked (Google Analytics and Search Console). Then end your turn.`;
}

// --- ids, dates, sites ---------------------------------------------------------------

/** `123456789` / `properties/123456789` → `123456789`; null when not a GA4 property id. */
export function normalizePropertyId(raw: string): string | null {
  const id = raw.trim().replace(/^properties\//, "");
  return /^\d{1,20}$/.test(id) ? id : null;
}

/** Why a property id was refused, naming the usual mix-ups. */
export function propertyIdProblem(raw: string): string {
  const value = raw.trim();
  if (/^G-[A-Z0-9]+$/i.test(value)) {
    return `\`${value}\` is a measurement id (a web stream's tag), not a property id. Use the numeric property id from google_analytics_properties.`;
  }
  if (/^UA-/i.test(value)) {
    return `\`${value}\` is a Universal Analytics id; Google shut Universal Analytics down. Use a GA4 property id from google_analytics_properties.`;
  }
  return `\`${value}\` isn't a GA4 property id (digits, like 123456789). Use google_analytics_properties to find it.`;
}

const GA_DATE_RE = /^(\d{4}-\d{2}-\d{2}|today|yesterday|\d{1,4}daysAgo)$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A calendar day in Pacific time, `offsetDays` from today. Search Console
 * keeps its dates in Pacific time.
 */
export function pacificIsoDay(offsetDays: number, now: Date = new Date()): string {
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  const day = new Date(`${today}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + offsetDays);
  return day.toISOString().slice(0, 10);
}

/** A Search Console property: a URL-prefix property's full URL, or `sc-domain:example.com`. */
export function siteUrlProblem(raw: string): string | null {
  const value = raw.trim();
  if (/^https?:\/\/\S+$/i.test(value) || /^sc-domain:[^\s/]+$/i.test(value)) return null;
  return `\`${raw}\` isn't a Search Console site. Use it exactly as search_console_sites lists it: a URL-prefix property is the full URL with its trailing slash (https://www.example.com/), a domain property is sc-domain:example.com.`;
}

// --- GA4 reports ---------------------------------------------------------------------

export type MatchKind = "exact" | "contains" | "begins_with" | "ends_with" | "full_regexp" | "partial_regexp" | "in_list";
export type MetricOp = "equal" | "less_than" | "less_than_or_equal" | "greater_than" | "greater_than_or_equal";

export type DateRangeInput = { start_date: string; end_date: string; name?: string | null };
export type DimensionFilterInput = {
  field: string;
  match?: MatchKind | null;
  value?: string | null;
  values?: string[] | null;
  case_sensitive?: boolean | null;
  not?: boolean | null;
};
export type MetricFilterInput = { field: string; op: MetricOp; value: number; not?: boolean | null };
export type OrderInput = { field: string; desc?: boolean | null };

export type ReportInput = {
  date_ranges?: DateRangeInput[] | null;
  dimensions?: string[] | null;
  metrics: string[];
  dimension_filter?: DimensionFilterInput[] | null;
  metric_filter?: MetricFilterInput[] | null;
  order_by?: OrderInput[] | null;
  limit?: number | null;
  offset?: number | null;
  keep_empty_rows?: boolean | null;
};

const MATCH_TYPES: Record<Exclude<MatchKind, "in_list">, string> = {
  exact: "EXACT",
  contains: "CONTAINS",
  begins_with: "BEGINS_WITH",
  ends_with: "ENDS_WITH",
  full_regexp: "FULL_REGEXP",
  partial_regexp: "PARTIAL_REGEXP",
};

const METRIC_OPS: Record<MetricOp, string> = {
  equal: "EQUAL",
  less_than: "LESS_THAN",
  less_than_or_equal: "LESS_THAN_OR_EQUAL",
  greater_than: "GREATER_THAN",
  greater_than_or_equal: "GREATER_THAN_OR_EQUAL",
};

type Built = { ok: true; body: Record<string, unknown> } | { ok: false; message: string };

function cleanNames(list: readonly string[] | null | undefined): string[] {
  return [...new Set((list ?? []).map((name) => name.trim()).filter(Boolean))];
}

/** Several filters AND-ed into Google's FilterExpression; one stays bare. */
function andGroup(expressions: Record<string, unknown>[]): Record<string, unknown> | undefined {
  if (expressions.length === 0) return undefined;
  if (expressions.length === 1) return expressions[0];
  return { andGroup: { expressions } };
}

/** The simple dimension filters as Google's FilterExpression, or why one can't be. */
export function dimensionFilterExpression(
  filters: readonly DimensionFilterInput[] | null | undefined,
): { ok: true; expression: Record<string, unknown> | undefined } | { ok: false; message: string } {
  const expressions: Record<string, unknown>[] = [];
  for (const filter of filters ?? []) {
    const field = filter.field?.trim();
    if (!field) return { ok: false, message: "Every dimension_filter needs a `field`." };
    const match = filter.match ?? "exact";
    const caseSensitive = filter.case_sensitive === true;
    let inner: Record<string, unknown>;
    if (match === "in_list") {
      const values = (filter.values ?? (filter.value != null ? [filter.value] : [])).filter((v) => v !== "");
      if (values.length === 0) return { ok: false, message: `The in_list filter on \`${field}\` needs \`values\`.` };
      inner = { fieldName: field, inListFilter: { values, caseSensitive } };
    } else {
      if (filter.value == null || filter.value === "") {
        return { ok: false, message: `The ${match} filter on \`${field}\` needs a \`value\`.` };
      }
      inner = { fieldName: field, stringFilter: { matchType: MATCH_TYPES[match], value: filter.value, caseSensitive } };
    }
    const expression = { filter: inner };
    expressions.push(filter.not ? { notExpression: expression } : expression);
  }
  return { ok: true, expression: andGroup(expressions) };
}

function metricFilterExpression(
  filters: readonly MetricFilterInput[] | null | undefined,
): { ok: true; expression: Record<string, unknown> | undefined } | { ok: false; message: string } {
  const expressions: Record<string, unknown>[] = [];
  for (const filter of filters ?? []) {
    const field = filter.field?.trim();
    if (!field) return { ok: false, message: "Every metric_filter needs a `field`." };
    if (!Number.isFinite(filter.value)) return { ok: false, message: `The metric_filter on \`${field}\` needs a number.` };
    const expression = {
      filter: { fieldName: field, numericFilter: { operation: METRIC_OPS[filter.op], value: { doubleValue: filter.value } } },
    };
    expressions.push(filter.not ? { notExpression: expression } : expression);
  }
  return { ok: true, expression: andGroup(expressions) };
}

/** The default report window: the 28 days ending yesterday (today is still filling in). */
export const DEFAULT_DATE_RANGE = { startDate: "28daysAgo", endDate: "yesterday" } as const;

/** Google's runReport body from the tool's input, or why it can't be built. */
export function buildRunReportBody(input: ReportInput): Built {
  const metrics = cleanNames(input.metrics);
  const dimensions = cleanNames(input.dimensions);
  if (metrics.length === 0) return { ok: false, message: "Give at least one metric, e.g. sessions or activeUsers." };
  if (metrics.length > 10) return { ok: false, message: "A report takes at most 10 metrics." };
  if (dimensions.length > 9) return { ok: false, message: "A report takes at most 9 dimensions." };

  const ranges = input.date_ranges?.length ? input.date_ranges : null;
  if (ranges && ranges.length > 4) return { ok: false, message: "A report takes at most 4 date ranges." };
  const dateRanges = ranges
    ? ranges.map((range) => ({
        startDate: range.start_date.trim(),
        endDate: range.end_date.trim(),
        ...(range.name?.trim() ? { name: range.name.trim() } : {}),
      }))
    : [{ ...DEFAULT_DATE_RANGE }];
  for (const range of dateRanges) {
    if (!GA_DATE_RE.test(range.startDate) || !GA_DATE_RE.test(range.endDate)) {
      return {
        ok: false,
        message: `Dates must be YYYY-MM-DD, today, yesterday or NdaysAgo (got ${range.startDate} → ${range.endDate}).`,
      };
    }
    if (ISO_DATE_RE.test(range.startDate) && ISO_DATE_RE.test(range.endDate) && range.startDate > range.endDate) {
      return { ok: false, message: `A date range starts after it ends (${range.startDate} → ${range.endDate}).` };
    }
  }

  const dimensionFilter = dimensionFilterExpression(input.dimension_filter);
  if (!dimensionFilter.ok) return dimensionFilter;
  const metricFilter = metricFilterExpression(input.metric_filter);
  if (!metricFilter.ok) return metricFilter;

  const orderBys: Record<string, unknown>[] = [];
  for (const order of input.order_by ?? []) {
    const field = order.field?.trim();
    if (!field) continue;
    if (metrics.includes(field)) orderBys.push({ metric: { metricName: field }, desc: order.desc === true });
    else if (dimensions.includes(field)) orderBys.push({ dimension: { dimensionName: field }, desc: order.desc === true });
    else return { ok: false, message: `order_by \`${field}\` must be one of the report's dimensions or metrics.` };
  }

  const limit = Math.min(Math.max(Math.floor(input.limit ?? 100), 1), MAX_ROWS_PER_CALL);
  const offset = Math.max(Math.floor(input.offset ?? 0), 0);
  return {
    ok: true,
    body: {
      dateRanges,
      ...(dimensions.length ? { dimensions: dimensions.map((name) => ({ name })) } : {}),
      metrics: metrics.map((name) => ({ name })),
      ...(dimensionFilter.expression ? { dimensionFilter: dimensionFilter.expression } : {}),
      ...(metricFilter.expression ? { metricFilter: metricFilter.expression } : {}),
      ...(orderBys.length ? { orderBys } : {}),
      limit,
      ...(offset ? { offset } : {}),
      ...(input.keep_empty_rows ? { keepEmptyRows: true } : {}),
      metricAggregations: ["TOTAL"],
      returnPropertyQuota: true,
    },
  };
}

export type RealtimeInput = {
  dimensions?: string[] | null;
  metrics?: string[] | null;
  minute_ranges?: { start_minutes_ago: number; end_minutes_ago?: number | null; name?: string | null }[] | null;
  dimension_filter?: DimensionFilterInput[] | null;
  limit?: number | null;
};

/** Google's runRealtimeReport body (Google's default window: the last 30 minutes). */
export function buildRealtimeBody(input: RealtimeInput): Built {
  const metrics = cleanNames(input.metrics?.length ? input.metrics : ["activeUsers"]);
  const dimensions = cleanNames(input.dimensions);
  if (metrics.length > 10) return { ok: false, message: "A realtime report takes at most 10 metrics." };
  if (dimensions.length > 9) return { ok: false, message: "A realtime report takes at most 9 dimensions." };
  if ((input.minute_ranges?.length ?? 0) > 2) return { ok: false, message: "A realtime report takes at most 2 minute ranges." };
  const minuteRanges = (input.minute_ranges ?? []).map((range) => ({
    startMinutesAgo: Math.max(Math.floor(range.start_minutes_ago), 0),
    endMinutesAgo: Math.max(Math.floor(range.end_minutes_ago ?? 0), 0),
    ...(range.name?.trim() ? { name: range.name.trim() } : {}),
  }));
  const dimensionFilter = dimensionFilterExpression(input.dimension_filter);
  if (!dimensionFilter.ok) return dimensionFilter;
  return {
    ok: true,
    body: {
      ...(dimensions.length ? { dimensions: dimensions.map((name) => ({ name })) } : {}),
      metrics: metrics.map((name) => ({ name })),
      ...(minuteRanges.length ? { minuteRanges } : {}),
      ...(dimensionFilter.expression ? { dimensionFilter: dimensionFilter.expression } : {}),
      limit: Math.min(Math.max(Math.floor(input.limit ?? 50), 1), MAX_ROWS_PER_CALL),
      metricAggregations: ["TOTAL"],
      returnPropertyQuota: true,
    },
  };
}

type Header = { name: string; type?: string };

function headers(value: unknown): Header[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) =>
    isRecord(entry) && typeof entry.name === "string"
      ? [{ name: entry.name, ...(typeof entry.type === "string" ? { type: entry.type } : {}) }]
      : [],
  );
}

function cellValues(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((cell) => (isRecord(cell) && typeof cell.value === "string" ? cell.value : ""));
}

/** A metric cell as a number when it is one (Google sends every value as a string). */
function metricValue(raw: string): number | string {
  if (raw === "") return raw;
  const n = Number(raw);
  return Number.isFinite(n) ? n : raw;
}

export type ShapedReport = {
  dimensions: string[];
  metrics: { name: string; type: string | null }[];
  rows: Record<string, string | number>[];
  totals: Record<string, string | number>[];
  rowCount: number;
  returned: number;
  truncated: boolean;
  metadata: {
    currencyCode: string | null;
    timeZone: string | null;
    subjectToThresholding: boolean;
    dataLossFromOtherRow: boolean;
    sampled: boolean;
    samplingNote: string | null;
  };
  quota: Record<string, number> | null;
};

function shapeRows(rows: unknown, dims: Header[], mets: Header[]): Record<string, string | number>[] {
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((row) => {
    if (!isRecord(row)) return [];
    const dimValues = cellValues(row.dimensionValues);
    const metValues = cellValues(row.metricValues);
    const out: Record<string, string | number> = {};
    dims.forEach((header, i) => {
      out[header.name] = dimValues[i] ?? "";
    });
    mets.forEach((header, i) => {
      out[header.name] = metricValue(metValues[i] ?? "");
    });
    return [out];
  });
}

/** What is left of the property's quota after this call, by bucket. */
export function propertyQuotaRemaining(quota: unknown): Record<string, number> | null {
  if (!isRecord(quota)) return null;
  const out: Record<string, number> = {};
  for (const key of ["tokensPerDay", "tokensPerHour", "tokensPerProjectPerHour"]) {
    const bucket = quota[key];
    if (isRecord(bucket) && typeof bucket.remaining === "number") out[key] = bucket.remaining;
  }
  return Object.keys(out).length ? out : null;
}

/**
 * Google's runReport / runRealtimeReport answer as plain rows keyed by field
 * name. `offset` is the report's own (rows skipped before this page), so
 * `truncated` says whether more rows wait past this page.
 */
export function shapeReport(response: unknown, offset = 0): ShapedReport {
  const body = isRecord(response) ? response : {};
  const dims = headers(body.dimensionHeaders);
  const mets = headers(body.metricHeaders);
  const rows = shapeRows(body.rows, dims, mets);
  // Totals come back as rows whose dimensions read RESERVED_TOTAL; keep only
  // the dateRange column (several ranges ⇒ one total each) and the metrics.
  const totals = shapeRows(body.totals, dims, mets).map((row) => {
    const out: Record<string, string | number> = {};
    if (typeof row.dateRange === "string") out.dateRange = row.dateRange;
    for (const metric of mets) out[metric.name] = row[metric.name] ?? "";
    return out;
  });
  const rowCount = typeof body.rowCount === "number" ? body.rowCount : rows.length;
  const meta = isRecord(body.metadata) ? body.metadata : {};
  const sampling = Array.isArray(meta.samplingMetadatas) ? meta.samplingMetadatas.filter(isRecord) : [];
  const samplingNote = sampling.length
    ? sampling
        .map((entry) => {
          const read = Number(entry.samplesReadCount ?? 0);
          const space = Number(entry.samplingSpaceSize ?? 0);
          return space > 0 ? `${Math.round((read / space) * 100)}% of events read` : "sampled";
        })
        .join("; ")
    : null;
  return {
    dimensions: dims.map((header) => header.name),
    metrics: mets.map((header) => ({ name: header.name, type: header.type ?? null })),
    rows,
    totals,
    rowCount,
    returned: rows.length,
    truncated: rowCount > offset + rows.length,
    metadata: {
      currencyCode: typeof meta.currencyCode === "string" ? meta.currencyCode : null,
      timeZone: typeof meta.timeZone === "string" ? meta.timeZone : null,
      subjectToThresholding: meta.subjectToThresholding === true,
      dataLossFromOtherRow: meta.dataLossFromOtherRow === true,
      sampled: sampling.length > 0,
      samplingNote,
    },
    quota: propertyQuotaRemaining(body.propertyQuota),
  };
}

// --- GA4 field metadata --------------------------------------------------------------

export type FieldEntry = {
  api_name: string;
  ui_name: string;
  category: string | null;
  description: string;
  custom: boolean;
  type?: string | null;
};

function fieldEntries(list: unknown, withType: boolean): FieldEntry[] {
  if (!Array.isArray(list)) return [];
  return list.flatMap((entry) => {
    if (!isRecord(entry) || typeof entry.apiName !== "string") return [];
    return [
      {
        api_name: entry.apiName,
        ui_name: typeof entry.uiName === "string" ? entry.uiName : entry.apiName,
        category: typeof entry.category === "string" ? entry.category : null,
        description: truncate(typeof entry.description === "string" ? entry.description : "", 200),
        custom: entry.customDefinition === true,
        ...(withType ? { type: typeof entry.type === "string" ? entry.type : null } : {}),
      },
    ];
  });
}

/** Fields matching every word of `search` (any of name, label, category, description). */
export function searchFields(
  metadata: unknown,
  search: string | null | undefined,
  kind: "dimensions" | "metrics" | "both",
  limit: number,
): { dimensions: FieldEntry[]; metrics: FieldEntry[]; matched: { dimensions: number; metrics: number } } {
  const body = isRecord(metadata) ? metadata : {};
  const words = (search ?? "")
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  const matches = (field: FieldEntry) => {
    if (!words.length) return true;
    const hay = `${field.api_name} ${field.ui_name} ${field.category ?? ""} ${field.description}`.toLowerCase();
    return words.every((word) => hay.includes(word));
  };
  const dims = kind === "metrics" ? [] : fieldEntries(body.dimensions, false).filter(matches);
  const mets = kind === "dimensions" ? [] : fieldEntries(body.metrics, true).filter(matches);
  const dimLimit = kind === "both" ? Math.ceil(limit / 2) : limit;
  const metLimit = kind === "both" ? limit - Math.min(dimLimit, dims.length) : limit;
  return {
    dimensions: dims.slice(0, dimLimit),
    metrics: mets.slice(0, metLimit),
    matched: { dimensions: dims.length, metrics: mets.length },
  };
}

// --- Search Console ------------------------------------------------------------------

export type SearchDimension = "query" | "page" | "country" | "device" | "date" | "searchAppearance";
export type SearchOperator = "equals" | "notEquals" | "contains" | "notContains" | "includingRegex" | "excludingRegex";

export type SearchPerformanceInput = {
  start_date?: string | null;
  end_date?: string | null;
  dimensions?: SearchDimension[] | null;
  type?: "web" | "image" | "video" | "news" | "discover" | "googleNews" | null;
  filters?: { dimension: Exclude<SearchDimension, "date">; operator?: SearchOperator | null; expression: string }[] | null;
  aggregation_type?: "auto" | "byPage" | "byProperty" | null;
  data_state?: "final" | "all" | null;
  row_limit?: number | null;
  start_row?: number | null;
};

/** Google's searchAnalytics.query body, defaulting to the 28 days ending 3 days ago (Pacific time). */
export function buildSearchAnalyticsBody(
  input: SearchPerformanceInput,
  now: Date = new Date(),
): ({ ok: true; body: Record<string, unknown>; startDate: string; endDate: string; rowLimit: number }) | { ok: false; message: string } {
  const endDate = input.end_date?.trim() || pacificIsoDay(-3, now);
  const startDate = input.start_date?.trim() || (() => {
    const end = new Date(`${endDate}T00:00:00Z`);
    end.setUTCDate(end.getUTCDate() - 27);
    return Number.isNaN(end.getTime()) ? "" : end.toISOString().slice(0, 10);
  })();
  if (!ISO_DATE_RE.test(startDate) || !ISO_DATE_RE.test(endDate)) {
    return { ok: false, message: "Search Console dates must be YYYY-MM-DD." };
  }
  if (startDate > endDate) return { ok: false, message: `start_date ${startDate} is after end_date ${endDate}.` };
  const dimensions = [...new Set(input.dimensions ?? [])];
  const filters = (input.filters ?? []).map((filter) => ({
    dimension: filter.dimension,
    operator: filter.operator ?? "equals",
    expression: filter.expression,
  }));
  const rowLimit = Math.min(Math.max(Math.floor(input.row_limit ?? 100), 1), MAX_ROWS_PER_CALL);
  const startRow = Math.max(Math.floor(input.start_row ?? 0), 0);
  return {
    ok: true,
    startDate,
    endDate,
    rowLimit,
    body: {
      startDate,
      endDate,
      ...(dimensions.length ? { dimensions } : {}),
      type: input.type ?? "web",
      ...(filters.length ? { dimensionFilterGroups: [{ groupType: "and", filters }] } : {}),
      ...(input.aggregation_type ? { aggregationType: input.aggregation_type } : {}),
      ...(input.data_state ? { dataState: input.data_state } : {}),
      rowLimit,
      ...(startRow ? { startRow } : {}),
    },
  };
}

/** The searchAnalytics.query path for one site (its URL encoded whole, `sc-domain:` included). */
export function searchAnalyticsUrl(siteUrl: string): string {
  return `${SEARCH_CONSOLE_BASE}/webmasters/v3/sites/${encodeURIComponent(siteUrl.trim())}/searchAnalytics/query`;
}

export function sitemapsUrl(siteUrl: string): string {
  return `${SEARCH_CONSOLE_BASE}/webmasters/v3/sites/${encodeURIComponent(siteUrl.trim())}/sitemaps`;
}

const round = (value: number, places: number) => {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
};

/** Search Console rows as objects: the requested dimensions, then the four numbers. */
export function shapeSearchRows(response: unknown, dimensions: readonly string[]): Record<string, string | number>[] {
  const rows = isRecord(response) && Array.isArray(response.rows) ? response.rows : [];
  return rows.flatMap((row) => {
    if (!isRecord(row)) return [];
    const keys = Array.isArray(row.keys) ? row.keys.map((key) => String(key)) : [];
    const out: Record<string, string | number> = {};
    dimensions.forEach((dimension, i) => {
      out[dimension] = keys[i] ?? "";
    });
    out.clicks = Number(row.clicks ?? 0);
    out.impressions = Number(row.impressions ?? 0);
    out.ctr_percent = round(Number(row.ctr ?? 0) * 100, 2);
    out.position = round(Number(row.position ?? 0), 1);
    return [out];
  });
}

// --- errors --------------------------------------------------------------------------

const API_NAMES: Record<string, string> = {
  "analyticsdata.googleapis.com": "Google Analytics Data API",
  "analyticsadmin.googleapis.com": "Google Analytics Admin API",
  "searchconsole.googleapis.com": "Google Search Console API",
};

type ErrorParts = {
  status: string | null;
  message: string;
  reasons: string[];
  service: string | null;
  activationUrl: string | null;
  consumer: string | null;
};

function errorParts(body: unknown): ErrorParts {
  const parts: ErrorParts = { status: null, message: "", reasons: [], service: null, activationUrl: null, consumer: null };
  const err = isRecord(body) && isRecord(body.error) ? body.error : null;
  if (!err) {
    parts.message = typeof body === "string" ? truncate(body, 300) : "";
    return parts;
  }
  parts.status = typeof err.status === "string" ? err.status : null;
  parts.message = typeof err.message === "string" ? err.message : "";
  for (const entry of Array.isArray(err.errors) ? err.errors : []) {
    if (isRecord(entry) && typeof entry.reason === "string") parts.reasons.push(entry.reason);
  }
  for (const detail of Array.isArray(err.details) ? err.details : []) {
    if (!isRecord(detail)) continue;
    if (typeof detail.reason === "string") parts.reasons.push(detail.reason);
    const meta = isRecord(detail.metadata) ? detail.metadata : null;
    if (meta) {
      if (typeof meta.service === "string") parts.service ??= meta.service;
      if (typeof meta.activationUrl === "string") parts.activationUrl ??= meta.activationUrl;
      if (typeof meta.consumer === "string") parts.consumer ??= meta.consumer;
    }
    for (const link of Array.isArray(detail.links) ? detail.links : []) {
      if (isRecord(link) && typeof link.url === "string" && /apis\/(api|library)\//.test(link.url)) {
        parts.activationUrl ??= link.url;
      }
    }
  }
  return parts;
}

/** The page that turns an API on: Google's own link when it gave one. */
function enableLink(parts: ErrorParts, fallbackService: string): string {
  if (parts.activationUrl) return parts.activationUrl;
  const service = parts.service ?? fallbackService;
  const project = parts.consumer?.match(/projects\/(\d+)/)?.[1];
  return `https://console.cloud.google.com/flows/enableapi?apiid=${service}${project ? `&project=${project}` : ""}`;
}

/**
 * Turn a Google error response into words the agent can act on. `service`
 * names the API the call went to (for the "turned off" link when Google gives
 * none).
 */
export function describeGoogleError(httpStatus: number, body: unknown, api: GoogleApiKind, service: string): GoogleFailure {
  const parts = errorParts(body);
  const said = parts.message ? ` (Google said: ${truncate(parts.message, 300)})` : "";
  const reasons = new Set(parts.reasons);
  const analytics = api === "analytics";

  if (httpStatus === 401 || parts.status === "UNAUTHENTICATED") {
    return {
      status: "needs_auth",
      message: `Google turned down this agent's sign-in: it expired or was revoked. Show the card with ${CARD} so the person reconnects, then end your turn.`,
    };
  }
  if (
    reasons.has("SERVICE_DISABLED") ||
    reasons.has("accessNotConfigured") ||
    /has not been used in project|it is disabled/i.test(parts.message)
  ) {
    const offService = parts.service ?? service;
    const name = API_NAMES[offService] ?? offService;
    return {
      status: "error",
      message: `The ${name} is turned off in this agent computer's Google Cloud project, so Google refused the call. Ask the person (someone who can change that project) to turn it on here: ${enableLink(parts, offService)} — the agent's Google Analytics & Search Console card shows the same link. It works a minute or two after they press Enable; then try again.`,
    };
  }
  if (reasons.has("ACCESS_TOKEN_SCOPE_INSUFFICIENT") || /insufficient authentication scopes/i.test(parts.message)) {
    return { status: "needs_auth", message: scopeUntickedMessage(api) };
  }
  if (
    httpStatus === 429 ||
    parts.status === "RESOURCE_EXHAUSTED" ||
    reasons.has("rateLimitExceeded") ||
    reasons.has("quotaExceeded") ||
    reasons.has("userRateLimitExceeded")
  ) {
    return {
      status: "error",
      message: analytics
        ? `Google Analytics' quota for this property is used up for now${said}. The hourly allowance comes back within the hour, the daily one at midnight in the property's time zone. Don't retry in a loop: tell the person, and run fewer, wider reports later.`
        : `Search Console's limit is reached for now${said}. Wait about 15 minutes before the next call, and ask for less (a shorter date range, fewer dimensions). URL inspection allows 2,000 a day per site. Don't retry in a loop.`,
    };
  }
  if (httpStatus === 403 || parts.status === "PERMISSION_DENIED" || reasons.has("forbidden")) {
    return {
      status: "error",
      message: analytics
        ? `The connected Google account can't open this Google Analytics property${said}. Check the id with google_analytics_properties. If it isn't listed, someone with admin rights on the property adds the account in Google Analytics → Admin → Property access management (Viewer is enough), or the person reconnects with an account that has access.`
        : `The connected Google account has no access to this Search Console property${said}. Check the exact site with search_console_sites (a domain property is sc-domain:example.com; a URL-prefix property is the full URL with its trailing slash). An owner adds the account in Search Console → Settings → Users and permissions; an unverified site has no data.`,
    };
  }
  if (httpStatus === 404 || parts.status === "NOT_FOUND") {
    return {
      status: "error",
      message: analytics
        ? `Google found no such property${said}. Use the numeric property id from google_analytics_properties (not the G-… measurement id).`
        : `Search Console found nothing there${said}. Use the site exactly as search_console_sites lists it.`,
    };
  }
  if (httpStatus === 400 || parts.status === "INVALID_ARGUMENT" || parts.status === "FAILED_PRECONDITION") {
    return {
      status: "error",
      message: analytics
        ? `Google rejected the request${said}. Check the field names with google_analytics_fields: GA4 takes the camelCase API names (sessionDefaultChannelGroup, not "Default channel group"), and some dimensions and metrics can't be combined. Fix it from Google's message; don't retry unchanged.`
        : `Search Console rejected the request${said}. Check the dates (YYYY-MM-DD), the dimension names and the site from search_console_sites. Fix it from Google's message; don't retry unchanged.`,
    };
  }
  if (httpStatus >= 500) {
    return { status: "error", message: `Google had a problem answering (HTTP ${httpStatus})${said}. Try once more in a minute.` };
  }
  return { status: "error", message: `Google answered HTTP ${httpStatus}${said}.` };
}
