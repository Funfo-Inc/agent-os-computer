import { internalId, publicId } from "./ids";
import {
  MODEL_PRICES,
  MODEL_PRICES_AS_OF,
  MODEL_PRICE_CURRENCY,
  canonicalModel,
  findModelPrice,
  priceTokens,
  type ModelRates,
} from "./model-prices";

/**
 * A reply's token usage, from what the agent computer reports to what a
 * client reads (docs/client-api.md "Usage"):
 *
 *   the turn's `complete` call  ──►  `parseUsageReport`   (anything a caller could send)
 *                               ──►  `summarizeCalls`     (one row per model, priced)
 *                               ──►  `client_turn_usage`  (usage.ts)
 *                               ──►  `renderUsage`        (a turn, an event, a total)
 *
 * Pure: every step is testable without a database.
 */

/** Model calls one report may list. The agent computer folds what is past its own cap of 300. */
export const MAX_REPORTED_CALLS = 400;
/** No call is this large: a number past it is a mistake, not a count. */
const MAX_TOKENS = 2_000_000_000;

export type ReportedCall = {
  provider: string;
  model: string;
  /** Model calls this entry stands for (more than one once the agent computer folded them). */
  calls: number;
  inputTokens: number;
  cachedInputTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  reasoningTokens: number;
};

function count(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.min(Math.round(value), MAX_TOKENS) : 0;
}

function name(value: unknown): string {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, 120) : "unknown";
}

/**
 * The `usage` of a turn's `complete` call (`apps/mastra-runtime/src/turn-usage.ts`).
 * Tolerant: an entry that says nothing countable is dropped, never an error,
 * because the turn's end must go through whatever came with it.
 */
export function parseUsageReport(raw: unknown): ReportedCall[] {
  const list = (raw as { calls?: unknown } | null | undefined)?.calls;
  if (!Array.isArray(list)) return [];
  const calls: ReportedCall[] = [];
  for (const item of list.slice(0, MAX_REPORTED_CALLS)) {
    if (!item || typeof item !== "object") continue;
    const entry = item as Record<string, unknown>;
    const inputTokens = count(entry.inputTokens);
    const outputTokens = count(entry.outputTokens);
    if (inputTokens === 0 && outputTokens === 0) continue;
    const cachedInputTokens = Math.min(count(entry.cachedInputTokens), inputTokens);
    calls.push({
      provider: name(entry.provider),
      model: name(entry.model),
      calls: Math.max(1, Math.min(count(entry.calls), 100_000)),
      inputTokens,
      cachedInputTokens,
      cacheWriteTokens: Math.min(count(entry.cacheWriteTokens), inputTokens - cachedInputTokens),
      outputTokens,
      reasoningTokens: Math.min(count(entry.reasoningTokens), outputTokens),
    });
  }
  return calls;
}

/**
 * One model call as it is kept beside a row's totals, so a cost can be worked
 * out again exactly (a price added later, or one that was wrong):
 * `[calls, input, cached input, cache write, output]`.
 */
export type StoredCall = [calls: number, input: number, cachedInput: number, cacheWrite: number, output: number];

/** A turn's usage on one model. */
export type ModelUsageRow = {
  provider: string;
  model: string;
  modelCalls: number;
  inputTokens: number;
  cachedInputTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  /** Null when the model has no price in `model-prices.ts`. */
  costUsd: number | null;
  calls: StoredCall[];
};

/** Costs are kept to a ten-millionth of a cent, far below anything a bill shows. */
function roundCost(value: number): number {
  return Math.round(value * 1e10) / 1e10;
}

/** The calls of a turn as rows, one per model, each call priced by the size of its own prompt. */
export function summarizeCalls(calls: readonly ReportedCall[]): ModelUsageRow[] {
  const rows = new Map<string, ModelUsageRow>();
  for (const call of calls) {
    const { provider, model } = canonicalModel(call.provider, call.model);
    const key = `${provider}/${model}`;
    let row = rows.get(key);
    if (!row) {
      row = {
        provider,
        model,
        modelCalls: 0,
        inputTokens: 0,
        cachedInputTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 0,
        reasoningTokens: 0,
        costUsd: findModelPrice(provider, model) ? 0 : null,
        calls: [],
      };
      rows.set(key, row);
    }
    row.modelCalls += call.calls;
    row.inputTokens += call.inputTokens;
    row.cachedInputTokens += call.cachedInputTokens;
    row.cacheWriteTokens += call.cacheWriteTokens;
    row.outputTokens += call.outputTokens;
    row.reasoningTokens += call.reasoningTokens;
    row.calls.push([call.calls, call.inputTokens, call.cachedInputTokens, call.cacheWriteTokens, call.outputTokens]);
    const price = findModelPrice(provider, model);
    if (price && row.costUsd !== null) {
      // Several calls folded into one entry: the average prompt picks the rates.
      row.costUsd += priceTokens(price, call, call.inputTokens / call.calls);
    }
  }
  return [...rows.values()]
    .map((row) => ({ ...row, costUsd: row.costUsd === null ? null : roundCost(row.costUsd) }))
    .sort((a, b) => `${a.provider}/${a.model}`.localeCompare(`${b.provider}/${b.model}`));
}

// ---------------------------------------------------------------------------
// What a client reads

/** A usage row as stored or summed (`client_turn_usage`, `client_usage_summary`). */
export type StoredUsageRow = {
  provider: string;
  model: string;
  model_calls: number | string;
  input_tokens: number | string;
  cached_input_tokens: number | string;
  cache_write_tokens: number | string;
  output_tokens: number | string;
  reasoning_tokens: number | string;
  /** Postgres hands a `numeric` over as a string. */
  cost_usd: number | string | null;
  /** Rows without a price among the ones summed into this one. Absent on a single row. */
  unpriced_rows?: number | string | null;
};

export type PublicCost = { amount: number; currency: typeof MODEL_PRICE_CURRENCY };

export type PublicUsageNumbers = {
  /** Every input token, cached ones included. */
  input_tokens: number;
  /** Input read from the provider's cache. */
  cached_input_tokens: number;
  /** Input written to the provider's cache. */
  cache_write_tokens: number;
  /** Every output token, reasoning included. */
  output_tokens: number;
  reasoning_tokens: number;
  /** `input_tokens + output_tokens`. */
  total_tokens: number;
  /** The share of the input read from the cache, 0 to 1. Null when there was no input. */
  cache_rate: number | null;
  model_calls: number;
  /**
   * What the tokens cost at the provider's list price. Null when a model in
   * it has no price with us: a total that left part out would be wrong.
   */
  cost: PublicCost | null;
};

export type PublicModelUsage = PublicUsageNumbers & {
  /** `<provider>/<model>`, as in `GET /models`. */
  model: string;
};

export type PublicUsage = PublicUsageNumbers & { models: PublicModelUsage[] };

function int(value: number | string | null | undefined): number {
  const number = typeof value === "string" ? Number(value) : value;
  return typeof number === "number" && Number.isFinite(number) ? Math.max(0, Math.round(number)) : 0;
}

/** Money as a client reads it: USD to a millionth, which is the size of one cheap token. */
export function publicAmount(usd: number): number {
  return Math.round(usd * 1e6) / 1e6;
}

function numbers(input: {
  inputTokens: number;
  cachedInputTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  modelCalls: number;
  costUsd: number | null;
}): PublicUsageNumbers {
  return {
    input_tokens: input.inputTokens,
    cached_input_tokens: input.cachedInputTokens,
    cache_write_tokens: input.cacheWriteTokens,
    output_tokens: input.outputTokens,
    reasoning_tokens: input.reasoningTokens,
    total_tokens: input.inputTokens + input.outputTokens,
    cache_rate: input.inputTokens > 0 ? Math.round((input.cachedInputTokens / input.inputTokens) * 1e4) / 1e4 : null,
    model_calls: input.modelCalls,
    cost: input.costUsd === null ? null : { amount: publicAmount(input.costUsd), currency: MODEL_PRICE_CURRENCY },
  };
}

/** No usage at all, as a total: a stretch of time in which nothing was answered costs nothing. */
export function emptyUsage(): PublicUsage {
  return {
    ...numbers({
      inputTokens: 0,
      cachedInputTokens: 0,
      cacheWriteTokens: 0,
      outputTokens: 0,
      reasoningTokens: 0,
      modelCalls: 0,
      costUsd: 0,
    }),
    models: [],
  };
}

/** Usage rows as one total with its models. Null when there are none: nothing was reported. */
export function renderUsage(rows: readonly StoredUsageRow[] | null | undefined): PublicUsage | null {
  if (!rows || rows.length === 0) return null;
  const total = {
    inputTokens: 0,
    cachedInputTokens: 0,
    cacheWriteTokens: 0,
    outputTokens: 0,
    reasoningTokens: 0,
    modelCalls: 0,
    costUsd: 0 as number | null,
  };
  const models: PublicModelUsage[] = [];
  for (const row of rows) {
    const cost = row.cost_usd === null || row.cost_usd === undefined ? null : Number(row.cost_usd);
    // A sum over rows hides the ones that had no price: `unpriced_rows` says so.
    const priced = cost !== null && Number.isFinite(cost) && int(row.unpriced_rows) === 0;
    const one = {
      inputTokens: int(row.input_tokens),
      cachedInputTokens: int(row.cached_input_tokens),
      cacheWriteTokens: int(row.cache_write_tokens),
      outputTokens: int(row.output_tokens),
      reasoningTokens: int(row.reasoning_tokens),
      modelCalls: int(row.model_calls),
      costUsd: priced ? cost : null,
    };
    models.push({ model: `${row.provider}/${row.model}`, ...numbers(one) });
    total.inputTokens += one.inputTokens;
    total.cachedInputTokens += one.cachedInputTokens;
    total.cacheWriteTokens += one.cacheWriteTokens;
    total.outputTokens += one.outputTokens;
    total.reasoningTokens += one.reasoningTokens;
    total.modelCalls += one.modelCalls;
    total.costUsd = total.costUsd === null || one.costUsd === null ? null : total.costUsd + one.costUsd;
  }
  models.sort((a, b) => b.total_tokens - a.total_tokens || a.model.localeCompare(b.model));
  return { ...numbers(total), models };
}

// ---------------------------------------------------------------------------
// GET /usage

export const USAGE_GROUPS = ["day", "computer", "conversation", "agent", "author", "model"] as const;
export type UsageGroup = (typeof USAGE_GROUPS)[number];

/** The longest stretch one call may ask for. */
export const USAGE_MAX_RANGE_DAYS = 366;
/** When `from` is left out. */
export const USAGE_DEFAULT_RANGE_DAYS = 30;
/** Groups one answer carries. */
export const USAGE_MAX_GROUPS = 500;

export type UsageQuery = {
  from: string;
  to: string;
  groupBy: UsageGroup | null;
  /** `api_client_computers.id`, without its prefix. */
  computerId: string | null;
  conversation: string | null;
  agent: string | null;
  author: string | null;
  /** An IANA zone name: where a `day` starts. */
  timezone: string;
};

export type UsageQueryParse = { ok: true; query: UsageQuery } | { ok: false; message: string };

function instant(value: string): Date | null {
  // A bare day reads as its start in UTC, like `Date` does.
  if (!/^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:?\d{2})?)?$/.test(value)) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function knownTimezone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** The query of `GET /usage`, checked. `now` is passed in so the defaults are testable. */
export function parseUsageQuery(params: URLSearchParams, now: Date): UsageQueryParse {
  const refuse = (message: string): UsageQueryParse => ({ ok: false, message });
  const text = (key: string): string | null => {
    const value = params.get(key);
    return value !== null && value.trim() ? value.trim().slice(0, 200) : null;
  };

  const toText = text("to");
  const to = toText ? instant(toText) : now;
  if (!to) return refuse("to must be a date (2026-11-01) or a time (2026-11-01T00:00:00Z).");
  const fromText = text("from");
  const from = fromText ? instant(fromText) : new Date(to.getTime() - USAGE_DEFAULT_RANGE_DAYS * 86_400_000);
  if (!from) return refuse("from must be a date (2026-11-01) or a time (2026-11-01T00:00:00Z).");
  if (from.getTime() >= to.getTime()) return refuse("from must be before to.");
  if (to.getTime() - from.getTime() > USAGE_MAX_RANGE_DAYS * 86_400_000) {
    return refuse(`from and to may be at most ${USAGE_MAX_RANGE_DAYS} days apart.`);
  }

  const group = text("group_by");
  if (group !== null && !USAGE_GROUPS.includes(group as UsageGroup)) {
    return refuse(`group_by must be one of ${USAGE_GROUPS.join(", ")}.`);
  }

  const computer = text("computer");
  const computerId = computer ? internalId("cmp", computer) : null;
  if (computer && !computerId) return refuse("computer must be a cmp_… id.");
  const conversation = text("conversation");
  // A conversation id is the client's own, and only unique on one agent computer.
  if (conversation && !computerId) return refuse("conversation needs computer: a conversation id belongs to one agent computer.");

  const timezone = text("timezone") ?? "UTC";
  if (!knownTimezone(timezone)) return refuse("timezone must be a zone name such as Asia/Tokyo.");

  return {
    ok: true,
    query: {
      from: from.toISOString(),
      to: to.toISOString(),
      groupBy: group as UsageGroup | null,
      computerId,
      conversation,
      agent: text("agent"),
      author: text("author"),
      timezone,
    },
  };
}

/** One row of `client_usage_summary`: a group's usage on one model. */
export type SummaryRow = StoredUsageRow & {
  group_key: string;
  turns: number | string;
  more?: boolean | null;
};

export type PublicUsageGroup = PublicUsage & {
  /** Replies counted. */
  turns: number;
  day?: string;
  computer?: string;
  conversation?: string;
  agent?: string;
  /** The client's own id for who sent the message a reply answers. Null when it was not kept. */
  author?: string | null;
  model?: string;
};

function groupFields(groupBy: UsageGroup, key: string): Partial<PublicUsageGroup> {
  switch (groupBy) {
    case "day":
      return { day: key };
    case "computer":
      return { computer: publicId("cmp", key) };
    case "conversation":
      // `<computer uuid>:<the client's conversation id>`.
      return { computer: publicId("cmp", key.slice(0, 36)), conversation: key.slice(37) };
    case "agent":
      return { agent: key };
    case "author":
      return { author: key || null };
    case "model":
      return { model: key };
  }
}

/** The rows of a grouped summary as groups, in the order the database ranked them. */
export function renderUsageGroups(groupBy: UsageGroup, rows: readonly SummaryRow[]): PublicUsageGroup[] {
  const byKey = new Map<string, SummaryRow[]>();
  for (const row of rows) {
    const list = byKey.get(row.group_key);
    if (list) list.push(row);
    else byKey.set(row.group_key, [row]);
  }
  const groups: PublicUsageGroup[] = [];
  for (const [key, list] of byKey) {
    const usage = renderUsage(list);
    if (!usage) continue;
    groups.push({ ...groupFields(groupBy, key), turns: int(list[0]?.turns), ...usage });
  }
  return groups;
}

// ---------------------------------------------------------------------------
// GET /models

export type PublicRates = {
  /** Input that was not read from or written to the cache. */
  input: number;
  cached_input: number;
  cache_write: number;
  /** Output, reasoning included. */
  output: number;
};

export type PublicModelPrice = {
  /** `<provider>/<model>`, as a usage row names it. */
  id: string;
  provider: string;
  prices: PublicRates;
  /** A model call whose prompt has more input tokens than this is charged these prices for all of it. */
  long_prompt: { above_input_tokens: number; prices: PublicRates } | null;
};

function publicRates(rates: ModelRates): PublicRates {
  return { input: rates.input, cached_input: rates.cachedInput, cache_write: rates.cacheWrite, output: rates.output };
}

/** The price list a reply's cost is worked out with. */
export function listPublicModelPrices(): {
  currency: typeof MODEL_PRICE_CURRENCY;
  unit: "1M tokens";
  as_of: string;
  models: PublicModelPrice[];
} {
  return {
    currency: MODEL_PRICE_CURRENCY,
    unit: "1M tokens",
    as_of: MODEL_PRICES_AS_OF,
    models: MODEL_PRICES.map((price) => ({
      id: `${price.provider}/${price.model}`,
      provider: price.provider,
      prices: publicRates(price.rates),
      long_prompt: price.longPrompt
        ? { above_input_tokens: price.longPrompt.aboveInputTokens, prices: publicRates(price.longPrompt.rates) }
        : null,
    })),
  };
}
