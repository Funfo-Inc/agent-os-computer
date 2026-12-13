/**
 * Make outbound model requests survive a flaky egress. Imported for
 * side effect as the FIRST import in `server.ts`. Two complementary layers:
 *
 *   1. A pooled, keep-alive global `undici` dispatcher (see installDispatcher).
 *   2. A streaming-aware retrying `fetch` wrapper (see fetchWithReconnect).
 *
 * Why (measured on a retired provider's microVM, not theory):
 *
 * From inside that microVM, the model is fast (Anthropic streams its first
 * thinking token in ~0.95s) and raw `curl` is fast on both IP families — even 6
 * concurrent curls never hang. But Node's global `fetch` (undici) intermittently
 * opens a connection that never returns a single byte: 30–60% of *concurrent*
 * connections, and at times 100% even at concurrency 2. No response headers ever
 * arrive, so the turn hangs until something upstream times out (~70s) and the
 * user sees `read ETIMEDOUT` / a dead turn. The fingerprint — many separate
 * curl processes are fine, but multiple connections from one Node process stall
 * — points at the egress NAT/conntrack choking on bursts of simultaneous
 * connections (SNAT source-port pressure), exposed by undici opening a fresh
 * connection per request. It is NOT the LLM, not reachability, not Happy
 * Eyeballs, not the libuv threadpool, and not DNS.
 *
 * Layer 1 — dispatcher — attacks the root cause: REUSE a small pool of warm
 * connections instead of churning a fresh connect per request (which is what
 * chokes the NAT), and enable TCP SO_KEEPALIVE so an idle connection's
 * NAT/conntrack entry is refreshed during a silent server-side reasoning window
 * (the failure mode where an OpenAI reasoning model emits `reasoning-start` at
 * ~1.3s, then nothing, then the idle socket is dropped at ~70s).
 *
 * Layer 2 — retry — catches the residual: bound each attempt's
 * time-to-response-headers and, on a stall, abandon it and retry on a fresh
 * connection (which, with the pool warm, usually lands in <1s). Proven on that
 * microVM: baseline 0/8 successful -> with the wrapper 8/8 successful. The retry
 * is scoped for safety:
 *   - Only requests to known LLM provider hosts.
 *   - Only STREAMING requests. A streaming response commits its headers
 *     early, so a short attempt-timeout distinguishes a black-hole from a
 *     healthy start. Not instantly, though: Anthropic sends headers once it has
 *     read the prompt, which with a long context takes several seconds. So the
 *     timeout grows on each retry (llm-attempt-timeout.ts) and a slow-but-real
 *     start still lands. A NON-streaming completion only sends
 *     headers once generation finishes (10–30s), so retrying those on a short
 *     timeout would wrongly abort + double-bill them — we pass those through
 *     untouched.
 *   - We only ever retry BEFORE any response byte is observed (fetch resolves on
 *     headers), so we never replay a partially-consumed stream. A post-first-byte
 *     mid-stream stall is left to Layer 1's keepalive to prevent.
 */
import { Agent, setGlobalDispatcher } from "undici";

import { withAutomaticPromptCache, withThinkingBlockBinding } from "./anthropic-request.js";
import { withSafeHeaders } from "./header-safety.js";
import { attemptTimeoutMsFor } from "./llm-attempt-timeout.js";
import { RUNTIME_LIMITS } from "./runtime-limits.js";

const DEFAULT_LLM_HOSTS = [
  "api.anthropic.com",
  "api.openai.com",
  "generativelanguage.googleapis.com",
] as const;

function num(value: string | undefined, fallback: number): number {
  const n = value ? Number(value) : NaN;
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function positiveInt(value: string | undefined): number | null {
  const n = value ? Number(value) : NaN;
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.trunc(n);
}

function hostEnvSuffix(hostname: string): string {
  return hostname.toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "");
}

const DISPATCHER_CONFIG = {
  enabled: process.env.LLM_FETCH_DISPATCHER_DISABLED !== "1",
  // Cap concurrent connections per origin so the runtime reuses warm
  // connections instead of opening a fresh one per request (fresh-connect churn
  // is what chokes the egress NAT). High enough not to serialize legitimate
  // concurrent agent streams.
  // Pool must be >= the stream semaphore, else the 16-conn default silently
  // caps concurrent LLM streams at 16 no matter how high stream concurrency is
  // raised (each stream holds one socket for its lifetime). Floor the pool at
  // the stream-concurrency limit so it always tracks. An explicit (higher)
  // LLM_FETCH_POOL_CONNECTIONS still wins.
  connections: Math.max(
    1,
    Math.trunc(num(process.env.LLM_FETCH_POOL_CONNECTIONS, 16)),
    RUNTIME_LIMITS.llmFetchStreamConcurrency,
  ),
  // Bound TCP connect; the fetch wrapper also aborts at attemptTimeoutMs.
  connectTimeoutMs: num(process.env.LLM_FETCH_CONNECT_TIMEOUT_MS, 10_000),
  // TCP SO_KEEPALIVE: start probing an idle socket after this delay to keep the
  // NAT/conntrack entry alive across a silent reasoning window.
  keepAliveInitialDelayMs: num(process.env.LLM_FETCH_KEEPALIVE_DELAY_MS, 5_000),
  // How long undici keeps an idle connection in the pool for reuse.
  keepAliveTimeoutMs: num(process.env.LLM_FETCH_KEEPALIVE_TIMEOUT_MS, 60_000),
};

const CONFIG = {
  enabled: process.env.LLM_FETCH_RETRY_DISABLED !== "1",
  // Time to wait for response headers on the FIRST attempt before treating the
  // connection as black-holed and retrying on a fresh one. Short prompts start
  // in ~1s (Anthropic thinking first byte ~1.3s), so 4s fails fast on a
  // black-hole. Each retry doubles the wait up to attemptTimeoutMaxMs: a long
  // prompt can need more than 4s before headers on every try, and a fixed budget
  // failed it eight times running (llm-attempt-timeout.ts).
  attemptTimeoutMs: num(process.env.LLM_FETCH_ATTEMPT_TIMEOUT_MS, 4_000),
  attemptTimeoutMaxMs: num(process.env.LLM_FETCH_ATTEMPT_TIMEOUT_MAX_MS, 30_000),
  // Total attempts (initial + retries). On a badly degraded egress 2–4 fresh
  // connects can black-hole before one sticks, so budget generously: P(all 8
  // fail) is small even at a 70% per-connect failure rate. Worst case ~3 min
  // with the growing timeout (4+8+16+30×5 s), but typical recovery is 2–3
  // attempts (~8–12s), and Mastra's own pRetry is a further backstop.
  maxAttempts: Math.max(1, Math.trunc(num(process.env.LLM_FETCH_MAX_ATTEMPTS, 8))),
  // Brief pause before reconnecting (a fresh source port is the point, not a
  // long backoff). Add jitter so concurrent runs don't retry in lockstep and
  // recreate the same NAT/connect burst every attempt.
  backoffMs: num(process.env.LLM_FETCH_RETRY_BACKOFF_MS, 150),
  backoffJitterMs: num(process.env.LLM_FETCH_RETRY_JITTER_MS, 750),
  // Limit only the connect-to-response-headers phase per LLM host. We release
  // the slot once headers arrive, so active streams can still run concurrently;
  // this just smooths fresh-connect bursts that otherwise black-hole together.
  connectConcurrency: Math.max(1, Math.trunc(num(process.env.LLM_FETCH_CONNECT_CONCURRENCY, 2))),
  // Limit active provider streams for the full response lifetime. This is the
  // physical guard for the egress: a single Mastra run can fan out into multiple
  // model calls, so the run scheduler is only a coarse backstop. Sized from the
  // box at boot (see runtime-limits.ts), overridable via LLM_FETCH_STREAM_CONCURRENCY.
  defaultStreamConcurrency: RUNTIME_LIMITS.llmFetchStreamConcurrency,
  hosts: [
    ...DEFAULT_LLM_HOSTS,
    ...(process.env.LLM_FETCH_RETRY_EXTRA_HOSTS ?? "")
      .split(",")
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean),
  ],
};
const PROXY_CONFIG = {
  url: process.env.LLM_PROXY_URL?.trim() || null,
  token: process.env.LLM_PROXY_TOKEN?.trim() || null,
  forwardProviderAuth: process.env.LLM_PROXY_FORWARD_PROVIDER_AUTH === "1",
};
const PRE_CONTENT_BUFFER_LIMIT_BYTES = 64 * 1024;

type FetchInput = Parameters<typeof fetch>[0];
type ReconnectTarget = {
  providerUrl: URL;
  streamHostname: string;
  connectHostname: string;
};

const originalFetch: typeof fetch = globalThis.fetch.bind(globalThis);

function requestUrl(input: FetchInput): URL | null {
  try {
    if (typeof input === "string") return new URL(input);
    if (input instanceof URL) return new URL(input.toString());
    return new URL((input as Request).url);
  } catch {
    return null;
  }
}

function isLlmHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return CONFIG.hosts.some((h) => host === h || host.endsWith(`.${h}`));
}

function maybeProxyRequest(
  input: FetchInput,
  init: RequestInit | undefined,
  providerUrl: URL,
): { input: FetchInput; init: RequestInit | undefined; connectHostname: string } {
  if (!PROXY_CONFIG.url) {
    return { input, init, connectHostname: providerUrl.hostname };
  }
  const proxyUrl = new URL(PROXY_CONFIG.url);
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
  if (!PROXY_CONFIG.forwardProviderAuth) {
    headers.delete("authorization");
    headers.delete("x-api-key");
    headers.delete("api-key");
    headers.delete("anthropic-api-key");
  }
  headers.set("x-funfo-llm-provider-url", providerUrl.toString());
  headers.set("x-funfo-llm-provider-host", providerUrl.hostname);
  headers.set("x-funfo-llm-provider-method", init?.method ?? (input instanceof Request ? input.method : "POST"));
  if (process.env.TENANT_ID) headers.set("x-funfo-tenant-id", process.env.TENANT_ID);
  if (PROXY_CONFIG.token) headers.set("x-funfo-llm-proxy-token", PROXY_CONFIG.token);
  return {
    input: proxyUrl,
    init: { ...init, method: init?.method ?? (input instanceof Request ? input.method : "POST"), headers },
    connectHostname: proxyUrl.hostname,
  };
}

/**
 * True only for streaming model requests. OpenAI / Anthropic set
 * `"stream":true` in the JSON body; Google encodes it in the URL
 * (`:streamGenerateContent` and/or `alt=sse`). When the request is given as a
 * `Request` object we cannot peek the body synchronously, so we treat it as
 * non-streaming and pass it through.
 */
function isStreamingRequest(input: FetchInput, init: RequestInit | undefined, url: URL): boolean {
  const pathAndQuery = `${url.pathname}${url.search}`;
  if (/streamGenerateContent/i.test(pathAndQuery) || /[?&]alt=sse(\b|&|$)/i.test(pathAndQuery)) {
    return true;
  }
  const body = init?.body;
  if (typeof body === "string" && body.includes('"stream":true')) return true;
  return false;
}

function describeError(err: unknown): string {
  if (err instanceof Error) {
    const cause = (err as { cause?: unknown }).cause;
    const code =
      (cause && typeof cause === "object" && "code" in cause
        ? String((cause as { code?: unknown }).code)
        : undefined) ?? (err as { code?: unknown }).code;
    return `${err.name}${code ? ` ${String(code)}` : ""}: ${err.message}`;
  }
  return String(err);
}

function errorCode(err: unknown): string | null {
  if (!err || typeof err !== "object") return null;
  const cause = (err as { cause?: unknown }).cause;
  if (cause && typeof cause === "object" && "code" in cause) {
    const code = (cause as { code?: unknown }).code;
    if (typeof code === "string") return code;
  }
  const code = (err as { code?: unknown }).code;
  return typeof code === "string" ? code : null;
}

function isRetryableConnectionError(err: unknown): boolean {
  const code = errorCode(err);
  if (
    code &&
    [
      "ECONNRESET",
      "ECONNREFUSED",
      "EPIPE",
      "ETIMEDOUT",
      "UND_ERR_SOCKET",
      "UND_ERR_CONNECT_TIMEOUT",
      "UND_ERR_HEADERS_TIMEOUT",
    ].includes(code)
  ) {
    return true;
  }
  if (err instanceof Error) {
    return (
      err.name === "TimeoutError" ||
      /terminated|fetch failed|socket|connection|reset|timeout/i.test(err.message)
    );
  }
  return false;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const connectSlots = new Map<
  string,
  { active: number; queue: Array<() => void> }
>();
const streamSlots = new Map<
  string,
  { active: number; queue: Array<() => void> }
>();

async function acquireSlot(
  slots: Map<string, { active: number; queue: Array<() => void> }>,
  key: string,
  limit: number,
): Promise<() => void> {
  if (!Number.isFinite(limit)) return () => undefined;
  const state = slots.get(key) ?? { active: 0, queue: [] };
  slots.set(key, state);

  if (state.active >= limit) {
    await new Promise<void>((resolve) => {
      state.queue.push(() => {
        state.active += 1;
        resolve();
      });
    });
  } else {
    state.active += 1;
  }

  let released = false;
  return () => {
    if (released) return;
    released = true;
    state.active = Math.max(0, state.active - 1);
    const next = state.queue.shift();
    if (next) {
      next();
      return;
    }
    if (state.active === 0) slots.delete(key);
  };
}

function streamConcurrencyForHost(hostname: string): number {
  const host = hostname.toLowerCase();
  const hostSpecific = positiveInt(
    process.env[`LLM_FETCH_STREAM_CONCURRENCY_${hostEnvSuffix(host)}`],
  );
  // Host-specific override wins; otherwise the box-derived default (always a
  // finite number now — see runtime-limits.ts), so streams are always bounded.
  return hostSpecific ?? CONFIG.defaultStreamConcurrency;
}

function acquireConnectSlot(hostname: string): Promise<() => void> {
  return acquireSlot(connectSlots, hostname, CONFIG.connectConcurrency);
}

function acquireStreamSlot(hostname: string): Promise<() => void> {
  return acquireSlot(streamSlots, hostname, streamConcurrencyForHost(hostname));
}

function retryDelayMs(): number {
  const jitter =
    CONFIG.backoffJitterMs > 0
      ? Math.floor(Math.random() * CONFIG.backoffJitterMs)
      : 0;
  return CONFIG.backoffMs + jitter;
}

function hasVisibleOrToolMarker(text: string): boolean {
  return (
    // Anthropic Messages API: hidden thinking deltas are intentionally still
    // retryable. Visible text or a tool-use block is the commit point.
    /"type"\s*:\s*"text_delta"/.test(text) ||
    /"type"\s*:\s*"input_json_delta"/.test(text) ||
    /"type"\s*:\s*"content_block_start"[\s\S]*"type"\s*:\s*"tool_use"/.test(text) ||
    // OpenAI Responses API: reasoning deltas are intentionally still retryable.
    // Visible text/refusal or a function call is the commit point.
    text.includes('"type":"response.output_text.delta"') ||
    text.includes('"type":"response.function_call_arguments.delta"') ||
    /"type"\s*:\s*"response\.output_item\.added"[\s\S]*"type"\s*:\s*"function_call"/.test(
      text,
    ) ||
    text.includes('"type":"response.refusal.delta"') ||
    // Google streaming responses do not use typed SSE events in the same way;
    // treat the first candidate payload as visible/actionable output.
    text.includes('"candidates"')
  );
}

type ResponseAttempt = {
  attempt: number;
  response: Response;
  reader: ReadableStreamDefaultReader<Uint8Array> | null;
  release: () => void;
  cleanup: () => void;
};

async function openResponseAttempt(
  input: FetchInput,
  init: RequestInit | undefined,
  target: ReconnectTarget,
  callerSignal: AbortSignal | null,
  attempt: number,
): Promise<ResponseAttempt> {
  const releaseStreamSlot = await acquireStreamSlot(target.streamHostname);
  const releaseConnectSlot = await acquireConnectSlot(target.connectHostname);
  if (callerSignal?.aborted) {
    releaseConnectSlot();
    releaseStreamSlot();
    throw (callerSignal.reason as Error) ?? new DOMException("aborted", "AbortError");
  }

  const attemptController = new AbortController();
  const onCallerAbort = () => attemptController.abort(callerSignal?.reason);
  if (callerSignal) callerSignal.addEventListener("abort", onCallerAbort, { once: true });
  const timer = setTimeout(
    () => attemptController.abort(new DOMException("time-to-headers exceeded", "TimeoutError")),
    attemptTimeoutMsFor(attempt, CONFIG.attemptTimeoutMs, CONFIG.attemptTimeoutMaxMs),
  );

  try {
    // For (url, init) calls the body is a re-sendable string; for a Request
    // object clone per attempt so a retry doesn't reuse a consumed body.
    const response =
      input instanceof Request
        ? await originalFetch(input.clone(), { ...init, signal: attemptController.signal })
        : await originalFetch(input, { ...init, signal: attemptController.signal });
    clearTimeout(timer);
    releaseConnectSlot();
    return {
      attempt,
      response,
      reader: response.body?.getReader() ?? null,
      release: releaseStreamSlot,
      cleanup: () => {
        if (callerSignal) callerSignal.removeEventListener("abort", onCallerAbort);
      },
    };
  } catch (err) {
    clearTimeout(timer);
    if (callerSignal) callerSignal.removeEventListener("abort", onCallerAbort);
    releaseConnectSlot();
    releaseStreamSlot();
    throw err;
  }
}

function closeAttempt(attempt: ResponseAttempt): void {
  try {
    attempt.reader?.releaseLock();
  } catch {
    // The reader may already be errored/released. Cleanup below is still needed.
  }
  attempt.cleanup();
  attempt.release();
}

async function openRetriedBodyAttempt(
  input: FetchInput,
  init: RequestInit | undefined,
  target: ReconnectTarget,
  callerSignal: AbortSignal | null,
  fromAttempt: number,
  firstError: unknown,
): Promise<ResponseAttempt> {
  let lastError = firstError;
  for (let attempt = fromAttempt + 1; attempt <= CONFIG.maxAttempts; attempt += 1) {
    console.warn(
      `[outbound-retry-fetch] host=${target.providerUrl.hostname} via=${target.connectHostname} attempt ${fromAttempt}/${CONFIG.maxAttempts} reset before first visible output/tool call (${describeError(lastError)}); retrying`,
    );
    const waitMs = retryDelayMs();
    if (waitMs > 0) await delay(waitMs);
    if (callerSignal?.aborted) {
      throw (callerSignal.reason as Error) ?? new DOMException("aborted", "AbortError");
    }
    try {
      return await openResponseAttempt(input, init, target, callerSignal, attempt);
    } catch (err) {
      if (callerSignal?.aborted || !isRetryableConnectionError(err) || attempt >= CONFIG.maxAttempts) {
        throw err;
      }
      lastError = err;
      fromAttempt = attempt;
    }
  }
  throw lastError ?? new Error("outbound-retry-fetch: exhausted before first visible output/tool call");
}

function responseWithRetryableBody(
  initial: ResponseAttempt,
  input: FetchInput,
  init: RequestInit | undefined,
  target: ReconnectTarget,
  callerSignal: AbortSignal | null,
): Response {
  if (!initial.reader) {
    closeAttempt(initial);
    return initial.response;
  }

  let active = initial;
  let visibleOrToolEmitted = false;
  let preContentBytes = 0;
  let preContentText = "";
  let preContentChunks: Uint8Array[] = [];
  let bodyRetryRecovered = false;
  let decoder = new TextDecoder();
  const releaseActive = () => closeAttempt(active);
  const resetPreContentBuffer = () => {
    preContentBytes = 0;
    preContentText = "";
    preContentChunks = [];
    decoder = new TextDecoder();
  };
  const flushPreContent = (controller: ReadableStreamDefaultController<Uint8Array>) => {
    for (const chunk of preContentChunks) controller.enqueue(chunk);
    resetPreContentBuffer();
  };
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      for (;;) {
        try {
          if (!active.reader) {
            releaseActive();
            controller.close();
            return;
          }
          const { done, value } = await active.reader.read();
          if (done) {
            if (!visibleOrToolEmitted && preContentChunks.length > 0) {
              flushPreContent(controller);
            }
            releaseActive();
            controller.close();
            return;
          }
          if (!visibleOrToolEmitted) {
            preContentChunks.push(value);
            preContentBytes += value.byteLength;
            preContentText += decoder.decode(value, { stream: true });
            if (
              hasVisibleOrToolMarker(preContentText) ||
              preContentBytes >= PRE_CONTENT_BUFFER_LIMIT_BYTES
            ) {
              visibleOrToolEmitted = true;
              flushPreContent(controller);
              if (bodyRetryRecovered) {
                console.info(
                  `[outbound-retry-fetch] recovered host=${target.providerUrl.hostname} via=${target.connectHostname} before first visible output/tool call on attempt ${active.attempt}/${CONFIG.maxAttempts}`,
                );
                bodyRetryRecovered = false;
              }
              return;
            }
            continue;
          }
          if (value.byteLength > 0 && bodyRetryRecovered) {
            console.info(
              `[outbound-retry-fetch] recovered host=${target.providerUrl.hostname} via=${target.connectHostname} on attempt ${active.attempt}/${CONFIG.maxAttempts}`,
            );
            bodyRetryRecovered = false;
          }
          controller.enqueue(value);
          return;
        } catch (err) {
          releaseActive();
          if (
            visibleOrToolEmitted ||
            callerSignal?.aborted ||
            active.attempt >= CONFIG.maxAttempts ||
            !isRetryableConnectionError(err)
          ) {
            controller.error(err);
            return;
          }
          try {
            active = await openRetriedBodyAttempt(
              input,
              init,
              target,
              callerSignal,
              active.attempt,
              err,
            );
            resetPreContentBuffer();
            bodyRetryRecovered = true;
          } catch (retryErr) {
            controller.error(retryErr);
            return;
          }
        }
      }
    },
    async cancel(reason) {
      try {
        await active.reader?.cancel(reason);
      } catch {
        // Ignore cancellation cleanup errors.
      } finally {
        releaseActive();
      }
    },
  });

  return new Response(body, {
    status: initial.response.status,
    statusText: initial.response.statusText,
    headers: initial.response.headers,
  });
}

async function fetchWithReconnect(
  input: FetchInput,
  init: RequestInit | undefined,
  target: ReconnectTarget,
): Promise<Response> {
  const callerSignal =
    init?.signal ?? (input instanceof Request ? input.signal : null) ?? null;
  let lastError: unknown;

  for (let attempt = 1; attempt <= CONFIG.maxAttempts; attempt += 1) {
    if (callerSignal?.aborted) {
      throw (callerSignal.reason as Error) ?? new DOMException("aborted", "AbortError");
    }

    try {
      const responseAttempt = await openResponseAttempt(input, init, target, callerSignal, attempt);
      if (attempt > 1) {
        console.info(
          `[outbound-retry-fetch] recovered host=${target.providerUrl.hostname} via=${target.connectHostname} on attempt ${attempt}/${CONFIG.maxAttempts}`,
        );
      }
      return responseWithRetryableBody(responseAttempt, input, init, target, callerSignal);
    } catch (err) {
      // A genuine caller cancellation must propagate, never retry.
      if (callerSignal?.aborted) throw err;
      lastError = err;
      if (attempt < CONFIG.maxAttempts) {
        console.warn(
          `[outbound-retry-fetch] host=${target.providerUrl.hostname} via=${target.connectHostname} attempt ${attempt}/${CONFIG.maxAttempts} stalled (${describeError(err)}); reconnecting`,
        );
        const waitMs = retryDelayMs();
        if (waitMs > 0) await delay(waitMs);
      }
    }
  }

  console.error(
    `[outbound-retry-fetch] host=${target.providerUrl.hostname} via=${target.connectHostname} exhausted ${CONFIG.maxAttempts} attempts; surfacing last error`,
  );
  throw lastError ?? new Error("outbound-retry-fetch: exhausted with no error");
}

const retryingFetch: typeof fetch = (input, rawInit) => {
  // Before anything else, and for every host: a header value outside the
  // ByteString range makes the request throw as it is built rather than fail
  // as HTTP, which takes the whole agent run down with it (header-safety.ts).
  const url = requestUrl(input);
  // Runs here because this is the one place the provider's request can be
  // reached, and it must not hinge on the retry kill switch either.
  const init = withAutomaticPromptCache(url, withThinkingBlockBinding(url, withSafeHeaders(rawInit)));
  if (!CONFIG.enabled || !url || !isLlmHost(url.hostname) || !isStreamingRequest(input, init, url)) {
    return originalFetch(input, init);
  }
  const proxied = maybeProxyRequest(input, init, url);
  return fetchWithReconnect(proxied.input, proxied.init, {
    providerUrl: url,
    streamHostname: url.hostname,
    connectHostname: proxied.connectHostname,
  });
};

/**
 * Install a pooled, keep-alive `undici` Agent as the process-global dispatcher.
 * Node's built-in `fetch` reads the same global dispatcher slot
 * (`Symbol.for('undici.globalDispatcher.1')`), so this transparently applies to
 * every outbound `fetch` — including the AI-SDK model calls — without per-call
 * wiring. Connection reuse is the primary egress fix; SO_KEEPALIVE keeps idle
 * sockets (and their NAT entries) alive.
 */
function installDispatcher(): void {
  if (!DISPATCHER_CONFIG.enabled) return;
  try {
    setGlobalDispatcher(
      new Agent({
        connections: DISPATCHER_CONFIG.connections,
        pipelining: 1,
        connect: {
          timeout: DISPATCHER_CONFIG.connectTimeoutMs,
          keepAlive: true,
          keepAliveInitialDelay: DISPATCHER_CONFIG.keepAliveInitialDelayMs,
        },
        keepAliveTimeout: DISPATCHER_CONFIG.keepAliveTimeoutMs,
        keepAliveMaxTimeout: 600_000,
        // The fetch wrapper owns time-to-headers + retry, so let undici defer
        // on slow headers. Leave bodyTimeout at undici's default (300s) as a
        // backstop for a truly dead post-headers stream.
        headersTimeout: 0,
      }),
    );
    console.info(
      `[outbound-retry-fetch] global dispatcher set (connections=${DISPATCHER_CONFIG.connections}, keepAlive=true initialDelay=${DISPATCHER_CONFIG.keepAliveInitialDelayMs}ms keepAliveTimeout=${DISPATCHER_CONFIG.keepAliveTimeoutMs}ms)`,
    );
  } catch (err) {
    console.error(
      `[outbound-retry-fetch] failed to set global dispatcher: ${(err as Error).message}`,
    );
  }
}

installDispatcher();

// Installed even when the retry layer is switched off: with the kill switch
// flipped, `retryingFetch` degrades to a plain pass-through (no proxying, no
// reconnect — exactly what an unpatched `fetch` did), but the header-safety
// pass still runs. A header value that can't be encoded fails a whole agent
// run, and that must not hinge on an unrelated egress flag.
globalThis.fetch = retryingFetch;
console.info(
  CONFIG.enabled
    ? `[outbound-retry-fetch] installed (attemptTimeout=${CONFIG.attemptTimeoutMs}ms growing to ${CONFIG.attemptTimeoutMaxMs}ms, maxAttempts=${CONFIG.maxAttempts}, connectConcurrency=${CONFIG.connectConcurrency}, streamConcurrencyAnthropic=${streamConcurrencyForHost("api.anthropic.com")}, retryJitter=${CONFIG.backoffJitterMs}ms, hosts=${CONFIG.hosts.join(",")})`
    : "[outbound-retry-fetch] retry disabled (LLM_FETCH_RETRY_DISABLED=1); header-safety pass only",
);
