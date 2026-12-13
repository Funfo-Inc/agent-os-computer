import { createHmac, randomBytes } from "node:crypto";

/**
 * X (Twitter) API v2 client for the `x_*` tools — OAuth 1.0a user context on
 * the agent's OWN developer app (the `x` connection lane).
 *
 * Why the official API and never the website: X's automation rules ban
 * "non-API-based forms of automation, such as scripting the X website" and
 * suspend accounts for it, so a browsing agent posting on x.com puts the
 * customer's account at risk. Each agent computer brings its own developer
 * account (console.x.com, prepaid pay-per-use credits) and pastes the app's
 * four keys into the agent's X card; X bills that account per request, so the
 * cost stays with the account that posts (docs/plans/social-media-talents.md).
 *
 * Storage: the tenant's encrypted runtime secret store, PER AGENT only —
 * `X_API_KEY__<SLUG>`, `X_API_SECRET__<SLUG>`, `X_ACCESS_TOKEN__<SLUG>`,
 * `X_ACCESS_TOKEN_SECRET__<SLUG>` (written by src/lib/connections/x-auth.ts).
 * There is deliberately no agent-computer-wide fallback: the keys ARE the
 * account the agent posts as, and two agents must never post as each other.
 * The values reach the server's environment only; agent shell commands run
 * with a bare env (command-sandbox.ts), so only these tools can read them.
 */

export const X_API_BASE = "https://api.x.com";

export const X_SECRET_KEYS = {
  apiKey: "X_API_KEY",
  apiSecret: "X_API_SECRET",
  accessToken: "X_ACCESS_TOKEN",
  accessTokenSecret: "X_ACCESS_TOKEN_SECRET",
} as const;

export type XCredentials = {
  apiKey: string;
  apiSecret: string;
  accessToken: string;
  accessTokenSecret: string;
};

/**
 * The per-agent secret name — `<KEY>__<SLUG>`. MUST equal `agentScopedSecretKey`
 * in secrets.ts and `agentScopedRuntimeSecretKey` in the control plane (the
 * test pins all three to the same string).
 */
export function xSecretName(baseKey: string, agentSlug: string): string {
  return `${baseKey}__${agentSlug
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")}`;
}

/** The calling agent's four keys, or null when any is missing. Pure over the env. */
export function pickXCredentials(
  env: Record<string, string | undefined>,
  agentSlug: string | null,
): XCredentials | null {
  if (!agentSlug) return null;
  const read = (key: string) => env[xSecretName(key, agentSlug)]?.trim() || "";
  const credentials: XCredentials = {
    apiKey: read(X_SECRET_KEYS.apiKey),
    apiSecret: read(X_SECRET_KEYS.apiSecret),
    accessToken: read(X_SECRET_KEYS.accessToken),
    accessTokenSecret: read(X_SECRET_KEYS.accessTokenSecret),
  };
  return Object.values(credentials).every(Boolean) ? credentials : null;
}

/**
 * The account's numeric user id, read off the access token: X issues OAuth 1.0a
 * user tokens as `<user id>-<random>`. Saves a paid `/2/users/me` call before
 * every mentions or timeline read. Null when the token doesn't have that shape.
 */
export function xUserIdFromAccessToken(accessToken: string): string | null {
  const match = /^(\d{1,20})-/.exec(accessToken.trim());
  return match?.[1] ?? null;
}

/** RFC 3986 percent-encoding, as OAuth 1.0a requires (stricter than encodeURIComponent). */
export function percentEncode(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

/**
 * The `Authorization: OAuth …` header for one request. `params` are the query
 * parameters (and form fields of an `application/x-www-form-urlencoded` body,
 * if there ever is one); JSON and multipart bodies are NOT signed, per
 * RFC 5849 §3.4.1.3.1. `nonce`/`timestamp` are injectable for the test vector.
 */
export function oauth1Header(input: {
  method: string;
  url: string;
  params?: Record<string, string>;
  credentials: XCredentials;
  nonce?: string;
  timestamp?: string;
}): string {
  const { credentials } = input;
  const oauth: Record<string, string> = {
    oauth_consumer_key: credentials.apiKey,
    oauth_nonce: input.nonce ?? randomBytes(16).toString("hex"),
    oauth_signature_method: "HMAC-SHA1",
    oauth_timestamp: input.timestamp ?? String(Math.floor(Date.now() / 1000)),
    oauth_token: credentials.accessToken,
    oauth_version: "1.0",
  };
  const url = new URL(input.url);
  const signed: Array<[string, string]> = [];
  url.searchParams.forEach((value, key) => signed.push([key, value]));
  for (const [key, value] of Object.entries(input.params ?? {})) signed.push([key, value]);
  for (const [key, value] of Object.entries(oauth)) signed.push([key, value]);
  const parameterString = signed
    .map(([key, value]) => [percentEncode(key), percentEncode(value)] as const)
    .sort(([ak, av], [bk, bv]) => (ak === bk ? compare(av, bv) : compare(ak, bk)))
    .map(([key, value]) => `${key}=${value}`)
    .join("&");
  const baseUrl = `${url.protocol}//${url.host}${url.pathname}`;
  const baseString = [
    input.method.toUpperCase(),
    percentEncode(baseUrl),
    percentEncode(parameterString),
  ].join("&");
  const signingKey = `${percentEncode(credentials.apiSecret)}&${percentEncode(credentials.accessTokenSecret)}`;
  const signature = createHmac("sha1", signingKey).update(baseString).digest("base64");
  const header = { ...oauth, oauth_signature: signature };
  return `OAuth ${Object.keys(header)
    .sort()
    .map((key) => `${percentEncode(key)}="${percentEncode(header[key as keyof typeof header])}"`)
    .join(", ")}`;
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** An X API failure, with the message the model and the person should read. */
export class XApiError extends Error {
  readonly status: number;
  readonly detail: string;
  constructor(status: number, message: string, detail: string) {
    super(message);
    this.name = "XApiError";
    this.status = status;
    this.detail = detail;
  }
}

type ProblemBody = {
  title?: unknown;
  detail?: unknown;
  type?: unknown;
  errors?: Array<{ message?: unknown; code?: unknown; detail?: unknown; title?: unknown }>;
};

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * Turn an X error response into one actionable sentence. X answers with a
 * problem body (`title`/`detail`/`type`) or the legacy `errors[]` shape; the
 * cases that need the PERSON to act (wrong keys, read-only app, no credits,
 * spending limit) say exactly where to fix it.
 */
export function describeXError(status: number, body: unknown, resetEpoch?: string | null): XApiError {
  const problem = (body && typeof body === "object" ? body : {}) as ProblemBody;
  const first = Array.isArray(problem.errors) ? problem.errors[0] : undefined;
  const detail =
    [text(problem.detail), text(problem.title), text(first?.message), text(first?.detail)]
      .filter(Boolean)
      .join(" — ") || `HTTP ${status}`;
  const type = text(problem.type);
  const lower = `${detail} ${type}`.toLowerCase();

  if (status === 401) {
    return new XApiError(
      status,
      "X rejected this agent's keys (401). The keys may be mistyped, regenerated since they were pasted, or from a different app. Ask the owner to paste fresh keys into the X card on the agent's page.",
      detail,
    );
  }
  if (status === 402 || lower.includes("credit")) {
    return new XApiError(
      status,
      "X refused because the developer account has no credits left. The account owner buys more at console.x.com (Billing → Credits); nothing was posted.",
      detail,
    );
  }
  if (lower.includes("usage-capped") || lower.includes("spend")) {
    return new XApiError(
      status,
      "X refused because the developer account reached its spending limit for this billing cycle. The account owner can raise it at console.x.com, or wait for the next cycle; nothing was posted.",
      detail,
    );
  }
  if (lower.includes("oauth1-permissions") || lower.includes("oauth1 app permissions")) {
    return new XApiError(
      status,
      "The X app's permission doesn't cover this. In console.x.com, set the app's permissions to \"Read and write\" for posting, or \"Read, write and Direct Messages\" for DMs, then REGENERATE the Access Token and Secret (tokens keep the permission they were made with) and paste the new pair into the X card.",
      detail,
    );
  }
  if (/dm-recipient-(?:not-accepting|cannot-receive|blocks-sender|not-found)/.test(lower)) {
    return new XApiError(
      status,
      "This person doesn't accept DMs from the account (their DM settings, a block, or the account is gone). Nothing was sent.",
      detail,
    );
  }
  if (/dm-sender-(?:dms-closed|declined-dms|blocks-recipient)/.test(lower)) {
    return new XApiError(
      status,
      "The account's own settings stop this DM (its DMs are closed, it declined this conversation, or it blocks this person). Nothing was sent.",
      detail,
    );
  }
  if (/dm-safety-(?:limited|rejected)|dm-not-delivered/.test(lower)) {
    return new XApiError(
      status,
      "X held this DM back (its safety filters, or it couldn't deliver it). Nothing was sent; don't resend the same text.",
      detail,
    );
  }
  if (lower.includes("duplicate")) {
    return new XApiError(
      status,
      "X refused this as a duplicate of something the account already sent. Change the wording — X treats repeated text as spam.",
      detail,
    );
  }
  if (status === 429) {
    const reset = Number(resetEpoch);
    const when = Number.isFinite(reset) && reset > 0
      ? ` Try again after ${new Date(reset * 1000).toISOString()}.`
      : "";
    return new XApiError(status, `X's rate limit for this action is used up for now.${when}`, detail);
  }
  if (status === 403) {
    return new XApiError(status, `X refused this request (403): ${detail}`, detail);
  }
  if (status === 404) {
    return new XApiError(status, `X couldn't find that (404): ${detail}`, detail);
  }
  return new XApiError(status, `X API error ${status}: ${detail}`, detail);
}

export type XRequest = {
  method: "GET" | "POST" | "DELETE";
  path: string;
  query?: Record<string, string | number | undefined>;
  json?: unknown;
  form?: FormData;
};

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

const REQUEST_TIMEOUT_MS = 30_000;

/**
 * One signed request. Throws XApiError on a non-2xx answer; returns the parsed
 * body otherwise. A POST is never retried here: a timeout leaves the outcome
 * unknown (the post may be live), so the caller checks before trying again.
 */
export async function xRequest<T>(
  credentials: XCredentials,
  request: XRequest,
  fetchImpl: FetchLike = fetch,
): Promise<T> {
  const url = new URL(request.path, X_API_BASE);
  for (const [key, value] of Object.entries(request.query ?? {})) {
    if (value !== undefined && value !== "") url.searchParams.set(key, String(value));
  }
  const headers: Record<string, string> = {
    Authorization: oauth1Header({ method: request.method, url: url.toString(), credentials }),
  };
  let body: string | FormData | undefined;
  if (request.json !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(request.json);
  } else if (request.form) {
    body = request.form;
  }
  let response: Response;
  try {
    response = await fetchImpl(url.toString(), {
      method: request.method,
      headers,
      body,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new XApiError(
      0,
      request.method === "GET"
        ? `Couldn't reach X (${reason}). Try again in a moment.`
        : `The request to X didn't finish (${reason}), so it may or may not have gone through. Check the account's recent posts with \`x_my_posts\` before trying again — never resend blindly.`,
      reason,
    );
  }
  const raw = await response.text();
  let parsed: unknown = null;
  if (raw) {
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = { detail: raw.slice(0, 300) };
    }
  }
  if (!response.ok) {
    throw describeXError(response.status, parsed, response.headers.get("x-rate-limit-reset"));
  }
  return parsed as T;
}

// --- Post length ---------------------------------------------------------------

/** Standard accounts: 280 weighted characters. X Premium: 25,000. */
export const X_STANDARD_MAX_LENGTH = 280;
export const X_PREMIUM_MAX_LENGTH = 25_000;
/** Every link counts as this many characters, whatever its real length (t.co wrapping). */
const X_URL_LENGTH = 23;

const URL_RE = /https?:\/\/[^\s]+/gi;

/**
 * Character ranges X counts as ONE character; everything else (Japanese,
 * Chinese, Korean, emoji, …) counts as TWO. From X's twitter-text v3 config.
 */
const SINGLE_WEIGHT_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x0000, 0x10ff],
  [0x2000, 0x200d],
  [0x2010, 0x201f],
  [0x2032, 0x2037],
];

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

function graphemeWeight(segment: string): number {
  const codePoints = Array.from(segment);
  // A multi-code-point grapheme (an emoji sequence, a flag) counts as one
  // emoji: two characters. Combining marks on a Latin letter stay in range.
  if (codePoints.length > 1 && codePoints.some((cp) => !inSingleRange(cp.codePointAt(0) ?? 0))) {
    return 2;
  }
  return inSingleRange(codePoints[0]?.codePointAt(0) ?? 0) ? 1 : 2;
}

function inSingleRange(codePoint: number): boolean {
  return SINGLE_WEIGHT_RANGES.some(([lo, hi]) => codePoint >= lo && codePoint <= hi);
}

/**
 * How long X will count this text: links as 23, CJK and emoji as 2 — so a
 * standard account fits 140 Japanese characters, not 280.
 */
export function xWeightedLength(value: string): number {
  const normalized = value.normalize("NFC");
  let length = 0;
  let cursor = 0;
  for (const match of normalized.matchAll(URL_RE)) {
    length += weighText(normalized.slice(cursor, match.index));
    length += X_URL_LENGTH;
    cursor = (match.index ?? 0) + match[0].length;
  }
  return length + weighText(normalized.slice(cursor));
}

function weighText(value: string): number {
  let length = 0;
  for (const { segment } of graphemes.segment(value)) length += graphemeWeight(segment);
  return length;
}

/** Does the text carry a link? X charges a post with a URL far more than one without. */
export function xTextHasLink(value: string): boolean {
  URL_RE.lastIndex = 0;
  if (URL_RE.test(value)) return true;
  // X also links bare domains ("example.com/path") on its own.
  return /(?:^|[\s(])(?:[a-z0-9-]+\.)+(?:com|net|org|io|co|jp|ai|app|dev|me|info|biz|xyz|shop|store)(?:\/[^\s]*)?(?=$|[\s),.!?])/i.test(
    value,
  );
}

/** A post id from an id or an x.com / twitter.com status URL. */
export function parseXPostId(value: string): string | null {
  const trimmed = value.trim();
  if (/^\d{1,25}$/.test(trimmed)) return trimmed;
  const match = /(?:x|twitter)\.com\/(?:[^/\s]+|i(?:\/web)?)\/status(?:es)?\/(\d{1,25})/i.exec(trimmed);
  return match?.[1] ?? null;
}

export function xPostUrl(postId: string, username?: string | null): string {
  return username ? `https://x.com/${username}/status/${postId}` : `https://x.com/i/status/${postId}`;
}
