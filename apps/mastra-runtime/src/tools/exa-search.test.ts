import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { agentScopedSecretKey, isSecretSetForAgent } from "../secrets.js";
import {
  exaAgentApiKeyName,
  exaAgentRunTool,
  exaContentsOptions,
  exaGetContentsTool,
  exaSearchOptions,
  exaWebSearchTool,
  parseExaNotices,
  pickExaApiKey,
} from "./exa-search.js";

// The per-agent Exa key is a two-package contract: the control plane WRITES
// `EXA_API_KEY__<SLUG>` into the runtime secret store
// (`agentScopedRuntimeSecretKey`, src/lib/api/runtime-secret-keys.ts) and these
// tools READ it. The literal name below is the contract — the control plane's
// own test pins the same string from its side, so a change to either
// normalizer fails one of the two.
const SLUG = "exa-research-a1b2c3";
const SCOPED = "EXA_API_KEY__EXA_RESEARCH_A1B2C3";

describe("per-agent Exa key naming", () => {
  it("uppercases the slug and replaces every non-alphanumeric run", () => {
    assert.equal(exaAgentApiKeyName(SLUG), SCOPED);
    assert.equal(agentScopedSecretKey("EXA_API_KEY", SLUG), SCOPED);
    // A dotted/spaced slug can't produce an invalid env name.
    assert.equal(exaAgentApiKeyName("my agent.v2"), "EXA_API_KEY__MY_AGENT_V2");
  });
});

describe("pickExaApiKey", () => {
  it("prefers the agent's own key over the workspace key", () => {
    const key = pickExaApiKey({ [SCOPED]: "agent-key", EXA_API_KEY: "workspace-key" }, SLUG);
    assert.equal(key, "agent-key");
  });

  it("falls back to the workspace key when the agent has none", () => {
    assert.equal(pickExaApiKey({ EXA_API_KEY: "workspace-key" }, SLUG), "workspace-key");
    // No calling agent at all (non-agent caller) still resolves the workspace key.
    assert.equal(pickExaApiKey({ EXA_API_KEY: "workspace-key" }, null), "workspace-key");
  });

  it("ignores a blank per-agent value instead of failing closed on it", () => {
    // A cleared key is stored as an empty string by some paths; treating it as
    // set would break an agent that still has a perfectly good workspace key.
    assert.equal(pickExaApiKey({ [SCOPED]: "   ", EXA_API_KEY: "workspace-key" }, SLUG), "workspace-key");
  });

  it("returns null when neither key is set", () => {
    assert.equal(pickExaApiKey({}, SLUG), null);
  });

  it("does not let one agent's key serve another", () => {
    assert.equal(pickExaApiKey({ [SCOPED]: "agent-key" }, "some-other-agent"), null);
  });
});

describe("isSecretSetForAgent", () => {
  it("counts a per-agent key for an override-capable secret", (t) => {
    t.after(() => {
      delete process.env[SCOPED];
    });
    process.env[SCOPED] = "agent-key";
    assert.equal(isSecretSetForAgent("EXA_API_KEY", SLUG), true);
    assert.equal(isSecretSetForAgent("EXA_API_KEY", "some-other-agent"), false);
  });

  it("never counts a per-agent form for a key no tool reads that way", (t) => {
    // Listing a key as per-agent-capable is what makes the auth-warning check
    // trust an agent-scoped value; an unlisted key must not be silenced by one.
    t.after(() => {
      delete process.env.OPENAI_API_KEY__EXA_RESEARCH_A1B2C3;
    });
    process.env.OPENAI_API_KEY__EXA_RESEARCH_A1B2C3 = "nope";
    assert.equal(isSecretSetForAgent("OPENAI_API_KEY", SLUG), false);
  });
});

describe("exa_agent_run input schema null tolerance", () => {
  // Codex-lane models emit explicit null for "omitted" (the agent_update
  // profileHtml footgun, #315). Observed live 2026-08-10: a run started with
  // output_schema:null silently lost its structured output. Every optional
  // field must accept null and mean "not provided".
  // The tool's inputSchema is a zod object at runtime; the createTool type
  // only exposes the standard-schema surface, so reach safeParse via a cast.
  const schema = exaAgentRunTool.inputSchema as unknown as {
    safeParse: (value: unknown) => { success: boolean };
  };

  it("accepts explicit nulls for every optional field", () => {
    const parsed = schema.safeParse({
      query: "find documented voice-AI deployments in Japan",
      output_schema: null,
      system_prompt: null,
      effort: null,
      run_id: null,
      wait_seconds: null,
    });
    assert.equal(parsed.success, true);
  });

  it("still rejects a call with neither query nor run_id value at execute time", async () => {
    await assert.rejects(
      // Runtime-shaped call: Mastra invokes execute(input, context).
      (exaAgentRunTool.execute as (i: unknown, c: unknown) => Promise<unknown>)(
        { query: null, run_id: null },
        {},
      ),
      /needs either a query|needs an Exa API key/,
    );
  });
});

// The tools' inputSchema is a zod object at runtime (see above).
type ParseResult = { success: boolean; data?: Record<string, unknown> };
const parseWith = (tool: { inputSchema?: unknown }) => (value: unknown) =>
  (tool.inputSchema as { safeParse: (v: unknown) => ParseResult }).safeParse(value);

describe("exa_web_search request (Exa 3.0)", () => {
  it("asks for auto search and dynamic highlights, with no fixed lengths or page text", () => {
    const options = exaSearchOptions({ query: "q" });
    assert.equal(options.type, "auto");
    assert.equal(options.numResults, 10);
    // `true`, not an object: a `maxCharacters` would opt out of Exa sizing
    // each page's highlights by relevance.
    assert.deepEqual(options.contents, { highlights: true });
  });

  it("passes a trimmed objective and drops a null or blank one", () => {
    assert.equal(exaSearchOptions({ query: "q", objective: "  rank vendor pages  " }).objective, "rank vendor pages");
    assert.equal("objective" in exaSearchOptions({ query: "q", objective: null }), false);
    assert.equal("objective" in exaSearchOptions({ query: "q", objective: "   " }), false);
  });

  it("cuts an over-long objective to Exa's cap instead of failing the search", () => {
    const options = exaSearchOptions({ query: "q", objective: "x".repeat(5000) });
    assert.equal(options.objective?.length, 4096);
  });

  it("maps the filters onto Exa's names", () => {
    const options = exaSearchOptions({
      query: "q",
      num_results: 5,
      category: "news",
      include_domains: ["a.com"],
      exclude_domains: ["b.com"],
      start_published_date: "2026-01-01",
      end_published_date: "2026-06-30",
    });
    assert.equal(options.numResults, 5);
    assert.equal(options.category, "news");
    assert.deepEqual(options.includeDomains, ["a.com"]);
    assert.deepEqual(options.excludeDomains, ["b.com"]);
    assert.equal(options.startPublishedDate, "2026-01-01");
    assert.equal(options.endPublishedDate, "2026-06-30");
  });

  it("strips a legacy `type` instead of rejecting the call", () => {
    // Agents that learned the old schema may still send type: "neural".
    const parsed = parseWith(exaWebSearchTool)({ query: "q", type: "neural", objective: null });
    assert.equal(parsed.success, true);
    assert.equal("type" in (parsed.data ?? {}), false);
  });
});

describe("exa_get_contents request (Exa 3.0)", () => {
  it("never sends the deprecated livecrawl, and leaves freshness to Exa by default", () => {
    const options = exaContentsOptions({ urls: ["https://example.com"] });
    assert.equal("livecrawl" in options, false);
    assert.equal("maxAgeHours" in options, false);
    assert.deepEqual(options.text, { maxCharacters: 6000 });
  });

  it("passes max_age_hours through, including the falsy 0 (always live)", () => {
    assert.equal(exaContentsOptions({ urls: ["https://example.com"], max_age_hours: 0 }).maxAgeHours, 0);
    assert.equal(exaContentsOptions({ urls: ["https://example.com"], max_age_hours: -1 }).maxAgeHours, -1);
    assert.equal("maxAgeHours" in exaContentsOptions({ urls: ["https://example.com"], max_age_hours: null }), false);
  });

  it("asks for highlights by query alone, without a fixed length", () => {
    const options = exaContentsOptions({
      urls: ["https://example.com"],
      highlights_query: "pricing tiers",
      include_text: false,
    });
    assert.deepEqual(options.highlights, { query: "pricing tiers" });
    assert.equal("text" in options, false);
  });

  it("still reads the body when nothing else was asked for", () => {
    const options = exaContentsOptions({ urls: ["https://example.com"], include_text: false });
    assert.deepEqual(options.text, { maxCharacters: 6000 });
  });

  it("strips a legacy `livecrawl` instead of rejecting the call", () => {
    const parsed = parseWith(exaGetContentsTool)({
      urls: ["https://example.com"],
      livecrawl: "always",
      max_age_hours: null,
    });
    assert.equal(parsed.success, true);
    assert.equal("livecrawl" in (parsed.data ?? {}), false);
  });
});

describe("parseExaNotices", () => {
  it("keeps each notice's message for the model", () => {
    const notices = parseExaNotices([
      { code: "RESTRICTIONS_RELAXED", path: "/query", message: "No results matched site:x.com, so it was removed." },
      { code: "OTHER", path: "/query", message: "  " },
      "junk",
    ]);
    assert.deepEqual(notices, ["No results matched site:x.com, so it was removed."]);
  });

  it("is empty when the response has none", () => {
    assert.deepEqual(parseExaNotices(undefined), []);
  });
});
