import assert from "node:assert/strict";
import { test } from "node:test";

import { applyAgentRowPatch } from "./agent-row-patch";

import type { RuntimeAgentRow, RuntimeAgentsResponse } from "@/components/shell/types";

function row(slug: string, extra: Partial<RuntimeAgentRow> = {}): RuntimeAgentRow {
  return {
    id: `id-${slug}`,
    slug,
    name: slug,
    description: "",
    instructions: "",
    status: "active",
    model: "openai/gpt-5.4-mini",
    can_edit: true,
    ...extra,
  } as RuntimeAgentRow;
}

function snapshot(...agents: RuntimeAgentRow[]): RuntimeAgentsResponse {
  return {
    agents,
    runtime: { ok: true, slugs: agents.map((a) => a.slug) },
  } as unknown as RuntimeAgentsResponse;
}

test("patches only the named row, leaving its other fields intact", () => {
  const current = snapshot(row("leader"), row("worker"));

  const next = applyAgentRowPatch(current, "worker", { model: "openai/gpt-5.4" });

  assert.equal(next?.agents[1].model, "openai/gpt-5.4");
  // Untouched fields survive: the patch describes one change, not a new row.
  assert.equal(next?.agents[1].name, "worker");
  assert.equal(next?.agents[1].can_edit, true);
  // And the other agent is not disturbed.
  assert.equal(next?.agents[0].model, "openai/gpt-5.4-mini");
});

test("does not mutate the cached snapshot in place", () => {
  const current = snapshot(row("worker"));

  const next = applyAgentRowPatch(current, "worker", { model: "openai/gpt-5.4" });

  assert.equal(current.agents[0].model, "openai/gpt-5.4-mini");
  assert.notEqual(next, current);
  assert.notEqual(next?.agents, current.agents);
});

test("an unknown slug is a no-op, not an insert", () => {
  const current = snapshot(row("worker"));

  const next = applyAgentRowPatch(current, "ghost", { model: "openai/gpt-5.4" });

  assert.equal(next, current);
  assert.equal(next?.agents.length, 1);
});

test("an empty cache stays empty", () => {
  assert.equal(applyAgentRowPatch(undefined, "worker", { model: "openai/gpt-5.4" }), undefined);
});
