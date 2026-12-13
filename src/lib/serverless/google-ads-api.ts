import "server-only";

import { googleAdsApiPageUrl, googleProjectNumber } from "@/lib/connections/google-own-app";

import {
  googleAdsDeveloperToken,
  mintGoogleAdsAccessToken,
  type GoogleAdsCredentialScope,
} from "./google-ads-oauth";

/**
 * Google Ads API calls the control plane makes ON BEHALF OF a tenant's agent
 * (`/api/runtime/google-ads/api`). The runtime never talks to
 * googleads.googleapis.com itself. Three reasons:
 *
 *  1. The credential stays here. The agent's refresh token and access tokens
 *     never reach the agent computer, where any shell command could read
 *     them; nor does the (now optional, still honoured) developer token.
 *  2. One place pins the API version and holds the limits on changes
 *     (google-ads-changes.ts): the agent computer cannot skip them.
 *  3. Error classification happens once: Google's error envelope is turned
 *     into the needs-reconnect / permission / bad-GAQL / access-level
 *     distinctions the tools and the specialist prompt key on.
 *
 * Since Google's 2026-09-09 developer-token sunset the API access level
 * (Test / Explorer / Basic / Standard) and the daily operation budget belong
 * to the Google Cloud project that owns the OAuth client. Since 2026-11-25
 * that is each agent computer's own Google app's project (google-ads-oauth.ts),
 * so each agent computer has its own budget (Explorer: 2,880 production
 * operations a day; one GAQL search or one changed item is one operation,
 * paging is free).
 *
 * Reads: `listAccessibleCustomers`, GAQL `search`, and field metadata — the
 * same three the official `google-ads-mcp` server exposes. Changes: a short
 * list of them, previewed then applied, in google-ads-changes.ts.
 */

/**
 * Pinned API version. Google ships a new major quarterly and sunsets each
 * ~12 months after release (v22 → 2026-10-07, v23 → ~2027-02), so this needs
 * a bump about twice a year; watch
 * https://developers.google.com/google-ads/api/docs/sunset-dates.
 */
export const GOOGLE_ADS_API_VERSION = "v25";
export const GOOGLE_ADS_API_BASE = `https://googleads.googleapis.com/${GOOGLE_ADS_API_VERSION}`;
const API_BASE = GOOGLE_ADS_API_BASE;

/** Google rejects GAQL beyond this; cap before it does. */
const MAX_QUERY_CHARS = 20_000;

export type GoogleAdsErrorCode =
  /** No connection row at all for this agent (HTTP 404 from the mint). */
  | "not_connected"
  /** The refresh token is gone or revoked; the card has to be redone. */
  | "reconnect"
  /**
   * The Google project is the problem: Google rejected the agent computer's
   * Google app's project (Test access only, which reaches test accounts;
   * an unapproved project) or the optional developer token.
   */
  | "not_configured"
  /** Google rejected the request itself — almost always the GAQL. */
  | "bad_request"
  /** The connected account cannot see this customer (or needs a manager id). */
  | "permission"
  /** Anything else from Google: quota, 5xx, network. */
  | "upstream"
  /** A change the review refused (google-ads-changes.ts): nothing was changed. */
  | "refused"
  /** An apply whose set or account differs from its preview: nothing was changed. */
  | "preview_mismatch"
  /** A change asked for where none may be made (no agent connection, no person behind the turn). */
  | "not_allowed";

export type GoogleAdsApiResult<T> =
  | { ok: true; data: T }
  | {
      ok: false;
      code: GoogleAdsErrorCode;
      /** One line for the agent/user. */
      error: string;
      /** Google's own per-error lines (`family.CODE: message`), when it sent any. */
      googleErrors: string[];
      /** HTTP status Google returned, when the failure was Google's. */
      upstreamStatus?: number;
    };

/**
 * A customer id as Google wants it on the wire: 10 digits, no dashes, no
 * `customers/` prefix. Returns null for anything else (people paste ids with
 * dashes; the UI shows them that way).
 */
export function normalizeGoogleAdsCustomerId(raw: string): string | null {
  const digits = raw.trim().replace(/^customers\//, "").replace(/-/g, "");
  return /^\d{10}$/.test(digits) ? digits : null;
}

type Headers = Record<string, string>;

/** The headers a call needs, and the client whose project answers for it. */
export type GoogleAdsAuth = { headers: Headers; clientId: string };

/** Mint the agent's token and build a call's headers (`login-customer-id` when reached through a manager). */
export async function authHeaders(
  tenantId: string,
  scope: GoogleAdsCredentialScope,
  loginCustomerId: string | null,
): Promise<GoogleAdsApiResult<GoogleAdsAuth>> {
  const minted = await mintGoogleAdsAccessToken(tenantId, scope);
  if (!minted.ok) {
    return minted.status === 404
      ? {
          ok: false,
          code: "not_connected",
          error: "This agent has no Google Ads connection.",
          googleErrors: [],
        }
      : {
          ok: false,
          code: "reconnect",
          error: "The Google Ads connection needs to be reconnected.",
          googleErrors: [],
        };
  }
  const headers: Headers = {
    authorization: `Bearer ${minted.accessToken}`,
    accept: "application/json",
  };
  // Optional since 2026-09-09: the API accepts and ignores it, the access
  // level now comes from the Cloud project. Sent when set so a project that
  // still has one on file keeps its history attached.
  const developerToken = googleAdsDeveloperToken();
  if (developerToken) headers["developer-token"] = developerToken;
  if (loginCustomerId) headers["login-customer-id"] = loginCustomerId;
  return { ok: true, data: { headers, clientId: minted.clientId } };
}

/**
 * Turn an access-level refusal into the fix, in the agent computer's own
 * project: since 2026-11-25 the project is the customer's, so its owner can
 * raise the level (Test → Explorer, on its Google Ads API Overview page), where before
 * it was ours and nothing the user could do.
 */
export function withAccessLevelHint<T>(result: GoogleAdsApiResult<T>, clientId: string): GoogleAdsApiResult<T> {
  if (result.ok || result.code !== "not_configured") return result;
  const page = googleAdsApiPageUrl(googleProjectNumber(clientId));
  return {
    ...result,
    error: `${result.error} The agent computer's Google Cloud project doesn't have the Google Ads access this needs: a new project has Test access, which reaches test accounts only. Someone who owns that Google Cloud project applies for Explorer access on its Google Ads API Overview page (${page}): Upgrade access level → Apply for access. Google usually approves it automatically.`,
  };
}

type GoogleErrorBody = {
  error?: {
    code?: number;
    message?: string;
    status?: string;
    details?: {
      errors?: {
        errorCode?: Record<string, string>;
        message?: string;
        location?: { fieldPathElements?: { fieldName?: string; index?: number }[] };
      }[];
    }[];
  };
};

/**
 * Flatten Google's error envelope into `<family>.<CODE>: message` lines —
 * e.g. `queryError.UNRECOGNIZED_FIELD: …` or
 * `authorizationError.USER_PERMISSION_DENIED: …`. The family/code pair is what
 * the agent (and the classifier below) keys on.
 */
function googleErrorLines(body: unknown): string[] {
  const details = (body as GoogleErrorBody | null)?.error?.details;
  if (!Array.isArray(details)) return [];
  const lines: string[] = [];
  for (const detail of details) {
    for (const err of detail?.errors ?? []) {
      const [family, code] = Object.entries(err.errorCode ?? {})[0] ?? [];
      const label = family && code ? `${family}.${code}` : "error";
      // A mutate names the operation it failed on: `operations` or
      // `mutate_operations`, index n. Said as "change n+1" for the agent.
      const at = (err.location?.fieldPathElements ?? []).find(
        (el) => /operations$/.test(el.fieldName ?? "") && typeof el.index === "number",
      );
      const where = at ? ` [change ${(at.index as number) + 1}]` : "";
      lines.push(`${label}${where}: ${(err.message ?? "").slice(0, 400)}`);
    }
  }
  return lines;
}

const PLATFORM_SIDE_CODES =
  /DEVELOPER_TOKEN_NOT_APPROVED|DEVELOPER_TOKEN_PROHIBITED|DEVELOPER_TOKEN_INVALID|DEVELOPER_TOKEN_NOT_ON_ALLOWLIST|CLOUD_PROJECT_NOT_APPROVED_FOR_PRODUCTION|PROJECT_NOT_APPROVED|ACCESS_LEVEL/;

function classify(status: number, lines: string[], body: unknown): GoogleAdsErrorCode {
  const joined = lines.join("\n");
  if (status === 401) return "reconnect";
  if (PLATFORM_SIDE_CODES.test(joined)) return "not_configured";
  if (status === 403 || /authorizationError\./.test(joined)) return "permission";
  if (status === 400) return "bad_request";
  if (status >= 500 || status === 429) return "upstream";
  const top = (body as GoogleErrorBody | null)?.error?.status;
  return top === "INVALID_ARGUMENT" ? "bad_request" : "upstream";
}

function summarize(code: GoogleAdsErrorCode, status: number, lines: string[], body: unknown): string {
  const top = (body as GoogleErrorBody | null)?.error?.message;
  const first = lines[0] ?? top ?? `HTTP ${status}`;
  switch (code) {
    case "reconnect":
      return "Google rejected the access token; the Google Ads connection needs to be reconnected.";
    case "not_configured":
      return `Google rejected the Google project's API access (${first}).`;
    case "permission":
      return `The connected Google account cannot access this customer (${first}). If the account is reached through a manager account, pass that manager's id as login_customer_id; otherwise the user has to be granted access in Google Ads.`;
    case "bad_request":
      return `Google Ads rejected the request (${first}).`;
    default:
      return `Google Ads API error (HTTP ${status}): ${first}`;
  }
}

export async function googleFetch<T>(url: string, init: RequestInit): Promise<GoogleAdsApiResult<T>> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(45_000) });
  } catch (err) {
    return {
      ok: false,
      code: "upstream",
      error: `Could not reach the Google Ads API: ${err instanceof Error ? err.message : String(err)}`,
      googleErrors: [],
    };
  }
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  if (!res.ok) {
    const lines = googleErrorLines(body);
    const code = classify(res.status, lines, body);
    return {
      ok: false,
      code,
      error: summarize(code, res.status, lines, body),
      googleErrors: lines,
      upstreamStatus: res.status,
    };
  }
  return { ok: true, data: (body ?? {}) as T };
}

function toNumber(value: string | number | undefined): number | null {
  if (value === undefined) return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

// --- operations --------------------------------------------------------------

/**
 * `customers:listAccessibleCustomers` — the customer ids the connected Google
 * account can sign in to DIRECTLY (its own accounts and any manager accounts
 * it belongs to). Clients under a manager are NOT listed here; they come from
 * a `customer_client` GAQL query against the manager with that manager as the
 * `login-customer-id` (the runtime tool does that second step).
 */
export async function listAccessibleGoogleAdsCustomers(
  tenantId: string,
  scope: GoogleAdsCredentialScope,
): Promise<GoogleAdsApiResult<{ customerIds: string[] }>> {
  const auth = await authHeaders(tenantId, scope, null);
  if (!auth.ok) return auth;
  const res = await googleFetch<{ resourceNames?: string[] }>(
    `${API_BASE}/customers:listAccessibleCustomers`,
    { method: "GET", headers: auth.data.headers },
  );
  if (!res.ok) return withAccessLevelHint(res, auth.data.clientId);
  const customerIds = (res.data.resourceNames ?? [])
    .map((name) => normalizeGoogleAdsCustomerId(name))
    .filter((id): id is string => id !== null);
  return { ok: true, data: { customerIds } };
}

export type GoogleAdsSearchInput = {
  /** Normalized (10-digit) customer id the query runs against. */
  customerId: string;
  /** Normalized manager id when `customerId` is reached through one. */
  loginCustomerId?: string | null;
  query: string;
  pageToken?: string | null;
};

export type GoogleAdsSearchOutput = {
  /** `GoogleAdsRow` objects exactly as Google returns them (camelCase JSON). */
  results: unknown[];
  nextPageToken: string | null;
  /** Present when the query asked for it (`PARAMETERS include_total_count`). */
  totalResultsCount: number | null;
  /** The fields the rows carry, as Google echoes them back. */
  fieldMask: string | null;
  /** Query cost in Google's units, when reported — useful for quota talk. */
  queryResourceConsumption: number | null;
};

/**
 * `customers/{id}/googleAds:search` — one page of a GAQL query (a page holds
 * up to 10,000 rows; page size is fixed by Google since v17). Callers cap what
 * they forward; the agent is told to always write a LIMIT. One daily
 * operation per call, whatever the row count; following `nextPageToken` is
 * free.
 */
export async function searchGoogleAds(
  tenantId: string,
  scope: GoogleAdsCredentialScope,
  input: GoogleAdsSearchInput,
): Promise<GoogleAdsApiResult<GoogleAdsSearchOutput>> {
  const query = input.query.trim();
  if (!query) {
    return { ok: false, code: "bad_request", error: "query is empty", googleErrors: [] };
  }
  if (query.length > MAX_QUERY_CHARS) {
    return {
      ok: false,
      code: "bad_request",
      error: `query is longer than ${MAX_QUERY_CHARS} characters`,
      googleErrors: [],
    };
  }
  const auth = await authHeaders(tenantId, scope, input.loginCustomerId ?? null);
  if (!auth.ok) return auth;
  const res = await googleFetch<{
    results?: unknown[];
    nextPageToken?: string;
    totalResultsCount?: string | number;
    fieldMask?: string;
    queryResourceConsumption?: string | number;
  }>(`${API_BASE}/customers/${input.customerId}/googleAds:search`, {
    method: "POST",
    headers: { ...auth.data.headers, "content-type": "application/json" },
    body: JSON.stringify({
      query,
      ...(input.pageToken ? { pageToken: input.pageToken } : {}),
    }),
  });
  if (!res.ok) return withAccessLevelHint(res, auth.data.clientId);
  return {
    ok: true,
    data: {
      results: Array.isArray(res.data.results) ? res.data.results : [],
      nextPageToken: res.data.nextPageToken ?? null,
      totalResultsCount: toNumber(res.data.totalResultsCount),
      fieldMask: res.data.fieldMask ?? null,
      queryResourceConsumption: toNumber(res.data.queryResourceConsumption),
    },
  };
}

export type GoogleAdsField = {
  name: string;
  category: string | null;
  dataType: string | null;
  selectable: boolean;
  filterable: boolean;
  sortable: boolean;
  isRepeated: boolean;
  /** Enum values, for ENUM fields — what a WHERE clause may compare against. */
  enumValues: string[];
  /** For a RESOURCE row: the other resources whose attributes can be selected with it. */
  attributeResources: string[];
  /** For a RESOURCE row: the `metrics.*` fields it can report. */
  metrics: string[];
  /** For a RESOURCE row: the `segments.*` fields it can be split by. */
  segments: string[];
};

/**
 * `googleAdsFields:search` — what a resource can SELECT, FILTER and SEGMENT
 * by, straight from Google's field catalog (the same source the official MCP
 * server's `get_resource_metadata` reads). Two calls: the resource's own row
 * (compatible metrics/segments/attribute resources) and its `resource.*`
 * fields. Needs no customer id — the field service is account-independent —
 * and costs no Google Ads operations.
 */
export async function describeGoogleAdsResource(
  tenantId: string,
  scope: GoogleAdsCredentialScope,
  resource: string,
): Promise<GoogleAdsApiResult<{ resource: GoogleAdsField | null; fields: GoogleAdsField[] }>> {
  const name = resource.trim();
  if (!/^[a-z][a-z0-9_]{0,80}$/.test(name)) {
    return {
      ok: false,
      code: "bad_request",
      error: "resource must be a GAQL resource name such as campaign, ad_group or keyword_view",
      googleErrors: [],
    };
  }
  const auth = await authHeaders(tenantId, scope, null);
  if (!auth.ok) return auth;
  const select =
    "SELECT name, category, data_type, selectable, filterable, sortable, is_repeated, enum_values, attribute_resources, metrics, segments";
  type RawField = {
    name?: string;
    category?: string;
    dataType?: string;
    selectable?: boolean;
    filterable?: boolean;
    sortable?: boolean;
    isRepeated?: boolean;
    enumValues?: string[];
    attributeResources?: string[];
    metrics?: string[];
    segments?: string[];
  };
  const run = (where: string) =>
    googleFetch<{ results?: RawField[] }>(`${API_BASE}/googleAdsFields:search`, {
      method: "POST",
      headers: { ...auth.data.headers, "content-type": "application/json" },
      body: JSON.stringify({ query: `${select} WHERE ${where}` }),
    });
  const [own, children] = await Promise.all([run(`name = '${name}'`), run(`name LIKE '${name}.%'`)]);
  if (!own.ok) return withAccessLevelHint(own, auth.data.clientId);
  if (!children.ok) return withAccessLevelHint(children, auth.data.clientId);
  const shape = (raw: RawField): GoogleAdsField => ({
    name: raw.name ?? "",
    category: raw.category ?? null,
    dataType: raw.dataType ?? null,
    selectable: raw.selectable === true,
    filterable: raw.filterable === true,
    sortable: raw.sortable === true,
    isRepeated: raw.isRepeated === true,
    enumValues: Array.isArray(raw.enumValues) ? raw.enumValues : [],
    attributeResources: Array.isArray(raw.attributeResources) ? raw.attributeResources : [],
    metrics: Array.isArray(raw.metrics) ? raw.metrics : [],
    segments: Array.isArray(raw.segments) ? raw.segments : [],
  });
  const ownRow = (own.data.results ?? [])[0];
  return {
    ok: true,
    data: {
      resource: ownRow ? shape(ownRow) : null,
      fields: (children.data.results ?? []).map(shape).filter((f) => f.name),
    },
  };
}

/** HTTP status the proxy route answers with for each failure class. */
export function googleAdsErrorHttpStatus(code: GoogleAdsErrorCode): number {
  switch (code) {
    case "not_connected":
      return 404;
    case "reconnect":
      return 409;
    case "not_configured":
      return 503;
    case "bad_request":
      return 400;
    case "permission":
    case "not_allowed":
      return 403;
    // Not 409: the agent computer reads 409 as "reconnect".
    case "refused":
    case "preview_mismatch":
      return 422;
    default:
      return 502;
  }
}
