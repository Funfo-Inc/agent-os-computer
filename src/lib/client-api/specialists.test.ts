import assert from "node:assert/strict";
import { test } from "node:test";

import { HUB_SPECIALIST_TEMPLATES } from "@/lib/specialists/templates";

import { CLIENT_LOCALES, parseAddAgent } from "./request";
import {
  agentAvatarUrl,
  agentInTheWay,
  agentOpenToClients,
  clientSpecialistTemplate,
  listPublicSpecialists,
  modelKeyName,
  planAddAgent,
  runsOnAPersonalSubscription,
  usesGoogleBusinessProfile,
  specialistAvatarSvg,
  type AgentForAdd,
} from "./specialists";

const ORIGIN = "https://www.agent-os.sh";

function specialist(id: string, locale: (typeof CLIENT_LOCALES)[number] = "en") {
  const found = listPublicSpecialists(locale, ORIGIN).find((entry) => entry.id === id);
  assert.ok(found, `${id} is in the list`);
  return found;
}

// The two coding specialists, which run on a person's own subscription, and
// Business Profile Ray, whose Google API another company's software may not use.
const NOT_THROUGH_THE_API = ["claude-code", "codex", "reviews"];

test("the list a client gets is the Talent pool without the two coding specialists and Business Profile Ray, in every language", () => {
  const hireable = HUB_SPECIALIST_TEMPLATES.filter((template) => !template.comingSoon).map((template) => template.slug);
  for (const id of NOT_THROUGH_THE_API) assert.ok(hireable.includes(id), `${id} is still a specialist of the Talent pool`);
  // Exactly those three are left out: nothing else goes missing with them.
  const pool = hireable.filter((id) => !NOT_THROUGH_THE_API.includes(id));
  assert.equal(pool.length, hireable.length - 3);
  assert.ok(pool.length >= 30, "the Talent pool is not empty");
  for (const locale of CLIENT_LOCALES) {
    const list = listPublicSpecialists(locale, ORIGIN);
    assert.deepEqual(list.map((entry) => entry.id), pool, locale);
    assert.equal(new Set(list.map((entry) => entry.id)).size, list.length, "no id twice");
    for (const entry of list) {
      assert.ok(entry.name.trim().length > 0, `${entry.id} has a name in ${locale}`);
      assert.ok(entry.description.trim().length > 0, `${entry.id} has a description in ${locale}`);
      assert.ok(entry.category.length > 0);
      assert.equal(entry.avatar_url, `${ORIGIN}/api/v1/specialists/${entry.id}/avatar`);
    }
  }
});

test("names and descriptions come in the language asked for", () => {
  assert.equal(specialist("meeting-minutes", "en").name, "Meeting Minutes Emma");
  assert.equal(specialist("meeting-minutes", "ja").name, "議事録 Emma");
  assert.equal(specialist("meeting-minutes", "zh-CN").name, "会议纪要 Emma");
  assert.notEqual(specialist("meeting-minutes", "ja").description, specialist("meeting-minutes", "en").description);
});

test("a specialist says which accounts and keys it works with", () => {
  // Reached two ways (its data tools and its receipt upload), shown once.
  assert.deepEqual(specialist("freee").connections, [{ service: "freee", label: "freee" }]);
  assert.equal(specialist("moneyforward").connections.length, 2, "two Money Forward products, two accounts");
  assert.deepEqual(specialist("google-calendar-docs").connections, [{ service: "gws", label: "Google Workspace" }]);
  assert.deepEqual(specialist("diagram").connections, []);
  assert.deepEqual(specialist("image-gen").keys, [{ name: "OPENAI_API_KEY", required: true }]);
  assert.deepEqual(specialist("exa-research").keys, [{ name: "EXA_API_KEY", required: false }]);
  for (const entry of listPublicSpecialists("en", ORIGIN)) {
    const labels = entry.connections.map((connection) => connection.label.toLowerCase());
    assert.equal(new Set(labels).size, labels.length, `${entry.id} names no service twice`);
  }
});

test("a specialist with a command-line tool says adding it takes an install", () => {
  assert.equal(specialist("lark").setup, "install");
  assert.equal(specialist("gws").setup, "install");
  assert.equal(specialist("freee").setup, "instant");
});

test("Claude Code Cody, Codex Ada and Business Profile Ray are not reachable through the API", () => {
  for (const id of NOT_THROUGH_THE_API) {
    for (const locale of CLIENT_LOCALES) {
      assert.ok(!listPublicSpecialists(locale, ORIGIN).some((entry) => entry.id === id), `${id} is not in the list (${locale})`);
    }
    assert.equal(clientSpecialistTemplate(id), null, `${id} cannot be added`);
    assert.equal(specialistAvatarSvg(id), null);
    // One its owner added in the web app has no picture at an address that answers 404.
    assert.equal(agentAvatarUrl(ORIGIN, { templateId: id }), null);
  }

  assert.equal(runsOnAPersonalSubscription(["shell", "claude_code_pull_token", "github_pull_token"]), true);
  assert.equal(runsOnAPersonalSubscription(["codex_pull_token"]), true);
  assert.equal(runsOnAPersonalSubscription(["github_pull_token", "gws_gmail_search"]), false);
  assert.equal(runsOnAPersonalSubscription([]), false);
  assert.equal(runsOnAPersonalSubscription(null), false);

  assert.equal(usesGoogleBusinessProfile(["gbp_list_reviews"]), true);
  assert.equal(usesGoogleBusinessProfile(["shell", "gbp_performance"]), true);
  assert.equal(usesGoogleBusinessProfile(["gws_gmail_search", "facebook_post"]), false);
  assert.equal(usesGoogleBusinessProfile(null), false);

  // Shared with everyone by its owner, in the web app: still not a client's to use.
  const sharedAgent = { kind: "standard", run_visibility: "public" };
  assert.equal(agentOpenToClients({ ...sharedAgent, tool_names: ["github_pull_token"] }), true);
  assert.equal(agentOpenToClients({ ...sharedAgent, tool_names: null }), true);
  assert.equal(agentOpenToClients({ ...sharedAgent, tool_names: ["claude_code_pull_token"] }), false);
  // By the tool, so a copy or a hand-made agent that holds it is covered too.
  assert.equal(agentOpenToClients({ ...sharedAgent, tool_names: ["shell", "codex_pull_token"] }), false);
  // Any Business Profile tool, reading included: the whole bundle travels with it.
  assert.equal(agentOpenToClients({ ...sharedAgent, tool_names: ["gbp_list_reviews"] }), false);
  assert.equal(agentOpenToClients({ kind: "standard", run_visibility: "private", tool_names: [] }), false);
  assert.equal(agentOpenToClients({ kind: "manager", run_visibility: "public", tool_names: [] }), false);
});

test("only the ids in the list name a specialist", () => {
  assert.equal(clientSpecialistTemplate("office")?.slug, "office");
  assert.equal(clientSpecialistTemplate("excel"), null, "a slug it was renamed away from was never in the list");
  assert.equal(clientSpecialistTemplate("OFFICE"), null);
  assert.equal(clientSpecialistTemplate(""), null);
  assert.equal(clientSpecialistTemplate(42), null);
  assert.equal(clientSpecialistTemplate("__proto__"), null);
});

test("every specialist has a picture that opens as a file by itself", () => {
  for (const entry of listPublicSpecialists("en", ORIGIN)) {
    const svg = specialistAvatarSvg(entry.id);
    assert.ok(svg, entry.id);
    assert.ok(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" role="img" viewBox="'), entry.id);
    assert.ok(svg.endsWith("</svg>"), entry.id);
    assert.ok(!/<script|javascript:|\son[a-z]+=|<foreignObject/i.test(svg), `${entry.id} runs nothing`);
    assert.equal(svg.replace('xmlns="http://www.w3.org/2000/svg"', "").includes("http"), false, `${entry.id} loads nothing`);
  }
  assert.equal(specialistAvatarSvg("no-such-agent"), null);
  assert.equal(specialistAvatarSvg("../../etc/passwd"), null);
});

test("an agent that came from a specialist wears its picture; one an organization made has none", () => {
  assert.equal(agentAvatarUrl(ORIGIN, { templateId: "freee" }), `${ORIGIN}/api/v1/specialists/freee/avatar`);
  assert.equal(agentAvatarUrl(ORIGIN, { templateId: "excel" }), `${ORIGIN}/api/v1/specialists/office/avatar`, "renamed since");
  assert.equal(agentAvatarUrl(ORIGIN, { templateId: null }), null);
  assert.equal(agentAvatarUrl(ORIGIN, { templateId: "retired-and-gone" }), null);
});

test("the request to add an agent names one specialist", () => {
  assert.deepEqual(parseAddAgent({ specialist: "freee" }), { ok: true, specialist: "freee" });
  assert.deepEqual(parseAddAgent({ specialist: " freee " }), { ok: true, specialist: "freee" });
  for (const body of [null, [], "freee", {}, { specialist: "" }, { specialist: 7 }, { specialist: ["freee"] }, { specialist: "x".repeat(201) }]) {
    const parsed = parseAddAgent(body);
    assert.equal(parsed.ok, false, JSON.stringify(body));
    if (!parsed.ok) assert.deepEqual([parsed.status, parsed.code], [400, "invalid_request"]);
  }
});

const FREEE = { slug: "freee", legacySlugs: [] as string[] };

function agent(patch: Partial<AgentForAdd> & { slug: string }): AgentForAdd {
  return {
    name: "freee ふみ",
    kind: "standard",
    run_visibility: "public",
    template_id: "freee",
    created_at: "2026-11-01T00:00:00Z",
    ...patch,
  };
}

test("a specialist the agent computer does not have is made under its own id", () => {
  assert.deepEqual(planAddAgent([], FREEE), { kind: "create", slug: "freee" });
  assert.deepEqual(planAddAgent([agent({ slug: "zapier", template_id: "zapier" })], FREEE), { kind: "create", slug: "freee" });
});

test("adding the same specialist again answers with the agent already there", () => {
  assert.deepEqual(planAddAgent([agent({ slug: "freee" })], FREEE), { kind: "existing", slug: "freee" });
});

test("a member's private copy is left alone: the shared one is made next to it", () => {
  const mine = agent({ slug: "freee-1a2b3c4d", run_visibility: "private" });
  assert.deepEqual(planAddAgent([mine], FREEE), { kind: "create", slug: "freee" });
});

test("a copy its owner already shares with everyone is the answer, the oldest first", () => {
  const newer = agent({ slug: "freee-99999999", created_at: "2026-11-05T00:00:00Z" });
  const older = agent({ slug: "freee-1a2b3c4d", created_at: "2026-11-02T00:00:00Z" });
  assert.deepEqual(planAddAgent([newer, older], FREEE), { kind: "existing", slug: "freee-1a2b3c4d" });
  // The one under the specialist's own id wins over a member's shared copy.
  assert.deepEqual(planAddAgent([older, agent({ slug: "freee", created_at: "2026-11-09T00:00:00Z" })], FREEE), {
    kind: "existing",
    slug: "freee",
  });
});

test("the specialist under its own id, not shared with everyone, stops the add", () => {
  assert.deepEqual(planAddAgent([agent({ slug: "freee", run_visibility: "private" })], FREEE), { kind: "not_shared", slug: "freee" });
  assert.deepEqual(planAddAgent([agent({ slug: "freee", kind: "serverless" })], FREEE), { kind: "not_shared", slug: "freee" });
});

test("an agent of the organization's own under that id is never written over, shared or not", () => {
  // Somebody named their own agent "freee": it is not this specialist.
  for (const run_visibility of ["public", "private"]) {
    assert.deepEqual(planAddAgent([agent({ slug: "freee", template_id: null, run_visibility })], FREEE), { kind: "taken", slug: "freee" });
  }
  assert.deepEqual(planAddAgent([agent({ slug: "freee", template_id: "zapier" })], FREEE), { kind: "taken", slug: "freee" });
});

test("an agent added under a slug the specialist was renamed away from is the same specialist", () => {
  const office = { slug: "office", legacySlugs: ["excel"] };
  assert.deepEqual(planAddAgent([agent({ slug: "excel", template_id: "excel" })], office), { kind: "existing", slug: "excel" });
});

const LARK = { slug: "lark", legacySlugs: [] as string[] };
const larkByName = (row: { slug: string; name: string }) => row.slug === "lark" || row.name.toLowerCase() === "lark leo";

test("an installer that finds its agent by name never takes over an agent that is there", () => {
  const mine = agent({ slug: "lark-1a2b3c4d", name: "Lark Leo", template_id: "lark", run_visibility: "private" });
  assert.deepEqual(planAddAgent([mine], LARK, larkByName), { kind: "not_shared", slug: "lark-1a2b3c4d" });
  assert.deepEqual(planAddAgent([{ ...mine, run_visibility: "public" }], LARK, larkByName), { kind: "existing", slug: "lark-1a2b3c4d" });
  // Not the specialist at all: somebody's own agent that happens to carry the name.
  assert.deepEqual(planAddAgent([{ ...mine, template_id: null, run_visibility: "public" }], LARK, larkByName), {
    kind: "taken",
    slug: "lark-1a2b3c4d",
  });
  assert.deepEqual(planAddAgent([agent({ slug: "zapier", name: "Zapier Zoe", template_id: "zapier" })], LARK, larkByName), {
    kind: "create",
    slug: "lark",
  });
});

test("the agent computer's own list has the last word on whether the place is free", () => {
  const onComputer = [
    { slug: "zapier", name: "Zapier Zoe", status: "published" },
    { slug: "freee-1a2b3c4d", name: "freee ふみ", status: "published" },
  ];
  assert.equal(agentInTheWay(onComputer, FREEE), null, "a member's copy is not in the way");
  // Made a moment ago, or archived with its row gone: the record does not know it.
  assert.equal(agentInTheWay([...onComputer, { slug: "freee", name: "My freee", status: "archived" }], FREEE)?.slug, "freee");
  assert.equal(agentInTheWay(onComputer, LARK, larkByName), null);
  assert.equal(
    agentInTheWay([...onComputer, { slug: "lark-1a2b3c4d", name: "Lark Leo", status: "published" }], LARK, larkByName)?.slug,
    "lark-1a2b3c4d",
  );
  assert.equal(agentInTheWay([{ slug: "lark-9", name: null }], LARK, larkByName), null, "an agent with no name matches no name");
});

test("a model names the key the agent computer needs for it", () => {
  assert.equal(modelKeyName("openai/gpt-6.1-terra"), "OPENAI_API_KEY");
  assert.equal(modelKeyName("anthropic/claude-opus-5-5"), "ANTHROPIC_API_KEY");
  assert.equal(modelKeyName("codex/gpt-6.1-terra"), null, "a ChatGPT subscription needs no key");
});
