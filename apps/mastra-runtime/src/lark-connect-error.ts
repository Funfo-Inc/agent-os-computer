// What may be said about a failed Lark call, and whether it can heal by itself.
//
// The Lark SDK surfaces HTTP failures as raw AxiosErrors, usually wrapped in a
// LarkChannelError's `cause`. `console.error(message, err)` expands those deep
// enough to print `config.data`, which on the token call is
// `{"app_id":…,"app_secret":…}`, and `request._header`, which on every other
// call holds `Authorization: Bearer <tenant token>`. On 2026-11-03 one 503 at
// boot wrote a bot's app secret to the logs that way.
//
// So everything here reads a fixed list of fields and builds a new string. Never
// pass the error object itself to a logger or a tracker.

type HttpConfigLike = { method?: unknown; url?: unknown };

type ErrorLike = {
  name?: unknown;
  message?: unknown;
  code?: unknown;
  cause?: unknown;
  status?: unknown;
  isAxiosError?: unknown;
  config?: HttpConfigLike;
  response?: { status?: unknown; statusText?: unknown; data?: unknown };
};

type HttpFailure = {
  status: number;
  statusText: string | null;
  method: string | null;
  url: string | null;
  larkCode: number | null;
  larkMessage: string | null;
};

/** Causes nest only a level or two; the cap guards against a cycle. */
const MAX_CAUSE_DEPTH = 5;
const MAX_TEXT_LENGTH = 300;

/** LarkChannelError codes a retry can't fix: Lark understood and said no. */
const PERMANENT_CHANNEL_CODES: ReadonlySet<string> = new Set([
  "permission_denied",
  "format_error",
  "target_revoked",
  "ssrf_blocked",
]);

/** The 4xx statuses that do mean "try again later". */
const RETRYABLE_CLIENT_STATUSES: ReadonlySet<number> = new Set([408, 425, 429]);

function errorChain(err: unknown): ErrorLike[] {
  const chain: ErrorLike[] = [];
  let current: unknown = err;
  while (current && typeof current === "object" && chain.length < MAX_CAUSE_DEPTH) {
    chain.push(current as ErrorLike);
    current = (current as ErrorLike).cause;
  }
  return chain;
}

function clip(text: string): string {
  return text.length > MAX_TEXT_LENGTH ? `${text.slice(0, MAX_TEXT_LENGTH)}…` : text;
}

function textOf(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? clip(value) : null;
}

function httpFailureIn(chain: ErrorLike[]): HttpFailure | null {
  for (const error of chain) {
    const status = error.response?.status ?? error.status;
    if (typeof status !== "number") continue;
    // A JSON body carries Lark's own code and sentence. Anything else is an edge
    // proxy's HTML page, which says nothing the status doesn't.
    const data = error.response?.data;
    const body = data && typeof data === "object" ? (data as { code?: unknown; msg?: unknown }) : null;
    return {
      status,
      statusText: textOf(error.response?.statusText),
      method: textOf(error.config?.method)?.toUpperCase() ?? null,
      url: textOf(error.config?.url)?.split("?")[0] ?? null,
      larkCode: typeof body?.code === "number" ? body.code : null,
      larkMessage: textOf(body?.msg),
    };
  }
  return null;
}

/** One log line for a failed Lark call: names, codes, messages, status, and nothing else. */
export function describeLarkError(err: unknown): string {
  const chain = errorChain(err);
  if (chain.length === 0) return clip(String(err));
  const parts = chain.map((error) => {
    const name = textOf(error.name) ?? "Error";
    const code = typeof error.code === "string" ? ` ${clip(error.code)}` : "";
    return `${name}${code}: ${textOf(error.message) ?? "(no message)"}`;
  });
  const http = httpFailureIn(chain);
  if (http) {
    const request = [http.method, http.url].filter(Boolean).join(" ");
    const lark = http.larkCode === null ? "" : ` lark code ${http.larkCode}: ${http.larkMessage ?? "(no message)"}`;
    parts.push(`HTTP ${http.status}${http.statusText ? ` ${http.statusText}` : ""}${request ? ` from ${request}` : ""}${lark}`);
  }
  return parts.join(" | ");
}

/** The sentence a person sees on the agent's Lark card. */
export function larkConnectErrorMessage(err: unknown): string {
  const chain = errorChain(err);
  const message = textOf(chain[0]?.message) ?? clip(String(err));
  const http = httpFailureIn(chain);
  if (!http) {
    // No HTTP failure means Lark answered, and the reason is in the cause: a bad
    // credential comes back as HTTP 200 with the code in the SDK's message.
    const cause = textOf(chain[1]?.message);
    return cause ? `${message} (${cause})` : message;
  }
  return http.larkCode === null
    ? `${message} (HTTP ${http.status})`
    : `${message} (Lark code ${http.larkCode}${http.larkMessage ? `: ${http.larkMessage}` : ""})`;
}

/**
 * Will this connect failure stay until someone changes something? Anything not
 * clearly so counts as temporary: a bot left offline is worse than a few spare
 * retries, and the delay between them is capped at minutes.
 */
export function isPermanentLarkConnectFailure(err: unknown): boolean {
  const chain = errorChain(err);
  if (chain.some((error) => typeof error.code === "string" && PERMANENT_CHANNEL_CODES.has(error.code))) {
    return true;
  }
  const status = httpFailureIn(chain)?.status;
  if (status !== undefined && status >= 400 && status < 500 && !RETRYABLE_CLIENT_STATUSES.has(status)) {
    return true;
  }
  // Lark refusing the credentials answers HTTP 200 with a 10xxx code, which the
  // SDK turns into a plain Error ("failed to get tenant_access_token, code: 10003").
  if (chain.some((error) => textOf(error.message)?.match(/failed to get \w+, code: 10\d{3}\b/))) {
    return true;
  }
  // The WebSocket client's non-retryable result (a wrong domain, a refused app),
  // except for its two codes that only mean "not now": busy, and too many sockets
  // for the app while old ones are still closing.
  const pullFailure = chain
    .map((error) => textOf(error.message))
    .find((message) => message?.includes("pullConnectConfig failed"));
  if (pullFailure) return !/code=(1|1000040350),/.test(pullFailure);
  return chain.some((error) => textOf(error.message)?.includes("Incorrect domain name"));
}

/**
 * For a logger that also receives errors from elsewhere: HTTP client errors become
 * the safe line, and any other error stays as it is, stack included.
 */
export function safeErrorForLog(err: unknown): unknown {
  const isHttpClientError = errorChain(err).some((error) => error.isAxiosError === true || error.config !== undefined);
  return isHttpClientError ? describeLarkError(err) : err;
}
