import assert from "node:assert/strict";
import { test } from "node:test";

import { readRunSurface } from "../agent-request-context";
import { ASSESSMENT_MODE_CONTEXT_KEY } from "../tools";
import { DEFAULT_NEW_AGENT_TOOLS } from "./agent-admin";
import {
  applyInstructionsEdit,
  connectionsFromCatalog,
  isSelfManageableTool,
  SELF_CAPABILITIES_TOOL_ID,
  SELF_DETACH_PROTECTED_TOOL_IDS,
  SELF_TOOLS_SYSTEM_PROMPT,
  SELF_UPDATE_TOOL_ID,
  selfCapabilitiesTool,
  selfUpdateTool,
} from "./self-tools";

// The tools' guards run before `loadEnv()` and before any HTTP, so every
// refusal below is exercised against the real tool bodies with no runtime
// configured — the same way the agentic loop calls them.

function rcWith(entries: Record<string, unknown>) {
  const map = new Map(Object.entries(entries));
  return { get: (key: string) => map.get(key) };
}

function contextWith(entries: Record<string, unknown>, agentId?: string) {
  return {
    requestContext: rcWith(entries),
    ...(agentId ? { agent: { agentId } } : {}),
  } as never;
}

const WEB = { session_id: "s-1", user_id: "u-1" };

function run(tool: typeof selfCapabilitiesTool | typeof selfUpdateTool) {
  const execute = tool.execute as unknown as (
    input: unknown,
    context: unknown,
  ) => Promise<unknown>;
  return (input: unknown, context: unknown) => execute(input, context);
}

// --- run surface ------------------------------------------------------------

test("a web chat turn is the only surface read as 'web'", () => {
  assert.equal(readRunSurface(rcWith(WEB)), "web");
});

test("a channel-originated turn is 'channel'", () => {
  const rc = rcWith({
    ...WEB,
    channel: { platform: "lark", isDM: true },
  });
  assert.equal(readRunSurface(rc), "channel");
});

test("task tickets, scheduled runs and agent_run dispatch are 'background'", () => {
  for (const markers of [
    { background_run_id: "run-1" },
    { trigger_kind: "task_ticket" },
    { trigger_kind: "agent_run_dispatch" },
  ]) {
    assert.equal(readRunSurface(rcWith({ ...WEB, ...markers })), "background");
  }
});

test("a system/CLI lane with no chat identity is 'background', not 'web'", () => {
  assert.equal(readRunSurface(rcWith({})), "background");
  assert.equal(readRunSurface(rcWith({ session_id: "s-1" })), "background");
  assert.equal(readRunSurface(rcWith({ user_id: "u-1" })), "background");
  assert.equal(readRunSurface(undefined), "background");
});

test("the hidden agent_assessment thread is 'assessment'", () => {
  const rc = rcWith({ ...WEB, [ASSESSMENT_MODE_CONTEXT_KEY]: true });
  assert.equal(readRunSurface(rc), "assessment");
});

test("readRunSurface's inlined assessment key matches the constant it stands in for", () => {
  // agent-request-context.ts spells the key out to stay free of runtime
  // imports; this is the pin that keeps the two literals together.
  assert.equal(ASSESSMENT_MODE_CONTEXT_KEY, "assessment_mode");
});

// --- surface gate on the tools themselves -----------------------------------

for (const [label, extra, expected] of [
  ["channel", { channel: { platform: "lark", isDM: true } }, /messaging channel/],
  ["background", { trigger_kind: "task_ticket" }, /unattended run/],
  ["assessment", { [ASSESSMENT_MODE_CONTEXT_KEY]: true }, /assessment test thread/],
] as const) {
  test(`${SELF_CAPABILITIES_TOOL_ID} refuses on a ${label} run`, async () => {
    await assert.rejects(
      run(selfCapabilitiesTool)({}, contextWith({ ...WEB, ...extra }, "mei")),
      expected,
    );
  });

  test(`${SELF_UPDATE_TOOL_ID} refuses on a ${label} run`, async () => {
    await assert.rejects(
      run(selfUpdateTool)({ attach_tools: ["gpt_ocr"] }, contextWith({ ...WEB, ...extra }, "mei")),
      expected,
    );
  });

  test(`${SELF_UPDATE_TOOL_ID} refuses an instruction change on a ${label} run`, async () => {
    for (const change of [
      { instructions_append: "Always quote prices in yen." },
      { instructions_edit: { old_text: "quote prices in dollars", new_text: "quote prices in yen" } },
    ]) {
      await assert.rejects(
        run(selfUpdateTool)(change, contextWith({ ...WEB, ...extra }, "mei")),
        expected,
      );
    }
  });
}

test("both tools refuse when no agent identity resolves", async () => {
  for (const tool of [selfCapabilitiesTool, selfUpdateTool] as const) {
    await assert.rejects(
      run(tool)({ attach_tools: ["gpt_ocr"] }, contextWith(WEB)),
      /only ever edits the agent that calls it/,
    );
  }
});

test("the bound agent_slug wins over context.agent on a subagent run", async () => {
  // Bound slug 'mei' vs a parent-supplied context.agent of 'leader': the
  // failure below must name the tool arguments, not a wrong-agent edit.
  await assert.rejects(
    run(selfUpdateTool)({}, contextWith({ ...WEB, agent_slug: "mei" }, "leader")),
    /nothing to change/,
  );
});

// --- argument sanity --------------------------------------------------------

test("an empty call names every field it would accept", async () => {
  await assert.rejects(
    run(selfUpdateTool)({}, contextWith(WEB, "mei")),
    /attach_tools, detach_tools, attach_skills, detach_skills, attach_bundles, detach_bundles, instructions_append, instructions_edit or instructions/,
  );
});

test("an unknown bundle id is refused with the ids there are", async () => {
  await assert.rejects(
    run(selfUpdateTool)({ attach_bundles: ["chrome"] }, contextWith(WEB, "mei")),
    /unknown bundle ids: chrome\. Bundle ids: browser, /,
  );
});

test("a bundle in both attach and detach is refused rather than guessed at", async () => {
  await assert.rejects(
    run(selfUpdateTool)({ attach_bundles: ["browser"], detach_bundles: ["browser"] }, contextWith(WEB, "mei")),
    /both attach_bundles and detach_bundles/,
  );
});

test("attach_bundles alone is something to change (it gets past the nothing-to-change gate)", async () => {
  await assert.rejects(
    run(selfUpdateTool)({ attach_bundles: ["browser"] }, contextWith(WEB, "mei")),
    (err: unknown) => !/nothing to change|unknown bundle/.test(String(err)),
  );
});

test("a tool id in both attach and detach is refused rather than guessed at", async () => {
  await assert.rejects(
    run(selfUpdateTool)(
      { attach_tools: ["gpt_ocr"], detach_tools: ["gpt_ocr"] },
      contextWith(WEB, "mei"),
    ),
    /both attach_tools and detach_tools/,
  );
});

test("a skill id in both attach and detach is refused rather than guessed at", async () => {
  await assert.rejects(
    run(selfUpdateTool)(
      { attach_skills: ["xlsx"], detach_skills: ["skills/xlsx/SKILL.md"] },
      contextWith(WEB, "mei"),
    ),
    /both attach_skills and detach_skills/,
  );
});

test("baseline tools cannot be self-detached", async () => {
  await assert.rejects(
    run(selfUpdateTool)({ detach_tools: ["ask_user"] }, contextWith(WEB, "mei")),
    /baseline every agent carries/,
  );
});

test("the protected set is exactly the baseline every agent is created with", () => {
  assert.deepEqual(
    [...SELF_DETACH_PROTECTED_TOOL_IDS].sort(),
    [...DEFAULT_NEW_AGENT_TOOLS].sort(),
  );
});

// --- instructions -----------------------------------------------------------

test("appending and replacing in one call is refused rather than guessed at", async () => {
  await assert.rejects(
    run(selfUpdateTool)(
      {
        instructions_append: "Always quote prices in yen.",
        instructions: "You are a careful assistant who always quotes prices in yen and cites sources.",
      },
      contextWith(WEB, "mei"),
    ),
    /either instructions_append .* or instructions/,
  );
});

test("a full replace too short to be a prompt is refused, pointing at the additive field", async () => {
  await assert.rejects(
    run(selfUpdateTool)({ instructions: "Be helpful." }, contextWith(WEB, "mei")),
    /replaces your ENTIRE stored prompt.*instructions_append/s,
  );
});

test("an edit combined with append or replace is refused rather than guessed at", async () => {
  const edit = { old_text: "quote prices in dollars", new_text: "quote prices in yen" };
  for (const extra of [
    { instructions_append: "Always cite sources." },
    { instructions: "You are a careful assistant who always quotes prices in yen and cites sources." },
  ]) {
    await assert.rejects(
      run(selfUpdateTool)({ instructions_edit: edit, ...extra }, contextWith(WEB, "mei")),
      /only one way of changing instructions/,
    );
  }
});

test("an edit whose old and new text are identical is refused as a non-change", async () => {
  await assert.rejects(
    run(selfUpdateTool)(
      { instructions_edit: { old_text: "Always cite sources.", new_text: "Always cite sources." } },
      contextWith(WEB, "mei"),
    ),
    /old_text and new_text are identical/,
  );
});

test("an edit with whitespace-only old_text is refused before any lookup", async () => {
  await assert.rejects(
    run(selfUpdateTool)(
      { instructions_edit: { old_text: "  ", new_text: "Always cite sources." } },
      contextWith(WEB, "mei"),
    ),
    /old_text is empty/,
  );
});

// --- applyInstructionsEdit (the pure core of instructions_edit) -------------

const STORED = [
  "You are Mei, the finance assistant.",
  "Quote every price in dollars and round to whole units.",
  "Cite the source ledger row for every figure.",
].join("\n\n");

test("a unique match is replaced in place, touching nothing around it", () => {
  const result = applyInstructionsEdit(
    STORED,
    "Quote every price in dollars and round to whole units.",
    "Quote every price in yen, tax included.",
  );
  assert.equal(result.outcome, "apply");
  assert.equal(
    (result as { next: string }).next,
    [
      "You are Mei, the finance assistant.",
      "Quote every price in yen, tax included.",
      "Cite the source ledger row for every figure.",
    ].join("\n\n"),
  );
});

test("an empty new_text deletes the old text", () => {
  const result = applyInstructionsEdit(STORED, "\n\nCite the source ledger row for every figure.", "");
  assert.equal(result.outcome, "apply");
  assert.equal(
    (result as { next: string }).next,
    "You are Mei, the finance assistant.\n\nQuote every price in dollars and round to whole units.",
  );
});

test("no match refuses and sends the agent back to the stored text, never a guess", () => {
  const result = applyInstructionsEdit(STORED, "Quote every price in euros", "Quote every price in yen");
  assert.equal(result.outcome, "refuse");
  assert.match((result as { message: string }).message, /was not found/);
  assert.match((result as { message: string }).message, new RegExp(SELF_CAPABILITIES_TOOL_ID));
});

test("a re-told correction whose edit already stands is a no-op, not a failure", () => {
  const result = applyInstructionsEdit(
    STORED,
    "Quote every price in euros and round to whole units.",
    "Quote every price in dollars and round to whole units.",
  );
  assert.equal(result.outcome, "already_applied");
});

test("an ambiguous match refuses with the count instead of picking a span", () => {
  const doubled = `${STORED}\n\nCite the source ledger row for every figure.`;
  const result = applyInstructionsEdit(doubled, "Cite the source ledger row", "Cite the ledger row id");
  assert.equal(result.outcome, "refuse");
  assert.match((result as { message: string }).message, /appears 2 times/);
});

test("an edit that guts the prompt refuses, pointing at the full-replace field", () => {
  const result = applyInstructionsEdit(STORED, STORED, "Be helpful.");
  assert.equal(result.outcome, "refuse");
  assert.match((result as { message: string }).message, /no longer a prompt.*instructions instead/s);
});

test("an edit that would blow past the instructions cap refuses", () => {
  const result = applyInstructionsEdit(
    `${"B".repeat(36_000)}UNIQUE MARKER${"C".repeat(3_000)}`,
    "UNIQUE MARKER",
    `UNIQUE MARKER${"D".repeat(2_000)}`,
  );
  assert.equal(result.outcome, "refuse");
  assert.match((result as { message: string }).message, /past the 40000 cap/);
});

test("a full replace of ordinary length gets past the argument gate", async () => {
  // Reaches the permission/HTTP layer instead — no runtime is configured
  // here, so anything but the length refusal proves the rail let it through.
  await assert.rejects(
    run(selfUpdateTool)(
      {
        instructions:
          "You are Mei, the finance assistant. Quote every price in yen, cite the source ledger row, and never guess at a figure you cannot find.",
      },
      contextWith(WEB, "mei"),
    ),
    (error: unknown) => !/too short to be one/.test(String(error)),
  );
});

// --- what an agent may grant itself ----------------------------------------

test("ordinary catalog tools are self-manageable", () => {
  for (const tool of [
    { id: "gpt_ocr", category: "Document processing" },
    { id: "brave_web_search", category: "Web research" },
    { id: "drive_upload", category: "Drive" },
    { id: "agent_run", category: "Agent delegation" },
  ]) {
    assert.equal(isSelfManageableTool(tool), true, tool.id);
  }
});

test("agent-administration tools are never self-manageable — that boundary is the Agent Manager's", () => {
  for (const tool of [
    { id: "agent_update", category: "Agent admin" },
    { id: "agent_create", category: "Agent admin" },
    { id: "agent_share", category: "Agent admin" },
    { id: "agent_assessment", category: "Agent admin" },
    { id: "member_list", category: "Agent admin" },
    { id: "tool_catalog_list", category: "Agent admin" },
  ]) {
    assert.equal(isSelfManageableTool(tool), false, tool.id);
  }
});

test("a recategorized admin tool is still refused by id", () => {
  assert.equal(isSelfManageableTool({ id: "agent_update", category: "Skills" }), false);
});

test("agent computer ops reports are refused by category and by adminOnly", () => {
  assert.equal(isSelfManageableTool({ id: "volume_report", category: "Agent computer ops" }), false);
  assert.equal(isSelfManageableTool({ id: "something_new", adminOnly: true }), false);
});

test("skill_upsert stays manageable even on a runtime that reports it as Agent admin", () => {
  assert.equal(isSelfManageableTool({ id: "skill_upsert", category: "Agent admin" }), true);
});

// --- guidance ---------------------------------------------------------------

test("the guidance names both tools, the next-turn rule and the boundaries", () => {
  assert.match(SELF_TOOLS_SYSTEM_PROMPT, new RegExp(SELF_CAPABILITIES_TOOL_ID));
  assert.match(SELF_TOOLS_SYSTEM_PROMPT, new RegExp(SELF_UPDATE_TOOL_ID));
  assert.match(SELF_TOOLS_SYSTEM_PROMPT, /NEXT turn/);
  assert.match(SELF_TOOLS_SYSTEM_PROMPT, /Agent Manager/);
  // The two rules that only exist because instructions became editable: a
  // replace is destructive, and instructions outlive this chat's surface.
  assert.match(SELF_TOOLS_SYSTEM_PROMPT, /overwrites/);
  assert.match(SELF_TOOLS_SYSTEM_PROMPT, /memory notes/);
  // The steering that exists because append-only prompts accrete layers of
  // contradicting rules: a correction edits the rule it corrects.
  assert.match(SELF_TOOLS_SYSTEM_PROMPT, /instructions_edit/);
  assert.match(SELF_TOOLS_SYSTEM_PROMPT, /never append a second rule that contradicts it/);
});

test("a connect request is the agreement to attach that service's tools, then show its card", () => {
  assert.match(SELF_TOOLS_SYSTEM_PROMPT, /request IS the agreement to attach that service's tools/);
  assert.match(SELF_TOOLS_SYSTEM_PROMPT, /request_connection/);
  // The reference for what to attach is the specialists' recipes, as data.
  assert.match(SELF_TOOLS_SYSTEM_PROMPT, /attach_recipe/);
  assert.match(SELF_TOOLS_SYSTEM_PROMPT, /Settings → Integrations/);
});

test("connections group the catalog by lane; website sign-ins stay out", () => {
  const groups = connectionsFromCatalog([
    { id: "slack_search_messages", label: "", description: "", lane: "slack", attached: true },
    { id: "slack_post_message", label: "", description: "", lane: "slack", attached: false },
    { id: "gws_pull_token", label: "", description: "", lane: "gws" },
    { id: "browser_fill_secret", label: "", description: "", lane: "browser-credential" },
    { id: "gpt_ocr", label: "", description: "" },
  ]);
  assert.deepEqual(groups, [
    { lane: "slack", tools: ["slack_search_messages", "slack_post_message"], attached: ["slack_search_messages"] },
    { lane: "gws", tools: ["gws_pull_token"], attached: [] },
  ]);
});

test("attach_recipe alone is something to change (it gets past the nothing-to-change gate)", async () => {
  // Refused later for the surface, not for being empty — proving the recipe
  // counts as a change on its own.
  await assert.rejects(
    selfUpdateTool.execute!({ attach_recipe: "gws" } as never, {} as never),
    (err: unknown) => !/nothing to change/.test(String(err)),
  );
});
