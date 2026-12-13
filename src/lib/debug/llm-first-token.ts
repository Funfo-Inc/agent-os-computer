/**
 * LLM first-token latency probe.
 *
 * Sends the SAME request shape the Mastra runtime sends for the `lark`
 * (Anthropic, extended thinking) and `leader` (OpenAI, reasoning summary)
 * agents, but issues it directly to the provider so we can measure:
 *
 *   - time to first response byte (TTFB)
 *   - time to first reasoning/thinking delta
 *   - time to first output-text delta
 *
 * The point is to run this from somewhere OTHER than the agent computer (e.g. a Vercel
 * function, or a laptop) and compare. If a provider streams its first thinking
 * token in a few seconds from Vercel but hangs ~70s from the agent computer, its
 * egress is the culprit — not the model.
 *
 * This module is framework-agnostic on purpose (no `server-only`, no Next
 * imports) so both the Route Handler and the CLI runner can share it.
 */

export type FirstTokenProbeOptions = {
  systemPrompt: string;
  userMessage?: string;
  /** Abort the probe after this many ms (records partial timings). */
  timeoutMs?: number;
};

export type ProbeTimings = {
  firstByteMs: number | null;
  firstReasoningMs: number | null;
  firstTextMs: number | null;
  doneMs: number | null;
  totalMs: number;
};

export type ProbeResult = {
  label: string;
  provider: "openai" | "anthropic";
  model: string;
  ok: boolean;
  httpStatus: number | null;
  error: string | null;
  timings: ProbeTimings;
  counts: { reasoningDeltas: number; textDeltas: number; events: number };
  firstReasoningSample: string | null;
  firstTextSample: string | null;
};

const DEFAULT_USER_MESSAGE =
  "Briefly: what is 17 * 23, and why? Reason step by step before answering. Do NOT call any tools.";

type JsonRecord = Record<string, unknown>;

type StreamProbeParams = {
  label: string;
  provider: "openai" | "anthropic";
  model: string;
  url: string;
  headers: Record<string, string>;
  body: unknown;
  timeoutMs: number;
  /** Return the reasoning/thinking delta text, or null if this event isn't one. */
  reasoningDelta: (event: JsonRecord) => string | null;
  /** Return the output-text delta text, or null if this event isn't one. */
  textDelta: (event: JsonRecord) => string | null;
  /** True when the stream signals completion. */
  isDone: (event: JsonRecord) => boolean;
};

function now(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}

async function runStreamProbe(params: StreamProbeParams): Promise<ProbeResult> {
  const result: ProbeResult = {
    label: params.label,
    provider: params.provider,
    model: params.model,
    ok: false,
    httpStatus: null,
    error: null,
    timings: {
      firstByteMs: null,
      firstReasoningMs: null,
      firstTextMs: null,
      doneMs: null,
      totalMs: 0,
    },
    counts: { reasoningDeltas: 0, textDeltas: 0, events: 0 },
    firstReasoningSample: null,
    firstTextSample: null,
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs);
  const start = now();

  try {
    const res = await fetch(params.url, {
      method: "POST",
      headers: params.headers,
      body: JSON.stringify(params.body),
      signal: controller.signal,
    });
    result.httpStatus = res.status;

    if (!res.ok || !res.body) {
      const text = await res.text().catch(() => "");
      result.error = `HTTP ${res.status}: ${text.slice(0, 600)}`;
      return result;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";

    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (result.timings.firstByteMs === null) {
        result.timings.firstByteMs = now() - start;
      }
      buf += decoder.decode(value, { stream: true });

      let nl: number;
      while ((nl = buf.indexOf("\n")) !== -1) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === "[DONE]") continue;

        let event: JsonRecord;
        try {
          event = JSON.parse(payload) as JsonRecord;
        } catch {
          continue;
        }
        result.counts.events += 1;

        const reasoning = params.reasoningDelta(event);
        if (reasoning !== null) {
          result.counts.reasoningDeltas += 1;
          if (result.timings.firstReasoningMs === null) {
            result.timings.firstReasoningMs = now() - start;
            result.firstReasoningSample = reasoning.slice(0, 160);
          }
        }

        const text = params.textDelta(event);
        if (text !== null) {
          result.counts.textDeltas += 1;
          if (result.timings.firstTextMs === null) {
            result.timings.firstTextMs = now() - start;
            result.firstTextSample = text.slice(0, 160);
          }
        }

        if (params.isDone(event)) {
          result.timings.doneMs = now() - start;
          result.ok = true;
          break;
        }
      }
      if (result.timings.doneMs !== null) break;
    }

    if (result.timings.doneMs === null) {
      // Stream ended without an explicit done marker but without error.
      result.ok = result.error === null;
    }
  } catch (err) {
    if (controller.signal.aborted) {
      result.error = `timeout after ${params.timeoutMs}ms (no completion)`;
    } else {
      result.error = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    }
  } finally {
    clearTimeout(timer);
    result.timings.totalMs = now() - start;
  }

  return result;
}

export async function probeOpenAI(args: {
  apiKey: string;
  model?: string;
  options: FirstTokenProbeOptions;
  label?: string;
}): Promise<ProbeResult> {
  const model = args.model ?? "gpt-5.5";
  return runStreamProbe({
    label: args.label ?? `openai:${model}`,
    provider: "openai",
    model,
    url: "https://api.openai.com/v1/responses",
    headers: {
      Authorization: `Bearer ${args.apiKey}`,
      "Content-Type": "application/json",
    },
    body: {
      model,
      input: [
        { role: "developer", content: args.options.systemPrompt },
        { role: "user", content: args.options.userMessage ?? DEFAULT_USER_MESSAGE },
      ],
      reasoning: { summary: "auto" },
      stream: true,
    },
    timeoutMs: args.options.timeoutMs ?? 75_000,
    reasoningDelta: (e) =>
      e.type === "response.reasoning_summary_text.delta" && typeof e.delta === "string"
        ? e.delta
        : null,
    textDelta: (e) =>
      e.type === "response.output_text.delta" && typeof e.delta === "string" ? e.delta : null,
    isDone: (e) =>
      e.type === "response.completed" ||
      e.type === "response.failed" ||
      e.type === "response.incomplete",
  });
}

export async function probeAnthropic(args: {
  apiKey: string;
  model?: string;
  maxTokens?: number;
  thinkingBudgetTokens?: number;
  options: FirstTokenProbeOptions;
  label?: string;
}): Promise<ProbeResult> {
  const model = args.model ?? "claude-sonnet-4-6";
  const maxTokens = args.maxTokens ?? 8192;
  const budget = args.thinkingBudgetTokens ?? 2048;
  return runStreamProbe({
    label: args.label ?? `anthropic:${model}:max${maxTokens}`,
    provider: "anthropic",
    model,
    url: "https://api.anthropic.com/v1/messages",
    headers: {
      "x-api-key": args.apiKey,
      "anthropic-version": "2023-06-01",
      "Content-Type": "application/json",
    },
    body: {
      model,
      max_tokens: maxTokens,
      thinking: { type: "enabled", budget_tokens: budget },
      system: args.options.systemPrompt,
      messages: [
        { role: "user", content: args.options.userMessage ?? DEFAULT_USER_MESSAGE },
      ],
      stream: true,
    },
    timeoutMs: args.options.timeoutMs ?? 75_000,
    reasoningDelta: (e) => {
      if (e.type !== "content_block_delta") return null;
      const delta = e.delta as JsonRecord | undefined;
      return delta?.type === "thinking_delta" && typeof delta.thinking === "string"
        ? delta.thinking
        : null;
    },
    textDelta: (e) => {
      if (e.type !== "content_block_delta") return null;
      const delta = e.delta as JsonRecord | undefined;
      return delta?.type === "text_delta" && typeof delta.text === "string" ? delta.text : null;
    },
    isDone: (e) => e.type === "message_stop",
  });
}

export type RunAllOptions = {
  openaiApiKey: string;
  anthropicApiKey: string | null;
  systemPrompt: string;
  userMessage?: string;
  timeoutMs?: number;
  /** Also run an Anthropic probe with the exact trace max_tokens (128000). */
  includeTraceMaxTokens?: boolean;
};

/**
 * Run the standard battery: OpenAI reasoning, Anthropic thinking (small
 * max_tokens), and optionally Anthropic thinking with the exact trace
 * max_tokens (128000) to isolate whether that parameter triggers the hang.
 */
export async function runFirstTokenBattery(opts: RunAllOptions): Promise<{
  origin: string;
  systemPromptChars: number;
  results: ProbeResult[];
}> {
  const options: FirstTokenProbeOptions = {
    systemPrompt: opts.systemPrompt,
    userMessage: opts.userMessage,
    timeoutMs: opts.timeoutMs,
  };

  const tasks: Array<Promise<ProbeResult>> = [
    probeOpenAI({ apiKey: opts.openaiApiKey, options, label: "openai gpt-5.5 (reasoning)" }),
  ];
  if (opts.anthropicApiKey) {
    tasks.push(
      probeAnthropic({
        apiKey: opts.anthropicApiKey,
        maxTokens: 8192,
        options,
        label: "anthropic sonnet-4-6 (thinking, max_tokens=8192)",
      }),
    );
    if (opts.includeTraceMaxTokens) {
      tasks.push(
        probeAnthropic({
          apiKey: opts.anthropicApiKey,
          maxTokens: 128000,
          options,
          label: "anthropic sonnet-4-6 (thinking, max_tokens=128000 [trace value])",
        }),
      );
    }
  }

  const results = await Promise.all(tasks);
  return {
    origin: "unknown",
    systemPromptChars: opts.systemPrompt.length,
    results,
  };
}
