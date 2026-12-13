/**
 * What a model call costs at its provider's public list price
 * (docs/client-api.md "Usage"). The client API prices every reply with this
 * table, so a client can bill its own users from what we report.
 *
 * **Where the numbers come from.** The providers' own price pages, read on
 * `MODEL_PRICES_AS_OF`:
 * https://developers.openai.com/api/docs/pricing (Standard) and
 * https://platform.claude.com/docs/en/about-claude/pricing. When a provider
 * changes a price, change it here and move the date: a reply is priced once,
 * when it ends, and keeps that cost.
 *
 * **Why the table is ours.** The agent computer's own estimate (Mastra's
 * bundled list) lags behind: on 2026-11-23 it had no price for four of the
 * fourteen models an agent can run on. It also prices an agent loop as one
 * call, which misses the long-prompt rate below.
 *
 * Pure: no database, no network.
 */

/** USD per million tokens. */
export type ModelRates = {
  /** Input that was not read from or written to the cache. */
  input: number;
  /** Input read from the provider's cache. */
  cachedInput: number;
  /**
   * Input written to the provider's cache, at the shortest cache lifetime the
   * provider sells (OpenAI 30 minutes, Anthropic 5 minutes). The usage a
   * provider reports does not say which lifetime was bought.
   */
  cacheWrite: number;
  /** Output, reasoning included. */
  output: number;
};

export type ModelPrice = {
  provider: "openai" | "anthropic";
  /** The model's id at its provider, as the model catalog writes it. */
  model: string;
  rates: ModelRates;
  /** A call whose prompt has more input tokens than this is charged these rates for all of it. */
  longPrompt: { aboveInputTokens: number; rates: ModelRates } | null;
};

export const MODEL_PRICES_AS_OF = "2026-11-23";
export const MODEL_PRICE_CURRENCY = "USD";

const OPENAI_LONG_PROMPT = 272_000;

function openai(
  model: string,
  base: [input: number, cachedInput: number, cacheWrite: number, output: number],
  long: [input: number, cachedInput: number, cacheWrite: number, output: number],
): ModelPrice {
  return {
    provider: "openai",
    model,
    rates: { input: base[0], cachedInput: base[1], cacheWrite: base[2], output: base[3] },
    longPrompt: {
      aboveInputTokens: OPENAI_LONG_PROMPT,
      rates: { input: long[0], cachedInput: long[1], cacheWrite: long[2], output: long[3] },
    },
  };
}

function anthropic(
  model: string,
  base: [input: number, cachedInput: number, cacheWrite: number, output: number],
  longPrompt: ModelPrice["longPrompt"] = null,
): ModelPrice {
  return {
    provider: "anthropic",
    model,
    rates: { input: base[0], cachedInput: base[1], cacheWrite: base[2], output: base[3] },
    longPrompt,
  };
}

export const MODEL_PRICES: readonly ModelPrice[] = [
  //      model            input  cached  write  output     long: input cached write output
  openai("gpt-6.2-sol", [2, 0.1, 2.5, 10], [4, 0.2, 5, 15]),
  // gpt-6.3-astra read on 2026-12-12: the same rates as 6.2 Astra.
  openai("gpt-6.3-astra", [8, 0.4, 10, 40], [16, 0.8, 20, 60]),
  openai("gpt-6.2-astra", [8, 0.4, 10, 40], [16, 0.8, 20, 60]),
  openai("gpt-6.1-sol", [2, 0.1, 2.5, 10], [4, 0.2, 5, 15]),
  openai("gpt-6.1-terra", [1, 0.05, 1.25, 5], [2, 0.1, 2.5, 7.5]),
  openai("gpt-6-sol", [2, 0.2, 2.5, 10], [4, 0.4, 5, 15]),
  openai("gpt-6-luna", [0.1, 0.01, 0.125, 0.5], [0.2, 0.02, 0.25, 0.75]),
  openai("gpt-6-astra", [10, 1, 12.5, 50], [20, 2, 25, 75]),
  openai("gpt-5.6-sol", [4, 0.4, 5, 20], [8, 0.8, 10, 30]),
  openai("gpt-5.6-luna", [0.2, 0.02, 0.25, 1.2], [0.4, 0.04, 0.5, 1.8]),
  openai("gpt-5.6-terra", [2, 0.2, 2.5, 12], [4, 0.4, 5, 18]),
  anthropic("claude-fable-5-2", [8, 0.2, 10, 40]),
  anthropic("claude-fable-5-1", [10, 0.25, 12.5, 50]),
  anthropic("claude-opus-5-5", [4, 0.2, 5, 20]),
  anthropic("claude-sonnet-5-5", [2, 0.1, 2.5, 10]),
  anthropic("claude-haiku-5-5", [0.1, 0.01, 0.125, 0.5], {
    aboveInputTokens: 100_000,
    rates: { input: 0.5, cachedInput: 0.05, cacheWrite: 0.625, output: 2.5 },
  }),
];

const PRICE_BY_ID = new Map(MODEL_PRICES.map((price) => [`${price.provider}/${price.model}`, price]));

/**
 * A model a message may ask for (`model` on `POST …/messages`): an id exactly
 * as `GET /models` lists it. Every model that can be asked for has a price,
 * so a reply on a chosen model always reports its cost.
 */
export function requestableModel(id: string): ModelPrice | null {
  return PRICE_BY_ID.get(id) ?? null;
}

/**
 * A provider as the agent computer names it, reduced to the company:
 * `openai.responses` and `openai` are both `openai`.
 */
export function normalizeProvider(provider: string): string {
  const name = provider.trim().toLowerCase();
  const dot = name.indexOf(".");
  return (dot > 0 ? name.slice(0, dot) : name) || "unknown";
}

/** One spelling for a model id: `gpt-6.1-sol` and `gpt-6-1-sol` are the same model. */
function slug(model: string): string {
  const name = model.trim().toLowerCase();
  const last = name.includes("/") ? name.slice(name.lastIndexOf("/") + 1) : name;
  return last.replace(/\./g, "-");
}

const DATED = /-(\d{4}-\d{2}-\d{2}|\d{8})$/;

const PRICE_BY_KEY = new Map(MODEL_PRICES.map((price) => [`${price.provider}/${slug(price.model)}`, price]));

/**
 * The price of a model as the agent computer reported it. It names a model
 * three ways: as the provider does (`gpt-6.1-sol`), with dashes for dots
 * (`gpt-6-1-sol`), and with the day of a dated snapshot at the end.
 */
export function findModelPrice(provider: string, model: string): ModelPrice | null {
  const company = normalizeProvider(provider);
  const name = slug(model);
  return PRICE_BY_KEY.get(`${company}/${name}`) ?? PRICE_BY_KEY.get(`${company}/${name.replace(DATED, "")}`) ?? null;
}

/**
 * The provider and model a usage row is kept under: the catalog's spelling
 * when the model has a price, what the agent computer sent otherwise.
 */
export function canonicalModel(provider: string, model: string): { provider: string; model: string } {
  const price = findModelPrice(provider, model);
  if (price) return { provider: price.provider, model: price.model };
  const name = model.trim().toLowerCase();
  return {
    provider: normalizeProvider(provider),
    model: (name.includes("/") ? name.slice(name.lastIndexOf("/") + 1) : name) || "unknown",
  };
}

export type PricedTokens = {
  /** Every input token, cached ones included. */
  inputTokens: number;
  cachedInputTokens: number;
  cacheWriteTokens: number;
  /** Every output token, reasoning included. */
  outputTokens: number;
};

/** The rates one call is charged: the long-prompt ones when its prompt is past the model's line. */
export function ratesFor(price: ModelPrice, promptTokens: number): ModelRates {
  return price.longPrompt && promptTokens > price.longPrompt.aboveInputTokens ? price.longPrompt.rates : price.rates;
}

/**
 * What these tokens cost in USD. `promptTokens` is the size of one call's
 * prompt, which picks the rates; for several calls summed it is their average.
 */
export function priceTokens(price: ModelPrice, tokens: PricedTokens, promptTokens: number = tokens.inputTokens): number {
  const rates = ratesFor(price, promptTokens);
  const cached = Math.min(tokens.cachedInputTokens, tokens.inputTokens);
  const written = Math.min(tokens.cacheWriteTokens, tokens.inputTokens - cached);
  const plain = tokens.inputTokens - cached - written;
  return (
    (plain * rates.input + cached * rates.cachedInput + written * rates.cacheWrite + tokens.outputTokens * rates.output) /
    1_000_000
  );
}
