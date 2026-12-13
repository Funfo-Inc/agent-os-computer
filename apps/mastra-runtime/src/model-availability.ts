/**
 * Classify a failed model call: was it the model (or its provider) unable to
 * take the request right now — overloaded, rate-limited, down, timing out —
 * as opposed to something about the request or the account?
 *
 * Used by lane-fallback-model.ts to decide whether re-issuing the request to
 * another model on the same credential is worth doing. Deliberately generous
 * on the capacity side: a swap costs one more request, and the alternative
 * is the run failing. Deliberately strict on the account side: a quota or
 * billing failure is per credential, so every model on the lane would fail
 * the same way — and for the Codex lane, Mastra's own fallback list (the
 * workspace's CODEX_FALLBACK_MODEL) is what should take over, not five more
 * subscription requests that fail the same way.
 *
 * Errors reach us in three shapes:
 *   - thrown `APICallError`s from the AI SDK — an HTTP status before the
 *     stream opens (529 from Anthropic, 429/503 from OpenAI), or a socket
 *     failure with no status and `isRetryable: true`;
 *   - `error` stream parts whose payload is the provider's wire envelope
 *     (`{"type":"error","error":{"code":"server_is_overloaded",…}}` from the
 *     Responses API, `{"type":"response.failed","response":{"error":…}}`),
 *     or an APICallError-shaped object the provider built from a mid-stream
 *     event (the Anthropic provider maps `overloaded_error` to status 529);
 *   - plain Errors / strings from wrappers around either
 *     ("Failed after 3 attempts. Last error: Overloaded").
 * The walk below reads all three — status codes and `isRetryable` where
 * present, wire codes/types and messages where present, following `cause`
 * chains — without caring which package's error class produced them. It
 * never descends into request bodies or prompts: a user message that
 * happens to say "rate limit" must not read as an outage.
 */

export type ModelErrorClass =
  /** The provider can't serve this model right now; another model may. */
  | "capacity"
  /** The credential is out of headroom; no model on this lane will help. */
  | "account"
  /** Everything else — a bad request, auth, an abort, an unknown failure. */
  | "other";

/** HTTP statuses that mean "not right now" rather than "not like that". */
const CAPACITY_STATUS = new Set([408, 425, 429, 500, 502, 503, 504, 529]);

/** Provider wire codes and phrasings for "can't take this right now". */
const CAPACITY_PATTERN =
  /overloaded|service[ _-]?unavailable|temporarily[ _-]?unavailable|rate[ _-]?limit|too[ _-]?many[ _-]?requests|server[ _-]?error|internal[ _-]?error|\btimeout\b|timed out|ETIMEDOUT|ECONNRESET|ECONNREFUSED|fetch failed|\b529\b/i;

/** Per-credential exhaustion: switching models on the same lane can't help. */
const ACCOUNT_PATTERN =
  /usage[ _-]?limit|insufficient[ _-]?quota|exceeded your current quota|\bquota\b|billing|payment/i;

/** Object keys whose string values describe the error. */
const TEXT_KEYS = new Set(["message", "code", "type", "detail", "error_type", "reason"]);
/** Object keys whose numeric values are an HTTP status. */
const STATUS_KEYS = new Set(["status", "statusCode", "status_code"]);
/** Object keys worth descending into. Never the request or its prompt. */
const NESTED_KEYS = new Set(["error", "response", "cause", "data", "body", "details", "lastError"]);
/** Bound on how deep a `cause` / envelope chain is followed. */
const MAX_DEPTH = 6;

type Signals = {
  texts: string[];
  codes: string[];
  statuses: number[];
  retryable: boolean;
};

function collect(value: unknown, signals: Signals, seen: Set<object>, depth: number): void {
  if (depth > MAX_DEPTH || value === null || value === undefined) return;
  if (typeof value === "string") {
    signals.texts.push(value);
    return;
  }
  if (typeof value !== "object") return;
  if (seen.has(value)) return;
  seen.add(value);

  if (value instanceof Error) {
    signals.texts.push(value.message);
    if (value.name && value.name !== "Error") signals.codes.push(value.name);
    // APICallError fields (any package's copy — read structurally).
    const shaped = value as Error & {
      statusCode?: unknown;
      isRetryable?: unknown;
      responseBody?: unknown;
      data?: unknown;
    };
    if (typeof shaped.statusCode === "number") signals.statuses.push(shaped.statusCode);
    if (shaped.isRetryable === true) signals.retryable = true;
    if (typeof shaped.responseBody === "string") signals.texts.push(shaped.responseBody);
    collect(shaped.data, signals, seen, depth + 1);
    collect(value.cause, signals, seen, depth + 1);
    return;
  }

  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (typeof entry === "string") {
      if (TEXT_KEYS.has(key)) {
        signals.texts.push(entry);
        // "error" / "response.failed" are envelope framing, not a reason.
        // A `code` is more specific than a `type`, so it goes to the front.
        if (key === "code" && !/^(error|response\.failed)$/.test(entry)) {
          signals.codes.unshift(entry);
        } else if (key === "type" && !/^(error|response\.failed)$/.test(entry)) {
          signals.codes.push(entry);
        }
      }
    } else if (typeof entry === "number") {
      if (STATUS_KEYS.has(key)) signals.statuses.push(entry);
    } else if (entry === true) {
      if (key === "isRetryable") signals.retryable = true;
    } else if (typeof entry === "object" && entry !== null && NESTED_KEYS.has(key)) {
      collect(entry, signals, seen, depth + 1);
    }
  }
}

function signalsOf(error: unknown): Signals {
  const signals: Signals = { texts: [], codes: [], statuses: [], retryable: false };
  collect(error, signals, new Set(), 0);
  return signals;
}

/** Sort a failed model call into capacity / account / other (see module doc). */
export function classifyModelError(error: unknown): ModelErrorClass {
  const { texts, statuses, retryable } = signalsOf(error);
  const text = texts.join("\n");
  if (ACCOUNT_PATTERN.test(text)) return "account";
  if (statuses.some((status) => CAPACITY_STATUS.has(status))) return "capacity";
  if (retryable) return "capacity";
  if (CAPACITY_PATTERN.test(text)) return "capacity";
  return "other";
}

/** True when trying another model on the same credential could succeed. */
export function isModelAvailabilityError(error: unknown): boolean {
  return classifyModelError(error) === "capacity";
}

/** Error codes a dropped connection surfaces with, at any depth of the cause chain. */
const DROP_CODES = new Set(["UND_ERR_SOCKET", "ECONNRESET", "EPIPE"]);
const DROP_MESSAGE = /other side closed|socket hang up/i;

/**
 * True when `error`, or anything on its cause chain, is the connection to the
 * provider dropping: undici's `TypeError: terminated`, a socket closed or
 * reset. stream-reconnect-model.ts retries exactly these on the same model.
 */
export function isConnectionDrop(error: unknown, depth = 0): boolean {
  if (depth > MAX_DEPTH || typeof error !== "object" || error === null) return false;
  const { name, code, message, cause } = error as {
    name?: unknown;
    code?: unknown;
    message?: unknown;
    cause?: unknown;
  };
  if (name === "AbortError") return false;
  if (typeof code === "string" && DROP_CODES.has(code)) return true;
  if (typeof message === "string") {
    // undici's fetch reports a response body cut short as a bare TypeError("terminated").
    if (error instanceof TypeError && message === "terminated") return true;
    if (DROP_MESSAGE.test(message)) return true;
  }
  return isConnectionDrop(cause, depth + 1);
}

/** Network-level reasons a request never got an answer. */
const TRANSPORT_PATTERN =
  /\btimeout\b|timed out|time-to-headers|TimeoutError|ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|ENOTFOUND|EPIPE|UND_ERR|fetch failed|socket hang up|other side closed|terminated/i;

/**
 * True when the provider was never reached or never answered: no HTTP status
 * anywhere on the error, and a network reason (a timeout, a refused, reset or
 * dropped connection, a failed DNS lookup). A provider that answered "busy"
 * (429, 503, a 504 from its gateway, an `overloaded` stream part) is not one.
 */
export function isTransportFailure(error: unknown): boolean {
  const { texts, codes, statuses } = signalsOf(error);
  if (statuses.length > 0) return false;
  return isConnectionDrop(error) || TRANSPORT_PATTERN.test([...texts, ...codes].join("\n"));
}

/** A header value by case-insensitive name. */
function headerValue(headers: Record<string, unknown>, name: string): string | undefined {
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === name && typeof value === "string" && value.trim()) return value.trim();
  }
  return undefined;
}

/**
 * How long the provider asked to wait before the next request, in ms, read
 * from the `responseHeaders` an APICallError carries (anywhere on its
 * `cause` chain): OpenAI's `retry-after-ms`, else the standard `retry-after`
 * in seconds or as an HTTP date. Undefined when nothing asked — an error
 * that arrived as a stream part has no headers. `now` is a test seam.
 */
export function retryAfterMs(error: unknown, now: number = Date.now()): number | undefined {
  const seen = new Set<object>();
  const visit = (value: unknown, depth: number): number | undefined => {
    if (depth > MAX_DEPTH || typeof value !== "object" || value === null || seen.has(value)) return undefined;
    seen.add(value);
    const headers = (value as { responseHeaders?: unknown }).responseHeaders;
    if (typeof headers === "object" && headers !== null) {
      const record = headers as Record<string, unknown>;
      const ms = Number(headerValue(record, "retry-after-ms") ?? NaN);
      if (Number.isFinite(ms) && ms >= 0) return ms;
      const after = headerValue(record, "retry-after");
      if (after) {
        const seconds = Number(after);
        if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
        const date = Date.parse(after);
        if (!Number.isNaN(date)) return Math.max(0, date - now);
      }
    }
    for (const key of NESTED_KEYS) {
      const found = visit((value as Record<string, unknown>)[key], depth + 1);
      if (found !== undefined) return found;
    }
    return undefined;
  };
  return visit(error, 0);
}

/**
 * A short label for logs: the provider's wire code when there is one, else
 * the HTTP status, else the head of the message.
 */
export function describeModelError(error: unknown): string {
  const { texts, codes, statuses } = signalsOf(error);
  const code = codes.find((c) => c && c !== "APICallError" && c !== "AI_APICallError");
  const status = statuses[0];
  const message = texts.find((t) => t.trim().length > 0)?.trim().replace(/\s+/g, " ") ?? "";
  const head = message.length > 120 ? `${message.slice(0, 119)}…` : message;
  if (code && status !== undefined) return `${code}, HTTP ${status}`;
  if (code) return code;
  if (status !== undefined) return head ? `HTTP ${status}: ${head}` : `HTTP ${status}`;
  return head || "unknown error";
}
