import assert from "node:assert/strict";
import { test } from "node:test";

import { API_KEY_MODEL_GROUPS } from "@/lib/models/model-catalog";

import { publicId } from "./ids";
import {
  MODEL_PRICES,
  canonicalModel,
  findModelPrice,
  normalizeProvider,
  priceTokens,
  ratesFor,
} from "./model-prices";
import { renderEvent, renderTurn, type RenderContext } from "./render";
import {
  MAX_REPORTED_CALLS,
  emptyUsage,
  listPublicModelPrices,
  parseUsageQuery,
  parseUsageReport,
  renderUsage,
  renderUsageGroups,
  summarizeCalls,
  type ReportedCall,
  type StoredUsageRow,
  type SummaryRow,
} from "./usage-rules";

// ---------------------------------------------------------------------------
// Prices

test("every model an API key can run has a price", () => {
  const missing = API_KEY_MODEL_GROUPS.flatMap((group) => group.options)
    .map((option) => option.id)
    .filter((id) => {
      const [provider, ...model] = id.split("/");
      return (provider === "openai" || provider === "anthropic") && !findModelPrice(provider, model.join("/"));
    });
  // A new model in the catalog needs its price in model-prices.ts, or every
  // reply on it reports no cost.
  assert.deepEqual(missing, []);
});

test("a model is found however the agent computer spells it", () => {
  const sol = findModelPrice("openai", "gpt-6.1-sol");
  assert.equal(sol?.model, "gpt-6.1-sol");
  // The provider's own name for the call, Mastra's spelling, a dated snapshot, a full id.
  assert.equal(findModelPrice("openai.responses", "gpt-6.1-sol"), sol);
  assert.equal(findModelPrice("openai", "gpt-6-1-sol"), sol);
  assert.equal(findModelPrice("OpenAI.Responses", "GPT-6.1-Sol-2026-09-30"), sol);
  assert.equal(findModelPrice("openai", "gpt-6.1-sol-20260930"), sol);
  assert.equal(findModelPrice("openai", "openai/gpt-6.1-sol"), sol);
  assert.equal(findModelPrice("anthropic.messages", "claude-haiku-5-5")?.model, "claude-haiku-5-5");
  // Another company's model of the same name is not ours to price.
  assert.equal(findModelPrice("azure", "gpt-6.1-sol"), null);
  assert.equal(findModelPrice("openai", "gpt-9-new"), null);
});

test("a usage row is kept under the catalog's spelling, or what was sent", () => {
  assert.deepEqual(canonicalModel("openai.responses", "gpt-6-1-sol"), { provider: "openai", model: "gpt-6.1-sol" });
  assert.deepEqual(canonicalModel("OpenAI.Responses", "GPT-9-New"), { provider: "openai", model: "gpt-9-new" });
  assert.deepEqual(canonicalModel("", ""), { provider: "unknown", model: "unknown" });
  assert.equal(normalizeProvider("anthropic.messages"), "anthropic");
});

test("a call is priced by what kind of token each one was", () => {
  const sol = findModelPrice("openai", "gpt-6.1-sol")!;
  // 1,200 in: 900 from the cache, 100 written to it, 200 plain. 40 out.
  const cost = priceTokens(sol, { inputTokens: 1_200, cachedInputTokens: 900, cacheWriteTokens: 100, outputTokens: 40 });
  assert.equal(Math.round(cost * 1e9), Math.round(((200 * 2 + 900 * 0.1 + 100 * 2.5 + 40 * 10) / 1e6) * 1e9));
  // Counts that cannot be true never make a negative price.
  const odd = priceTokens(sol, { inputTokens: 100, cachedInputTokens: 500, cacheWriteTokens: 500, outputTokens: 0 });
  assert.equal(Math.round(odd * 1e9), Math.round(((100 * 0.1) / 1e6) * 1e9));
});

test("a long prompt is charged the long-prompt price for all of it", () => {
  const sol = findModelPrice("openai", "gpt-6.1-sol")!;
  assert.equal(ratesFor(sol, 272_000), sol.rates);
  assert.equal(ratesFor(sol, 272_001), sol.longPrompt?.rates);
  const short = priceTokens(sol, { inputTokens: 272_000, cachedInputTokens: 0, cacheWriteTokens: 0, outputTokens: 0 });
  const long = priceTokens(sol, { inputTokens: 272_001, cachedInputTokens: 0, cacheWriteTokens: 0, outputTokens: 0 });
  assert.ok(long > short * 1.9);
  const haiku = findModelPrice("anthropic", "claude-haiku-5-5")!;
  assert.equal(ratesFor(haiku, 100_001).input, 0.5);
  // The models with one price whatever the prompt.
  assert.equal(findModelPrice("anthropic", "claude-opus-5-5")?.longPrompt, null);
});

test("the price list reads as the table it is", () => {
  const list = listPublicModelPrices();
  assert.equal(list.currency, "USD");
  assert.equal(list.unit, "1M tokens");
  assert.match(list.as_of, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(list.models.length, MODEL_PRICES.length);
  assert.deepEqual(
    list.models.find((model) => model.id === "openai/gpt-6.1-sol"),
    {
      id: "openai/gpt-6.1-sol",
      provider: "openai",
      prices: { input: 2, cached_input: 0.1, cache_write: 2.5, output: 10 },
      long_prompt: { above_input_tokens: 272_000, prices: { input: 4, cached_input: 0.2, cache_write: 5, output: 15 } },
    },
  );
  assert.equal(list.models.find((model) => model.id === "anthropic/claude-sonnet-5-5")?.long_prompt, null);
  assert.equal(new Set(list.models.map((model) => model.id)).size, list.models.length);
});

// ---------------------------------------------------------------------------
// The agent computer's report

function call(patch: Partial<ReportedCall> = {}): ReportedCall {
  return {
    provider: "openai.responses",
    model: "gpt-6.1-sol",
    calls: 1,
    inputTokens: 1_200,
    cachedInputTokens: 900,
    cacheWriteTokens: 100,
    outputTokens: 40,
    reasoningTokens: 0,
    ...patch,
  };
}

test("a report is read as sent, and whatever is not a count is dropped", () => {
  assert.deepEqual(parseUsageReport({ calls: [call()] }), [call()]);
  assert.deepEqual(parseUsageReport(null), []);
  assert.deepEqual(parseUsageReport({}), []);
  assert.deepEqual(parseUsageReport({ calls: "many" }), []);
  assert.deepEqual(parseUsageReport({ calls: [null, "x", {}, { inputTokens: 0, outputTokens: 0 }] }), []);
  const [odd] = parseUsageReport({
    calls: [{ inputTokens: 100.4, outputTokens: "9", cachedInputTokens: 500, cacheWriteTokens: 500, reasoningTokens: 50, calls: -3 }],
  });
  assert.deepEqual(odd, {
    provider: "unknown",
    model: "unknown",
    calls: 1,
    inputTokens: 100,
    // A cache cannot hold more than was sent, nor reasoning more than was written.
    cachedInputTokens: 100,
    cacheWriteTokens: 0,
    outputTokens: 0,
    reasoningTokens: 0,
  });
  const many = parseUsageReport({ calls: Array.from({ length: MAX_REPORTED_CALLS + 50 }, () => call()) });
  assert.equal(many.length, MAX_REPORTED_CALLS);
});

test("a turn's calls become one row per model, each call priced on its own", () => {
  const rows = summarizeCalls([
    call(),
    call({ model: "gpt-6-1-sol", inputTokens: 1_500, cachedInputTokens: 1_200, cacheWriteTokens: 0, outputTokens: 90, reasoningTokens: 30 }),
    call({ provider: "anthropic.messages", model: "claude-haiku-5-5", inputTokens: 500, cachedInputTokens: 0, cacheWriteTokens: 0, outputTokens: 20 }),
  ]);
  assert.deepEqual(
    rows.map((row) => `${row.provider}/${row.model}`),
    ["anthropic/claude-haiku-5-5", "openai/gpt-6.1-sol"],
  );
  const sol = rows[1]!;
  assert.equal(sol.modelCalls, 2);
  assert.equal(sol.inputTokens, 2_700);
  assert.equal(sol.cachedInputTokens, 2_100);
  assert.equal(sol.cacheWriteTokens, 100);
  assert.equal(sol.outputTokens, 130);
  assert.equal(sol.reasoningTokens, 30);
  // 200 plain + 900 cached + 100 written + 40 out, then 300 plain + 1,200 cached + 90 out.
  const expected = (200 * 2 + 900 * 0.1 + 100 * 2.5 + 40 * 10 + 300 * 2 + 1_200 * 0.1 + 90 * 10) / 1e6;
  assert.equal(sol.costUsd, Math.round(expected * 1e10) / 1e10);
  assert.deepEqual(sol.calls, [
    [1, 1_200, 900, 100, 40],
    [1, 1_500, 1_200, 0, 90],
  ]);
});

test("one long prompt among short ones is the only one charged the long price", () => {
  const short = call({ inputTokens: 100_000, cachedInputTokens: 0, cacheWriteTokens: 0, outputTokens: 0 });
  const long = call({ inputTokens: 300_000, cachedInputTokens: 0, cacheWriteTokens: 0, outputTokens: 0 });
  const [row] = summarizeCalls([short, long]);
  assert.equal(row?.costUsd, (100_000 * 2 + 300_000 * 4) / 1e6);
  // Summed first, the two would look like one prompt of 400,000 and both be charged double.
  assert.notEqual(row?.costUsd, (400_000 * 4) / 1e6);
});

test("calls folded together are priced by their average prompt", () => {
  const [row] = summarizeCalls([call({ calls: 4, inputTokens: 400_000, cachedInputTokens: 0, cacheWriteTokens: 0, outputTokens: 0 })]);
  assert.equal(row?.modelCalls, 4);
  assert.equal(row?.costUsd, (400_000 * 2) / 1e6);
});

test("a model without a price is counted and not priced", () => {
  const [row] = summarizeCalls([call({ model: "gpt-9-new" })]);
  assert.equal(row?.model, "gpt-9-new");
  assert.equal(row?.inputTokens, 1_200);
  assert.equal(row?.costUsd, null);
});

// ---------------------------------------------------------------------------
// What a client reads

function stored(patch: Partial<StoredUsageRow> = {}): StoredUsageRow {
  return {
    provider: "openai",
    model: "gpt-6.1-sol",
    model_calls: 2,
    input_tokens: 2_700,
    cached_input_tokens: 2_100,
    cache_write_tokens: 100,
    output_tokens: 130,
    reasoning_tokens: 30,
    // Postgres hands numerics and big integers over as strings.
    cost_usd: "0.0027100000",
    ...patch,
  };
}

test("usage reads as a total with its models", () => {
  const usage = renderUsage([
    stored(),
    stored({ provider: "anthropic", model: "claude-haiku-5-5", model_calls: "1", input_tokens: "500", cached_input_tokens: 0, cache_write_tokens: 0, output_tokens: 20, reasoning_tokens: 0, cost_usd: "0.0000600000" }),
  ]);
  assert.deepEqual(usage, {
    input_tokens: 3_200,
    cached_input_tokens: 2_100,
    cache_write_tokens: 100,
    output_tokens: 150,
    reasoning_tokens: 30,
    total_tokens: 3_350,
    cache_rate: 0.6563,
    model_calls: 3,
    cost: { amount: 0.00277, currency: "USD" },
    models: [
      {
        model: "openai/gpt-6.1-sol",
        input_tokens: 2_700,
        cached_input_tokens: 2_100,
        cache_write_tokens: 100,
        output_tokens: 130,
        reasoning_tokens: 30,
        total_tokens: 2_830,
        cache_rate: 0.7778,
        model_calls: 2,
        cost: { amount: 0.00271, currency: "USD" },
      },
      {
        model: "anthropic/claude-haiku-5-5",
        input_tokens: 500,
        cached_input_tokens: 0,
        cache_write_tokens: 0,
        output_tokens: 20,
        reasoning_tokens: 0,
        total_tokens: 520,
        cache_rate: 0,
        model_calls: 1,
        cost: { amount: 0.00006, currency: "USD" },
      },
    ],
  });
});

test("no rows is no usage, and a total never leaves an unpriced model out", () => {
  assert.equal(renderUsage([]), null);
  assert.equal(renderUsage(null), null);
  const usage = renderUsage([stored(), stored({ model: "gpt-9-new", cost_usd: null })]);
  assert.equal(usage?.cost, null);
  assert.equal(usage?.input_tokens, 5_400);
  assert.deepEqual(usage?.models.map((model) => model.cost?.amount ?? null), [0.00271, null]);
  // A sum over many replies hides the ones that had no price, so the database says how many.
  assert.equal(renderUsage([stored({ unpriced_rows: 1 })])?.cost, null);
  assert.deepEqual(renderUsage([stored({ unpriced_rows: "0" })])?.cost, { amount: 0.00271, currency: "USD" });
});

test("nothing answered costs nothing", () => {
  const empty = emptyUsage();
  assert.equal(empty.total_tokens, 0);
  assert.equal(empty.cache_rate, null);
  assert.deepEqual(empty.cost, { amount: 0, currency: "USD" });
  assert.deepEqual(empty.models, []);
});

const UUID = "0f6b4d52-0c1e-4b61-9f0a-3f6f4f1d2a11";
const COMPUTER = "11111111-2222-4333-8444-555555555555";
const CONTEXT: RenderContext = { locale: "en", agentName: "Sales Sam", ownOrigins: ["https://www.agent-os.sh"] };
const TURN = { id: UUID, agent_slug: "sales-sam", status: "done", created_at: "2026-11-18T00:12:01Z", completed_at: "2026-11-18T00:12:30Z" };
const REPLY = { id: UUID, body: "482,300 yen", status: "complete", card: { state: "done", steps: [], status: null } };

test("the event that says a turn ended carries its usage", () => {
  const event = renderEvent(
    { id: UUID, type: "turn.completed", seq: 9, created_at: "2026-11-18T00:12:30Z", payload: { turn: TURN, message: REPLY, usage: [stored()] } as never },
    { computerId: COMPUTER, conversation: "grp_shinjuku", context: CONTEXT },
  );
  assert.equal(event.turn.usage?.input_tokens, 2_700);
  assert.equal(event.turn.usage?.cache_rate, 0.7778);
  assert.deepEqual(event.turn.usage?.cost, { amount: 0.00271, currency: "USD" });
  assert.equal(event.turn.usage?.models[0]?.model, "openai/gpt-6.1-sol");
});

test("usage is null on an event of a reply in progress, and when none was reported", () => {
  const running = renderEvent(
    { id: UUID, type: "turn.updated", seq: 3, created_at: "2026-11-18T00:12:09Z", payload: { turn: { ...TURN, status: "working" }, message: REPLY, usage: [stored()] } as never },
    { computerId: COMPUTER, conversation: "grp_shinjuku", context: CONTEXT },
  );
  assert.equal(running.turn.usage, null);
  // An event queued before the migration, or a turn that ended before it ran.
  for (const payload of [{ turn: TURN, message: REPLY }, { turn: TURN, message: REPLY, usage: null }]) {
    const ended = renderEvent(
      { id: UUID, type: "turn.completed", seq: 9, created_at: "2026-11-18T00:12:30Z", payload: payload as never },
      { computerId: COMPUTER, conversation: "grp_shinjuku", context: CONTEXT },
    );
    assert.equal(ended.turn.usage, null);
  }
});

test("a turn read back carries its usage", () => {
  const input = { turn: TURN, replies: [REPLY], computerId: COMPUTER, conversation: "grp_shinjuku", triggerMessage: "m_881", context: CONTEXT };
  assert.equal(renderTurn(input).usage, null);
  assert.equal(renderTurn({ ...input, usage: renderUsage([stored()]) }).usage?.total_tokens, 2_830);
});

// ---------------------------------------------------------------------------
// GET /usage

const NOW = new Date("2026-11-23T12:00:00Z");

function query(text: string) {
  return parseUsageQuery(new URLSearchParams(text), NOW);
}

test("usage is asked for the last 30 days unless a stretch is named", () => {
  const parsed = query("");
  assert.ok(parsed.ok);
  assert.deepEqual(parsed.query, {
    from: "2026-10-24T12:00:00.000Z",
    to: "2026-11-23T12:00:00.000Z",
    groupBy: null,
    computerId: null,
    conversation: null,
    agent: null,
    author: null,
    timezone: "UTC",
  });
  const named = query(
    `from=2026-11-01&to=2026-12-01T00:00:00%2B09:00&group_by=day&timezone=Asia/Tokyo&computer=${publicId("cmp", COMPUTER)}&conversation=grp_1&agent=gina&author=u_42`,
  );
  assert.ok(named.ok);
  assert.deepEqual(named.query, {
    from: "2026-11-01T00:00:00.000Z",
    to: "2026-11-30T15:00:00.000Z",
    groupBy: "day",
    computerId: COMPUTER,
    conversation: "grp_1",
    agent: "gina",
    author: "u_42",
    timezone: "Asia/Tokyo",
  });
});

test("a usage query that cannot be answered is refused with the reason", () => {
  const refused = (text: string) => {
    const parsed = query(text);
    assert.equal(parsed.ok, false, text);
    return parsed.ok ? "" : parsed.message;
  };
  assert.match(refused("from=yesterday"), /from must be a date/);
  assert.match(refused("to=11/23/2026"), /to must be a date/);
  assert.match(refused("from=2026-11-23&to=2026-11-01"), /before/);
  assert.match(refused("from=2025-01-01&to=2026-11-01"), /366 days/);
  assert.match(refused("group_by=week"), /group_by must be one of day, computer, conversation, agent, author, model/);
  assert.match(refused("computer=org_1"), /cmp_/);
  assert.match(refused("conversation=grp_1"), /needs computer/);
  assert.match(refused("timezone=Tokyo/Shinjuku"), /zone name/);
});

function summary(patch: Partial<SummaryRow>): SummaryRow {
  return { ...stored(), group_key: "", turns: 1, more: false, ...patch };
}

test("grouped usage names each group by what it was grouped by", () => {
  const byDay = renderUsageGroups("day", [
    summary({ group_key: "2026-11-21", turns: "2" }),
    summary({ group_key: "2026-11-21", turns: "2", provider: "anthropic", model: "claude-haiku-5-5", input_tokens: 500, cached_input_tokens: 0, output_tokens: 20, cost_usd: "0.00006" }),
    summary({ group_key: "2026-11-22", turns: 1 }),
  ]);
  assert.deepEqual(byDay.map((group) => [group.day, group.turns, group.models.length]), [
    ["2026-11-21", 2, 2],
    ["2026-11-22", 1, 1],
  ]);
  assert.equal(byDay[0]?.input_tokens, 3_200);

  const [conversation] = renderUsageGroups("conversation", [summary({ group_key: `${COMPUTER}:grp:with:colons` })]);
  assert.equal(conversation?.computer, publicId("cmp", COMPUTER));
  assert.equal(conversation?.conversation, "grp:with:colons");
  assert.equal(renderUsageGroups("computer", [summary({ group_key: COMPUTER })])[0]?.computer, publicId("cmp", COMPUTER));
  assert.equal(renderUsageGroups("agent", [summary({ group_key: "gina" })])[0]?.agent, "gina");
  assert.equal(renderUsageGroups("model", [summary({ group_key: "openai/gpt-6.1-sol" })])[0]?.model, "openai/gpt-6.1-sol");
  // A reply whose asker was not kept is still counted, under nobody.
  assert.deepEqual(
    renderUsageGroups("author", [summary({ group_key: "u_42" }), summary({ group_key: "" })]).map((group) => group.author),
    ["u_42", null],
  );
});
