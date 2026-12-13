import assert from "node:assert/strict";
import { test } from "node:test";

import { resolveProfileHtmlChange } from "./agent-admin";

// Strict-tool-schema models send `null` for every field they leave alone, so
// agent_update's profile handling must read null as "no change" — deleting the
// stored profile is only ever the explicit clear_profile_html flag. These pin
// that contract (a null once wiped a live agent's profile card).

test("null profileHtml is no change, not a clear", () => {
  assert.deepEqual(resolveProfileHtmlChange("agent_update", null, undefined), { save: false });
});

test("omitted profileHtml is no change", () => {
  assert.deepEqual(resolveProfileHtmlChange("agent_update", undefined, undefined), { save: false });
});

test("null profileHtml with clear_profile_html false is still no change", () => {
  assert.deepEqual(resolveProfileHtmlChange("agent_update", null, false), { save: false });
});

test("string profileHtml replaces the profile", () => {
  assert.deepEqual(resolveProfileHtmlChange("agent_update", "<h1>hi</h1>", undefined), {
    save: true,
    value: "<h1>hi</h1>",
  });
});

test("clear_profile_html deletes the profile", () => {
  assert.deepEqual(resolveProfileHtmlChange("agent_update", undefined, true), {
    save: true,
    value: null,
  });
});

test("clear_profile_html alongside a strict-schema null still deletes", () => {
  assert.deepEqual(resolveProfileHtmlChange("agent_update", null, true), {
    save: true,
    value: null,
  });
});

test("clear_profile_html plus a replacement profile is rejected", () => {
  assert.throws(
    () => resolveProfileHtmlChange("agent_update", "<h1>hi</h1>", true),
    /pass either profileHtml or clear_profile_html, not both/,
  );
});

// agent_list defaults to a summary projection: the roster's instructions were
// the dominant token cost of the old always-full listing, so a summary entry
// must carry NO instructions and no attached-id lists (counts only), while
// `query` still searches those hidden fields and reports where it hit via
// matched_on. detail:'full' keeps the old comparing-several shape.

import {
  agentQueryMatches,
  rankAgentsByWords,
  shapeAgentListEntries,
  summarizeAgentEntry,
} from "./agent-admin";

const rosterAgent = (over: Record<string, unknown> = {}) => ({
  slug: "yara",
  name: "Yara",
  description: "Handles Lark announcements",
  model: "openai/gpt-5.4-mini",
  status: "published" as const,
  instructions: "You post the weekly digest to Lark.",
  tool_names: ["lark_cli", "ask_user"],
  skill_names: ["agent-coaching"],
  subagent_slugs: [],
  someFutureField: "keep me on full entries",
  ...over,
});

test("summary entries carry counts, never instructions or attached-id lists", () => {
  const summary = summarizeAgentEntry(rosterAgent());
  assert.deepEqual(summary, {
    slug: "yara",
    name: "Yara",
    description: "Handles Lark announcements",
    model: "openai/gpt-5.4-mini",
    status: "published",
    tool_count: 2,
    skill_count: 1,
    subagent_count: 0,
  });
});

test("query matches instructions and tool ids case-insensitively, reporting where", () => {
  assert.deepEqual(agentQueryMatches(rosterAgent(), "LARK"), [
    "description",
    "instructions",
    "tool_names",
  ]);
  assert.equal(agentQueryMatches(rosterAgent(), "billing"), null);
});

test("shapeAgentListEntries filters by query and stays a summary", () => {
  const kept = shapeAgentListEntries(
    [rosterAgent(), rosterAgent({ slug: "kenji", name: "Kenji", description: null, instructions: "You reconcile invoices.", tool_names: [] })],
    { query: "digest" },
  );
  assert.deepEqual(
    kept.map((agent) => agent.slug),
    ["yara"],
  );
  assert.deepEqual(kept[0]!.matched_on, ["instructions"]);
  assert.ok(!("instructions" in kept[0]!), "a matched summary must still not ship instructions");
});

test("a synonym bag no agent holds whole falls back to word-by-word ranking", () => {
  const roster = [
    rosterAgent(),
    rosterAgent({
      slug: "rosa-1a2b3c4d",
      name: "Receptionist Rosa",
      description: "Answers the phone and takes messages",
      instructions: "You answer calls.",
      tool_names: ["phone_call"],
    }),
    rosterAgent({ slug: "kenji", name: "Kenji", description: null, instructions: "Route invoices to finance.", tool_names: [] }),
  ];
  const kept = shapeAgentListEntries(roster, {
    query: "receptionist front desk routing calls phone 受付",
  });
  assert.deepEqual(kept.map((agent) => agent.slug), ["rosa-1a2b3c4d"]);
  assert.deepEqual(kept[0]!.matched_on, ["name", "description", "tool_names", "instructions"]);
  assert.ok(!("instructions" in kept[0]!), "a word match is still a summary");
});

test("a whole-phrase hit wins over the word fallback, and one word never falls back", () => {
  const roster = [rosterAgent(), rosterAgent({ slug: "kenji", name: "Kenji", description: "Weekly digest editor" })];
  assert.deepEqual(
    shapeAgentListEntries(roster, { query: "weekly digest" }).map((agent) => agent.slug),
    ["yara", "kenji"],
  );
  assert.deepEqual(rankAgentsByWords(roster, "receptionist"), []);
});

test("detail:'full' keeps the whole config but drops per-agent assessments", () => {
  const entry = shapeAgentListEntries(
    [rosterAgent({ assessments: [{ id: "run-1" }], systemPrompt: "derived, drop me" })],
    { full: true },
  )[0] as Record<string, unknown>;
  assert.equal(entry!.instructions, "You post the weekly digest to Lark.");
  assert.equal(entry!.someFutureField, "keep me on full entries");
  assert.ok(!("assessments" in entry!), "assessments ride agent_get only");
  assert.ok(!("systemPrompt" in entry!), "derived fields stay stripped on full entries");
});

// An owner/admin sees another member's unshared private agent as a directory
// line: who it is, whose it is, which model — the model is theirs to change.

import { decorateAgentOwnership, hiddenAgentEntry, isConfigHiddenFor, type ActingScope } from "./agent-admin";

const adminScope: ActingScope = {
  all: true,
  uneditable: new Set(["yara"]),
  unreadable: new Set(["yara"]),
  meta: new Map([
    ["yara", { ownerUserId: "alice", ownerName: "Alice", runVisibility: "private", owned: false, granted: false }],
  ]),
};

test("a hidden agent's directory line carries its name and model, never its config", () => {
  const line = hiddenAgentEntry(rosterAgent({ systemPrompt: "derived", mcp_client_ids: ["freee"] }));
  assert.deepEqual(line, {
    slug: "yara",
    name: "Yara",
    description: "Handles Lark announcements",
    model: "openai/gpt-5.4-mini",
    status: "published",
    config_hidden: true,
  });
});

test("agent_list's query reaches only what a hidden line shows", () => {
  const hidden = [hiddenAgentEntry(rosterAgent())];
  assert.deepEqual(shapeAgentListEntries(hidden, { query: "digest", full: true }), []);
  const kept = shapeAgentListEntries(hidden, { query: "lark", full: true });
  assert.deepEqual(kept[0]!.matched_on, ["description"]);
  assert.equal((kept[0] as Record<string, unknown>).config_hidden, true);
});

test("only an owner/admin's unreadable agents are hidden lines, and their model stays changeable", () => {
  const member: ActingScope = { all: false, editable: new Set(), readable: new Set() };
  assert.equal(isConfigHiddenFor(adminScope, "yara"), true);
  assert.equal(isConfigHiddenFor(adminScope, "kenji"), false);
  assert.equal(isConfigHiddenFor(member, "yara"), false);
  const line = decorateAgentOwnership(hiddenAgentEntry(rosterAgent()), adminScope);
  assert.equal(line.owner_name, "Alice");
  assert.equal(line.can_edit, false);
  assert.equal(line.can_change_model, true);
});

// agent_create's model default inherits the CREATING agent's model — the
// caller's provider route is proven to work on this runtime, while the old
// hardcoded `openai/gpt-5.4-mini` could land on a lane with no credentials
// (e.g. a codex-subscription workspace). These pin the resolution ladder:
// explicit input > caller's model > DEFAULT_NEW_AGENT_MODEL.

import { createServer, type Server } from "node:http";
import { after } from "node:test";

import type { loadEnv } from "../config";
import { MODEL_LANES } from "../model-lanes";
import { newAgentModelOnCallerLane } from "./agent-admin";

const servers: Server[] = [];
after(() => { for (const s of servers) s.close(); });

async function adminStub(handler: (path: string) => { status: number; body: unknown }): Promise<ReturnType<typeof loadEnv>> {
  const server = createServer((req, res) => {
    const { status, body } = handler(req.url ?? "");
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  return { port, gatewaySecret: "test-secret" } as ReturnType<typeof loadEnv>;
}

async function modelForCaller(callerModel: string) {
  const env = await adminStub((path) => ({
    status: 200,
    body: path.endsWith("/admin/editor/agents/agent-manager")
      ? { agent: { slug: "agent-manager", model: callerModel } }
      : { error: "unexpected path" },
  }));
  return newAgentModelOnCallerLane(env, { agent: { agentId: "agent-manager" } });
}

test("a created agent starts on GPT-6.1 Terra on the caller's lane", async () => {
  assert.equal(await modelForCaller("codex/gpt-6.1-sol"), "codex/gpt-6.1-terra");
  assert.equal(await modelForCaller("codex/gpt-5.6-luna"), "codex/gpt-6.1-terra");
  assert.equal(await modelForCaller("openai/gpt-6.1-sol"), "openai/gpt-6.1-terra");
  // Both must be real ladder entries, or the new agent gets no overload fallback.
  assert.ok(MODEL_LANES.codex?.includes("codex/gpt-6.1-terra"));
  assert.ok(MODEL_LANES.openai?.includes("openai/gpt-6.1-terra"));
});

test("a caller on a lane without Terra passes on its own model", async () => {
  assert.equal(await modelForCaller("anthropic/claude-opus-5-5"), "anthropic/claude-opus-5-5");
});

test("newAgentModelOnCallerLane is null without an agent in context (system/CLI runs)", async () => {
  const env = await adminStub(() => ({ status: 200, body: {} }));
  assert.equal(await newAgentModelOnCallerLane(env, {}), null);
  assert.equal(await newAgentModelOnCallerLane(env, undefined), null);
});

test("newAgentModelOnCallerLane is null when the caller lookup fails", async () => {
  const env = await adminStub(() => ({ status: 500, body: { error: "boom" } }));
  assert.equal(await newAgentModelOnCallerLane(env, { agent: { agentId: "agent-manager" } }), null);
});

test("newAgentModelOnCallerLane is null when the caller has no usable model", async () => {
  const env = await adminStub(() => ({ status: 200, body: { agent: { slug: "agent-manager", model: "  " } } }));
  assert.equal(await newAgentModelOnCallerLane(env, { agent: { agentId: "agent-manager" } }), null);
});
