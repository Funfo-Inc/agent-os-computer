import type { MCPOAuthClientProvider } from "@mastra/mcp";
import { auth } from "@modelcontextprotocol/sdk/client/auth.js";

/**
 * Renewing an MCP connection's access token, and telling a sign-in that has
 * ended from an authorization server that could not answer just now.
 *
 * The two used to look the same: any failed renewal flagged the connection for
 * reconnect. freee's token endpoint allows 50 requests per 15 minutes, counted
 * across everyone who uses its MCP server, so a single renewal of ours can be
 * turned away with a 429 while the refresh token is still good (2026-12-03).
 * A 5xx or a dropped connection is the same case, and the SDK hides it: it
 * swallows the failure and asks for a new consent instead.
 *
 * So each renewal is watched at the network. Only an answer from the token
 * endpoint that says the grant or the client is not accepted ends the sign-in.
 */

/** What one `auth()` call's requests showed. */
export type RefreshObservation = {
  /** The token endpoint's answer to the refresh request; null when it gave none. */
  tokenStatus: number | null;
  /** The refresh request was sent and got no answer (connection failure, timeout). */
  tokenUnanswered: boolean;
  /** Another request (discovery) got no answer, a 429 or a 5xx. */
  otherUnavailable: boolean;
  /** How long the server asked us to wait, when it said. */
  retryAfterMs: number | null;
};

export type McpRefreshOutcome =
  | { kind: "refreshed" }
  /** The server could not answer; the sign-in is untouched. Try again after `retryAfterMs`. */
  | { kind: "busy"; status: number | null; retryAfterMs: number }
  /** The server refused the sign-in itself, or there is nothing to renew with. */
  | { kind: "reconnect"; reason: string };

type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

type RefreshDeps = {
  fetchFn?: FetchLike;
  wait?: (ms: number) => Promise<void>;
};

/** One renewal, then one more after a short wait: freee's servers each keep their own count. */
const MAX_ATTEMPTS = 2;
const RETRY_DELAY_MS = 1_500;
/** No second attempt once this much time has gone: the caller's own request has a limit. */
const RETRY_BUDGET_MS = 6_000;
/** All of one attempt's requests share this limit. */
const ATTEMPT_TIMEOUT_MS = 12_000;

/**
 * How long nobody renews this connection after a busy answer. Short on
 * purpose: the wait freee names (up to 15 minutes) is one server's count, and
 * the next request may reach another with room.
 */
const MIN_PAUSE_MS = 15_000;
const DEFAULT_PAUSE_MS = 30_000;
const MAX_PAUSE_MS = 60_000;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function isRefreshRequest(init: RequestInit | undefined): boolean {
  const body = init?.body;
  if (body instanceof URLSearchParams) return body.get("grant_type") === "refresh_token";
  return typeof body === "string" && new URLSearchParams(body).get("grant_type") === "refresh_token";
}

/** `Retry-After` in seconds, else the `RateLimit-Reset` freee's limiter sends. */
function retryAfterMsOf(headers: Headers): number | null {
  for (const name of ["retry-after", "ratelimit-reset"]) {
    const raw = headers.get(name);
    const seconds = raw === null || raw.trim() === "" ? Number.NaN : Number(raw);
    if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  }
  return null;
}

/** A fetch that records what the renewal's requests showed, under one shared time limit. */
function observe(baseFetch: FetchLike): { fetchFn: FetchLike; seen: RefreshObservation } {
  const seen: RefreshObservation = {
    tokenStatus: null,
    tokenUnanswered: false,
    otherUnavailable: false,
    retryAfterMs: null,
  };
  const signal = AbortSignal.timeout(ATTEMPT_TIMEOUT_MS);
  const fetchFn: FetchLike = async (input, init) => {
    const isRefresh = isRefreshRequest(init);
    let response: Response;
    try {
      response = await baseFetch(input, { ...init, signal: init?.signal ?? signal });
    } catch (err) {
      if (isRefresh) seen.tokenUnanswered = true;
      else seen.otherUnavailable = true;
      throw err;
    }
    const unavailable = response.status === 429 || response.status >= 500;
    if (isRefresh) {
      seen.tokenStatus = response.status;
      seen.tokenUnanswered = false;
    } else if (unavailable) {
      seen.otherUnavailable = true;
    }
    if (unavailable) seen.retryAfterMs = retryAfterMsOf(response.headers) ?? seen.retryAfterMs;
    return response;
  };
  return { fetchFn, seen };
}

/** Whether a failed renewal left the sign-in itself untouched. */
export function isTemporaryRefreshFailure(seen: RefreshObservation): boolean {
  // The token endpoint answered: only "too many requests" or its own failure is temporary.
  if (seen.tokenStatus !== null) return seen.tokenStatus === 429 || seen.tokenStatus >= 500;
  // It never answered, or the renewal never got as far as asking it.
  return seen.tokenUnanswered || seen.otherUnavailable;
}

function pauseFor(seen: RefreshObservation): number {
  return Math.min(MAX_PAUSE_MS, Math.max(MIN_PAUSE_MS, seen.retryAfterMs ?? DEFAULT_PAUSE_MS));
}

type AuthOptions = { serverUrl: string; scope?: string };

async function attempt(
  provider: MCPOAuthClientProvider,
  options: AuthOptions,
  baseFetch: FetchLike,
): Promise<{ result: "AUTHORIZED" | "REDIRECT" | null; error: unknown; seen: RefreshObservation }> {
  const { fetchFn, seen } = observe(baseFetch);
  try {
    return { result: await auth(provider, { ...options, fetchFn }), error: null, seen };
  } catch (error) {
    return { result: null, error, seen };
  }
}

/**
 * Renew a connection's tokens with its stored refresh token. The provider's
 * redirect handler must throw: a renewal has nobody to send to a consent page.
 */
export async function refreshMcpTokens(
  provider: MCPOAuthClientProvider,
  options: AuthOptions,
  deps: RefreshDeps = {},
): Promise<McpRefreshOutcome> {
  const startedAt = Date.now();
  for (let tries = 1; ; tries += 1) {
    const { result, error, seen } = await attempt(provider, options, deps.fetchFn ?? fetch);
    if (result === "AUTHORIZED") return { kind: "refreshed" };
    if (!isTemporaryRefreshFailure(seen)) {
      const reason = error instanceof Error ? error.message : error ? String(error) : "reauthorization required";
      return { kind: "reconnect", reason };
    }
    if (tries >= MAX_ATTEMPTS || Date.now() - startedAt > RETRY_BUDGET_MS) {
      return { kind: "busy", status: seen.tokenStatus, retryAfterMs: pauseFor(seen) };
    }
    await (deps.wait ?? sleep)(RETRY_DELAY_MS);
  }
}

/** A sign-in was started while the authorization server was turning token requests away. */
export class McpSignInBusyError extends Error {
  constructor() {
    super(
      "The sign-in service is busy and turned the request away (too many requests). " +
        "The saved sign-in is still good. Wait a few minutes and try again.",
    );
    this.name = "McpSignInBusyError";
  }
}

/**
 * `auth()` for the leg that starts a sign-in. With a refresh token on file it
 * first tries a silent renewal, and a 429 there throws out of the SDK with the
 * server's own words ("You have exceeded the rate limit for token requests").
 * That gets one more try, then an error that says what to do. Every other
 * result, a consent redirect included, is the SDK's.
 */
export async function authForSignIn(
  provider: MCPOAuthClientProvider,
  options: AuthOptions,
  deps: RefreshDeps = {},
): Promise<"AUTHORIZED" | "REDIRECT"> {
  for (let tries = 1; ; tries += 1) {
    const { result, error, seen } = await attempt(provider, options, deps.fetchFn ?? fetch);
    if (result) return result;
    if (seen.tokenStatus !== 429) throw error;
    if (tries >= MAX_ATTEMPTS) throw new McpSignInBusyError();
    await (deps.wait ?? sleep)(RETRY_DELAY_MS);
  }
}
