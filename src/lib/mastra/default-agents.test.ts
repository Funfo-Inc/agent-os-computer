import assert from "node:assert/strict";
import { test } from "node:test";

import { SUPPORTED_LOCALES, type Locale } from "@/lib/i18n/locales";
import { codexEquivalentModel } from "@/lib/models/codex-migration";
import { ONBOARDING_SKILL_IDS, onboardingSkill } from "@/lib/onboarding/skill-copy";

import {
  AGENT_PROFILE_BASELINE_STYLE,
  DEFAULT_ADMIN_SLUG,
  DEFAULT_AGENT_BASE_TOOLS,
  DEFAULT_LEADER_INSTRUCTIONS,
  DEFAULT_LEADER_MODEL,
  DEFAULT_MASTRA_MODEL,
  DEFAULT_SPECIALIST_MODEL,
  AGENT_MANAGER_COPY,
  AGENT_MANAGER_INSTRUCTIONS_EN,
  PROJECT_MANAGER_COPY,
  PROJECT_MANAGER_INSTRUCTIONS_EN,
  agentManagerAgent,
  agentManagerCopy,
  defaultMastraAgents,
  memberAgents,
  projectManagerAgent,
} from "./default-agents";

// Guards the rule documented in AGENTS.md → "Localized default-agent seed
// prompts": the 管理者, Agent Manager, and Project Manager system prompts are
// each maintained as one variant per locale, and they must stay structurally in
// sync. These checks catch the common "edited English, forgot ja/zh" mistake
// without asserting on translated prose.

const LOCALES = SUPPORTED_LOCALES as readonly Locale[];

// `## ` section headers — translated text differs per locale, so we compare the
// COUNT (a dropped/added section is the failure we care about), not the words.
function sectionCount(text: string): number {
  return (text.match(/^## /gm) ?? []).length;
}

// Backtick-wrapped identifiers (tool names, model ids, env vars) are literal and
// must appear verbatim in every locale. Comparing the multiset across locales
// catches a token that was translated, dropped, or renamed in one variant.
function codeTokens(text: string): string[] {
  return [...text.matchAll(/`([^`]+)`/g)].map((m) => m[1]!).sort();
}

function adminInstructions(locale: Locale): string {
  const admin = defaultMastraAgents(locale)[0];
  assert.equal(
    admin?.slug,
    DEFAULT_ADMIN_SLUG,
    `${locale}: first seeded agent must be the 管理者 (slug ${DEFAULT_ADMIN_SLUG})`,
  );
  return admin!.instructions;
}

test("English 管理者 seed matches the exported canonical instructions", () => {
  assert.equal(adminInstructions("en"), DEFAULT_LEADER_INSTRUCTIONS);
});

test("every locale renders a non-empty, distinct 管理者 prompt", () => {
  const en = adminInstructions("en");
  for (const locale of LOCALES) {
    const text = adminInstructions(locale);
    assert.ok(text.trim().length > 0, `${locale}: 管理者 instructions must not be empty`);
    if (locale !== "en") {
      assert.notEqual(text, en, `${locale}: 管理者 prompt looks untranslated (identical to en)`);
    }
  }
});

test("管理者 prompt has the same section count in every locale", () => {
  const expected = sectionCount(adminInstructions("en"));
  for (const locale of LOCALES) {
    assert.equal(
      sectionCount(adminInstructions(locale)),
      expected,
      `${locale}: 管理者 prompt has a different number of "## " sections than en — a section was added or dropped in one locale`,
    );
  }
});

test("管理者 prompt uses identical code identifiers in every locale", () => {
  const expected = codeTokens(adminInstructions("en"));
  for (const locale of LOCALES) {
    assert.deepEqual(
      codeTokens(adminInstructions(locale)),
      expected,
      `${locale}: backtick-wrapped identifiers differ from en — keep tool names, model ids, and env vars verbatim across all locales`,
    );
  }
});

test("the agent computer roster is the 管理者 alone", () => {
  for (const locale of LOCALES) {
    const roster = defaultMastraAgents(locale);
    assert.deepEqual(
      roster.map((a) => a.slug),
      [DEFAULT_ADMIN_SLUG],
      `${locale}: only the 管理者 belongs to the agent computer — the Agent Manager and Project Manager are seeded per-member`,
    );
    const [admin] = roster;
    assert.equal(admin!.name, "管理者", `${locale}: admin display name is 管理者 everywhere`);
    assert.equal(admin!.model, "openai/gpt-6.2-sol", `${locale}: admin model`);
  }
});

// --- Project Manager ------------------------------------------------------

// The split is the whole point of seeding a second member agent: the Agent
// Manager decides what its owner's agents ARE, the Project Manager decides what
// they are WORKING ON. If the board tools drift back onto the admin (or the
// Agent Manager, which shares its toolset), scheduling an unattended agent run
// lands one sentence away from every "configure this worker" conversation.
test("Project and task tools live on the Project Manager, not the 管理者 or the Agent Manager", () => {
  const BOARD_TOOLS = [
    "project_create",
    "project_member_add",
    "project_member_remove",
    // Tasks for any agent the person may run (runtime 0.382.0; the
    // `task_*` board tools before that).
    "task_manage",
  ];
  const [am, pm] = memberAgents("user-123", "en");
  const admin = defaultMastraAgents("en")[0]!;
  for (const tool of BOARD_TOOLS) {
    assert.ok(pm!.tool_names.includes(tool), `Project Manager must carry ${tool}`);
    assert.ok(!admin.tool_names.includes(tool), `管理者 must not carry ${tool}`);
    assert.ok(!am!.tool_names.includes(tool), `Agent Manager must not carry ${tool}`);
  }
});

// Group tools (docs/plans/hq-channels.md amendment §3): the 管理者 and the
// Project Manager can speak in the groups, but the governed group-create grant
// — attachment IS the permission — seeds on the workspace 管理者 alone. The
// seeds use the pre-rename `feed_*` ids on purpose (see DEFAULT_GROUP_TOOLS):
// runtime images older than 0.123.0 reject `group_*`, newer ones alias.
test("group tools seed on the 管理者 and Project Manager; the create grant on the 管理者 alone", () => {
  const [am, pm] = memberAgents("user-123", "en");
  const admin = defaultMastraAgents("en")[0]!;
  for (const tool of ["feed_post", "feed_read"]) {
    assert.ok(admin.tool_names.includes(tool), `管理者 must carry ${tool}`);
    assert.ok(pm!.tool_names.includes(tool), `Project Manager must carry ${tool}`);
  }
  assert.ok(admin.tool_names.includes("feed_channel_create"), "管理者 carries the create grant");
  assert.ok(!pm!.tool_names.includes("feed_channel_create"), "Project Manager must not create groups");
  assert.ok(!am!.tool_names.includes("feed_channel_create"), "Agent Manager must not create groups");
});

// The prompts name the tools the model actually sees, which are the renamed
// ones — a leftover `feed_read` would send it looking for a tool that isn't
// in its list.
test("seeded prompts name the group tools, never the pre-rename feed_* ids", () => {
  for (const locale of SUPPORTED_LOCALES) {
    const [am, pm] = memberAgents("user-123", locale);
    const admin = defaultMastraAgents(locale)[0]!;
    for (const agent of [admin, am!, pm!]) {
      assert.doesNotMatch(agent.instructions, /feed_(post|read|channel_create)/, `${agent.slug} (${locale})`);
    }
    assert.match(admin.instructions, /`group_read`/, `管理者 (${locale}) names group_read`);
  }
});

// The three seeded agents sit on the frontier tier on purpose (they reconfigure
// agents, change Project access, and schedule unattended runs). Pinning it here
// means moving the default is a deliberate edit, not a drive-by.
test("all three seeded agents run on the frontier default model", () => {
  const admin = defaultMastraAgents("en")[0]!;
  const [am, pm] = memberAgents("user-123", "en");
  for (const agent of [admin, am!, pm!]) {
    assert.equal(agent.model, DEFAULT_LEADER_MODEL, `${agent.slug} model`);
  }
  assert.equal(DEFAULT_LEADER_MODEL, "openai/gpt-6.2-sol");
});

test("managers seed on GPT-6.2 Sol; specialists and agents created without a model on GPT-6.1 Terra", () => {
  assert.equal(DEFAULT_SPECIALIST_MODEL, "openai/gpt-6.1-terra");
  assert.equal(DEFAULT_MASTRA_MODEL, "openai/gpt-6.1-terra");
  // No floor fallback on the subscription: each default has a same-tier twin.
  assert.equal(codexEquivalentModel(DEFAULT_LEADER_MODEL), "codex/gpt-6.2-sol");
  assert.equal(codexEquivalentModel(DEFAULT_SPECIALIST_MODEL), "codex/gpt-6.1-terra");
  assert.equal(codexEquivalentModel(DEFAULT_MASTRA_MODEL), "codex/gpt-6.1-terra");
});

// Skills follow the job: the two agent-builders carry the agent-building set,
// and the Project Manager carries the board playbook and none of theirs.
test("each seeded agent carries the skills for its own job", () => {
  const admin = defaultMastraAgents("en")[0]!;
  const [am, pm] = memberAgents("user-123", "en");
  for (const builder of [admin, am!]) {
    assert.ok(builder.skill_names.includes("agent-coaching"), `${builder.slug} agent-coaching`);
    assert.ok(builder.skill_names.includes("new-agent"), `${builder.slug} new-agent`);
    assert.ok(!builder.skill_names.includes("project-management"), `${builder.slug} not project`);
  }
  assert.deepEqual(pm!.skill_names, ["project-management"]);
});

// `agent_run` shipped attached to nothing, and Project membership only grants it
// once an agent has joined a Project — so the workspace's own administrators
// could see the capability and not use it, and answered "ask the Lark Specialist
// yourself" instead of dispatching. Seeding it is the fix; pin it here.
test("every seeded agent can dispatch to a teammate", () => {
  const admin = defaultMastraAgents("en")[0]!;
  const [am, pm] = memberAgents("user-123", "en");
  for (const agent of [admin, am!, pm!]) {
    assert.ok(agent.tool_names.includes("agent_run"), `${agent.slug} agent_run`);
    // The background lane is gone: dispatch runs inline, so the collector
    // tools were retired and must not reappear on seeds (the runtime no
    // longer registers them).
    for (const tool of ["agent_run_status", "agent_run_cancel"]) {
      assert.ok(!agent.tool_names.includes(tool), `${agent.slug} must not carry ${tool}`);
    }
  }
});

// The 管理者's prompt used to forbid exactly this ("you do not invoke other
// agents as subagents in this thread"). A tool the stored instructions rule out
// is a tool that never gets called, so the seeded copy must not re-acquire that
// sentence in any locale.
test("no locale's 管理者 prompt forbids dispatch", () => {
  for (const locale of LOCALES) {
    const instructions = defaultMastraAgents(locale)[0]!.instructions;
    assert.ok(
      instructions.includes("agent_run"),
      `${locale}: 管理者 prompt must say when to hand work over`,
    );
    assert.ok(
      !/do not invoke other agents as subagents|サブエージェントとして呼び出すことはありません|作为子智能体调用/.test(
        instructions,
      ),
      `${locale}: 管理者 prompt still forbids dispatch`,
    );
  }
});

// The product map is nobody's job in particular, so the runtime lays it on
// every agent as a base skill instead of any seed listing it. A seed that names
// it again fails on tenants still running a pre-0.158.0 runtime (unknown id),
// and the pre-rename `funfo-platform` is retired.
test("no seed lists the product map", () => {
  for (const locale of LOCALES) {
    for (const agent of [...defaultMastraAgents(locale), ...memberAgents("user-123", locale)]) {
      for (const id of ["agent-os-platform", "funfo-platform"]) {
        assert.ok(!agent.skill_names.includes(id), `${locale} ${agent.slug} lists ${id}`);
      }
    }
  }
});

// skill_upsert rides the baseline (DEFAULT_AGENT_BASE_TOOLS): every agent —
// seeded or specialist — can capture a repeated process as a tenant-shared
// skill without routing the save through the 管理者.
test("every seeded agent can save a skill", () => {
  const admin = defaultMastraAgents("en")[0]!;
  const [am, pm] = memberAgents("user-123", "en");
  for (const agent of [admin, am!, pm!]) {
    assert.ok(agent.tool_names.includes("skill_upsert"), `${agent.slug} skill_upsert`);
  }
});

// The whole baseline, not just its headline members: every seed path goes
// through withDefaultAgentTools, so a baseline id missing from a seeded agent
// means a seed stopped using the helper.
test("every seeded agent carries the full baseline toolset", () => {
  const admin = defaultMastraAgents("en")[0]!;
  const [am, pm] = memberAgents("user-123", "en");
  for (const agent of [admin, am!, pm!]) {
    for (const tool of DEFAULT_AGENT_BASE_TOOLS) {
      assert.ok(agent.tool_names.includes(tool), `${agent.slug} ${tool}`);
    }
  }
});

test("the Project Manager cannot create or reconfigure agents", () => {
  const pm = projectManagerAgent("user-123", "en");
  // skill_upsert is intentionally absent here: it moved to the baseline every
  // agent carries (DEFAULT_AGENT_BASE_TOOLS) — writing shared skills is not
  // agent reconfiguration.
  for (const tool of ["agent_create", "agent_update", "agent_share"]) {
    assert.ok(!pm.tool_names.includes(tool), `Project Manager must not carry ${tool}`);
  }
  // …but it must be able to resolve people and agents to the ids every
  // membership and assignment call takes.
  assert.ok(pm.tool_names.includes("member_list"), "needs member_list for user_ids");
  assert.ok(pm.tool_names.includes("agent_list"), "needs agent_list for agent_slugs");
});

test("every locale has non-empty Project Manager copy, translated and profiled", () => {
  const en = PROJECT_MANAGER_COPY.en.instructions;
  assert.equal(en, PROJECT_MANAGER_INSTRUCTIONS_EN, "en copy is the exported canonical text");
  for (const locale of LOCALES) {
    const copy = PROJECT_MANAGER_COPY[locale];
    assert.ok(copy, `${locale}: Project Manager copy entry must exist`);
    assert.ok(copy.name.trim().length > 0, `${locale}: name must not be empty`);
    assert.ok(copy.description.trim().length > 0, `${locale}: description must not be empty`);
    assert.ok(copy.instructions.trim().length > 0, `${locale}: instructions must not be empty`);
    if (locale !== "en") {
      assert.notEqual(copy.instructions, en, `${locale}: prompt looks untranslated`);
    }
    const agent = projectManagerAgent("user-123", locale);
    assert.ok(
      (agent.profile_html ?? "").length > 0,
      `${locale}: Project Manager must seed a profile card`,
    );
  }
});

test("Project Manager prompt has the same shape in every locale", () => {
  const expectedSections = sectionCount(PROJECT_MANAGER_COPY.en.instructions);
  const expectedTokens = codeTokens(PROJECT_MANAGER_COPY.en.instructions);
  for (const locale of LOCALES) {
    const text = PROJECT_MANAGER_COPY[locale].instructions;
    assert.equal(
      sectionCount(text),
      expectedSections,
      `${locale}: Project Manager prompt has a different number of "## " sections than en`,
    );
    assert.deepEqual(
      codeTokens(text),
      expectedTokens,
      `${locale}: backtick-wrapped identifiers differ from en — keep tool ids, cron expressions, and status values verbatim`,
    );
  }
});

// The unattended-run warning is the one line whose absence is dangerous rather
// than merely untidy, so it is asserted directly in every locale.
test("Project Manager prompt warns about scheduled runs in every locale", () => {
  for (const locale of LOCALES) {
    const text = PROJECT_MANAGER_COPY[locale].instructions;
    assert.ok(text.includes("`cron`"), `${locale}: must document \`cron\``);
    assert.ok(text.includes("`start_at`"), `${locale}: must document \`start_at\``);
    assert.ok(
      text.includes("**"),
      `${locale}: the scheduled-run warning must stay bolded — it is the one line users must not skim`,
    );
  }
});

test("管理者 prompt carries the agent-profile rule and baseline style in every locale", () => {
  for (const locale of LOCALES) {
    const text = adminInstructions(locale);
    assert.ok(
      text.includes("`profileHtml`"),
      `${locale}: 管理者 prompt must instruct passing \`profileHtml\` on agent create/update`,
    );
    assert.ok(
      text.includes(AGENT_PROFILE_BASELINE_STYLE),
      `${locale}: 管理者 prompt must ship the baseline profile style block verbatim`,
    );
  }
});

// --- Agent Manager copy parity --------------------------------------------

test("English Agent Manager copy matches the exported canonical instructions", () => {
  assert.equal(agentManagerCopy("en").instructions, AGENT_MANAGER_INSTRUCTIONS_EN);
});

test("every locale has non-empty Agent Manager name, description, and instructions", () => {
  for (const locale of LOCALES) {
    const copy = AGENT_MANAGER_COPY[locale];
    assert.ok(copy, `${locale}: Agent Manager copy entry must exist`);
    assert.ok(copy.name.trim().length > 0, `${locale}: name must not be empty`);
    assert.ok(copy.description.trim().length > 0, `${locale}: description must not be empty`);
    assert.ok(copy.instructions.trim().length > 0, `${locale}: instructions must not be empty`);
  }
});

test("Agent Manager ja/zh instructions are actually translated (differ from en)", () => {
  const en = AGENT_MANAGER_COPY.en.instructions;
  for (const locale of LOCALES) {
    if (locale === "en") continue;
    assert.notEqual(
      AGENT_MANAGER_COPY[locale].instructions,
      en,
      `${locale}: Agent Manager instructions look untranslated (identical to en)`,
    );
  }
});

test("Agent Manager prompt has the same section count in every locale", () => {
  const expected = sectionCount(AGENT_MANAGER_COPY.en.instructions);
  for (const locale of LOCALES) {
    assert.equal(
      sectionCount(AGENT_MANAGER_COPY[locale].instructions),
      expected,
      `${locale}: Agent Manager prompt has a different number of "## " sections than en`,
    );
  }
});

test("Agent Manager prompt uses identical code identifiers in every locale", () => {
  const expected = codeTokens(AGENT_MANAGER_COPY.en.instructions);
  for (const locale of LOCALES) {
    assert.deepEqual(
      codeTokens(AGENT_MANAGER_COPY[locale].instructions),
      expected,
      `${locale}: Agent Manager backtick-wrapped identifiers differ from en — keep tool/model ids verbatim across all locales`,
    );
  }
});

test("Agent Manager prompt carries the agent-profile rule and baseline style in every locale", () => {
  for (const locale of LOCALES) {
    const text = AGENT_MANAGER_COPY[locale].instructions;
    assert.ok(
      text.includes("`profileHtml`"),
      `${locale}: Agent Manager prompt must instruct passing \`profileHtml\` on agent create/update`,
    );
    assert.ok(
      text.includes(AGENT_PROFILE_BASELINE_STYLE),
      `${locale}: Agent Manager prompt must ship the baseline profile style block verbatim`,
    );
  }
});

test("no manager's prompt asks for a plan file before replying, in any locale", () => {
  for (const locale of LOCALES) {
    const prompts = {
      管理者: defaultMastraAgents(locale)[0]!.instructions,
      "Agent Manager": AGENT_MANAGER_COPY[locale].instructions,
      "Project Manager": PROJECT_MANAGER_COPY[locale].instructions,
    };
    for (const [manager, prompt] of Object.entries(prompts)) {
      assert.doesNotMatch(
        prompt,
        /draft plans|下書き|草拟/i,
        `${locale} ${manager}: a manager told to draft first announces a stray file in its reply`,
      );
    }
  }
});

// `member-onboarding` also claims "get started", and offers an Excel exercise.
// The welcome group names that skill in its own per-run context, so this line
// only has to send everyone else to the setup conversation.
test("Agent Manager prompt sends 'get started' to personal-setup in every locale", () => {
  for (const locale of LOCALES) {
    assert.ok(
      AGENT_MANAGER_COPY[locale].instructions.includes("`personal-setup`"),
      `${locale}: Agent Manager prompt must name the personal-setup skill`,
    );
  }
});

// --- Per-member seeding ----------------------------------------------------

test("agentManagerAgent produces a deterministic per-user slug and admin toolset", () => {
  const a = agentManagerAgent("user-123", "en");
  const b = agentManagerAgent("user-123", "en");
  const c = agentManagerAgent("user-456", "en");
  assert.equal(a.slug, b.slug, "same user → same slug (idempotent seeding)");
  assert.notEqual(a.slug, c.slug, "different users → different slugs");
  // New seeds use the `agent-manager-` prefix (matches the display name);
  // members seeded before the rename keep their legacy `assistant-<hash>` row,
  // recognized and patched in place by ensureMemberAgents.
  assert.match(a.slug, /^agent-manager-[0-9a-f]{8}$/, "slug shape agent-manager-<shortHash>");
  assert.equal(a.name, "Agent Manager");
  assert.ok(a.tool_names.includes("agent_create"), "carries the admin toolset");
  assert.ok(a.skill_names.includes("agent-coaching"), "carries the coaching skill");
  assert.ok(a.profile_html && a.profile_html.length > 0, "ships a default profile card");
});

test("only the Agent Manager carries its locale's onboarding skill", () => {
  const onboardingIds = Object.values(ONBOARDING_SKILL_IDS);
  for (const locale of LOCALES) {
    assert.deepEqual(
      agentManagerAgent("user-123", locale).skill_names.filter((id) => onboardingIds.includes(id)),
      [ONBOARDING_SKILL_IDS[locale]],
    );
    assert.equal(projectManagerAgent("user-123", locale).skill_names.some((id) => onboardingIds.includes(id)), false);
    assert.equal(defaultMastraAgents(locale).some((agent) => agent.skill_names.some((id) => onboardingIds.includes(id))), false);
  }
});

test("onboarding skill keeps support skill identifiers unchanged across locales", () => {
  const expected = codeTokens(onboardingSkill("en").instructions);
  assert.ok(expected.includes("agent-os-platform"));
  assert.ok(expected.includes("agent-coaching"));
  assert.ok(expected.includes("new-agent"));
  for (const locale of LOCALES) {
    assert.deepEqual(codeTokens(onboardingSkill(locale).instructions), expected);
  }
});

// Per-member rather than one shared workspace agent: `project_manage` adds the
// CALLING agent to the new Project as an owner, so a single shared Project
// Manager would accumulate ownership of every Project anyone ever started.
test("projectManagerAgent produces a deterministic per-user slug", () => {
  const a = projectManagerAgent("user-123", "en");
  const b = projectManagerAgent("user-123", "en");
  const c = projectManagerAgent("user-456", "en");
  assert.equal(a.slug, b.slug, "same user → same slug (idempotent seeding)");
  assert.notEqual(a.slug, c.slug, "different users → different slugs");
  assert.match(a.slug, /^project-manager-[0-9a-f]{8}$/, "slug shape project-manager-<shortHash>");
});

test("memberAgents seeds exactly the Agent Manager and the Project Manager", () => {
  for (const locale of LOCALES) {
    const pair = memberAgents("user-123", locale);
    assert.deepEqual(
      pair.map((a) => a.slug),
      [agentManagerAgent("user-123", locale).slug, projectManagerAgent("user-123", locale).slug],
      `${locale}: a member starts with their Agent Manager and Project Manager`,
    );
    // No member agent may be workspace-shared by accident — both are seeded
    // `run_visibility='private'` by every caller, which only holds if the pair
    // stays per-user (a fixed slug would collide across members).
    for (const agent of pair) {
      assert.match(agent.slug, /-[0-9a-f]{8}$/, `${locale}: ${agent.slug} must be per-user`);
    }
  }
});
