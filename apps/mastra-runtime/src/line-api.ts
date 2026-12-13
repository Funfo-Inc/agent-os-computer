// One send path to the LINE Messaging API for the channel adapter and the LINE
// tools, so every send gets the same two protections:
//
//   * Retry key. Push, multicast, narrowcast and broadcast accept an
//     `X-Line-Retry-Key`. Without it LINE says a failed request "can never be
//     retried": a timed-out push that actually went through can't be told apart
//     from a new one. With it, a repeat of an accepted request answers 409
//     instead of sending twice (for 24 hours). Each send gets a fresh key and
//     one retry on a network error or a 5xx.
//   * Running out. A counted send past the account's monthly allowance answers
//     429 "You have reached your monthly limit." `LineSendError.monthlyLimit`
//     marks it, so callers can tell the owner (line-quota.ts) instead of just
//     logging an error nobody reads.
//
// Reply (the free send) takes no retry key and is never retried: its token is
// single-use, so a second try would fail anyway.

import { randomUUID } from "node:crypto";

export const LINE_API = "https://api.line.me";

/** The sends LINE counts against the monthly allowance and lets us retry. */
const COUNTED_SEND_PATHS = new Set([
  "/v2/bot/message/push",
  "/v2/bot/message/multicast",
  "/v2/bot/message/narrowcast",
  "/v2/bot/message/broadcast",
]);

const RETRY_DELAY_MS = 1_000;

export class LineSendError extends Error {
  /** HTTP status, or 0 when the request never got an answer. */
  readonly status: number;
  /** LINE's own message, or a short description of what failed. */
  readonly detail: string;
  /** The account has used its monthly message allowance. */
  readonly monthlyLimit: boolean;

  constructor(status: number, detail: string) {
    super(`LINE send failed: ${detail}`);
    this.name = "LineSendError";
    this.status = status;
    this.detail = detail;
    this.monthlyLimit = isMonthlyLimit(status, detail);
  }
}

/**
 * LINE's answer when a counted send would go past the monthly allowance. A
 * plain 429 is also the rate limit ("Too Many Requests"), so the message is
 * what tells the two apart.
 */
export function isMonthlyLimit(status: number, detail: string): boolean {
  return status === 429 && /monthly limit/i.test(detail);
}

export function isCountedSendPath(path: string): boolean {
  return COUNTED_SEND_PATHS.has(path);
}

export type LineSendDeps = {
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  /** Test seam for the retry key. */
  retryKey?: () => string;
};

/**
 * POST one send call. Resolves with the ids LINE gave the sent messages (empty
 * when a retry found the first attempt already accepted). Throws
 * `LineSendError` on anything else.
 */
export async function lineSend(
  accessToken: string,
  path: string,
  body: unknown,
  deps: LineSendDeps = {},
): Promise<{ sentMessageIds: string[] }> {
  const doFetch = deps.fetch ?? fetch;
  const sleep = deps.sleep ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  const retryable = isCountedSendPath(path);
  const headers: Record<string, string> = {
    Authorization: `Bearer ${accessToken}`,
    "Content-Type": "application/json",
  };
  if (retryable) headers["X-Line-Retry-Key"] = (deps.retryKey ?? randomUUID)();
  const payload = JSON.stringify(body);
  const attempts = retryable ? 2 : 1;

  let lastError: LineSendError | null = null;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    if (attempt > 1) await sleep(RETRY_DELAY_MS);
    let response: Response;
    try {
      response = await doFetch(`${LINE_API}${path}`, { method: "POST", headers, body: payload });
    } catch (err) {
      lastError = new LineSendError(0, err instanceof Error ? err.message : "network error");
      continue;
    }
    const result = (await response.json().catch(() => null)) as {
      sentMessages?: Array<{ id?: unknown }>;
      message?: unknown;
    } | null;
    if (response.ok) {
      const ids = (result?.sentMessages ?? [])
        .map((entry) => entry?.id)
        .filter((id): id is string => typeof id === "string");
      return { sentMessageIds: ids };
    }
    // The retry key was seen before: the earlier attempt went through, and
    // this one was rightly refused. That's a success, not a failure.
    if (retryable && response.status === 409 && response.headers.get("x-line-accepted-request-id")) {
      return { sentMessageIds: [] };
    }
    const detail =
      typeof result?.message === "string" && result.message
        ? result.message
        : `HTTP ${response.status}`;
    lastError = new LineSendError(response.status, detail);
    if (response.status < 500) break;
  }
  throw lastError ?? new LineSendError(0, "no attempt was made");
}
