import assert from "node:assert/strict";
import test from "node:test";
import { loadTokenUsageByAgent, TOKEN_INPUT_METRIC } from "./agent-token-usage";
import type { RuntimeFetch } from "./runtime-usage";

const window = { start: "2026-10-01T00:00:00Z", end: "2026-10-08T00:00:00Z" };
const group = (id: string | null, name: string, value: number) => ({
  dimensions: { rootEntityId: id, rootEntityName: name }, value,
});

test("queries by ID and keeps namesakes separate while combining renamed usage", async () => {
  const fetch: RuntimeFetch = async (path, init) => {
    assert.equal(path, "/api/observability/metrics/breakdown");
    const request = JSON.parse(init?.body as string);
    assert.deepEqual(request.groupBy, ["rootEntityId"]);
    assert.deepEqual(request.filters.timestamp, window);
    return Response.json({ groups: request.name[0] === TOKEN_INPUT_METRIC
      ? [group("agent-a", "Assistant", 100), group("agent-b", "Assistant", 200), group("agent-a", "Renamed", 50)]
      : [group("agent-b", "Assistant", 20), group("agent-a", "Renamed", 10), group("agent-c", "Assistant", 5)] });
  };
  const usage = await loadTokenUsageByAgent(fetch, window);
  assert.deepEqual(usage.map(({ slug, inputTokens, outputTokens, totalTokens }) => ({ slug, inputTokens, outputTokens, totalTokens })), [
    { slug: "agent-b", inputTokens: 200, outputTokens: 20, totalTokens: 220 },
    { slug: "agent-a", inputTokens: 150, outputTokens: 10, totalTokens: 160 },
    { slug: "agent-c", inputTokens: 0, outputTokens: 5, totalTokens: 5 },
  ]);
});

test("missing IDs stay unattributed instead of borrowing a namesake's slug", async () => {
  const usage = await loadTokenUsageByAgent(async () => Response.json({ groups: [
    group(null, "Assistant", 12), group("agent-a", "Assistant", 5), group(null, "Other", 8),
  ] }), window);
  assert.deepEqual(usage.map(({ slug, totalTokens }) => ({ slug, totalTokens })), [
    { slug: null, totalTokens: 40 }, { slug: "agent-a", totalTokens: 10 },
  ]);
});

test("does not silently show truncated results at the API group cap", async () => {
  await assert.rejects(loadTokenUsageByAgent(async () => Response.json({ groups:
    Array.from({ length: 1000 }, (_, i) => group(`agent-${i}`, "Assistant", 1)),
  }), window), /shorter range/);
});
