import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import type { RuntimeEditorAgent } from "@/lib/api/runtime-agents";
import { onboardingSkill } from "./skill-copy";
import type { OnboardingSkillDependencies } from "./ensure-skill";

const require = createRequire(import.meta.url);
const guard = require.resolve("server-only");
require.cache[guard] = { id: guard, filename: guard, loaded: true, exports: {}, children: [], paths: [] } as unknown as NodeModule;

async function fixture() {
  const skillHelpers = await import("./ensure-skill");
  const { RuntimeHttpError } = await import("@/lib/runtime/client");
  const expected = onboardingSkill("ja");
  const older = { ...expected, instructions: "An earlier managed playbook" };
  let skill: { id: string; description: string; instructions: string } | null = null;
  let agent: RuntimeEditorAgent = {
    slug: "assistant-12345678", name: "My customized manager", description: "Keep this",
    model: "custom/model", instructions: "My instructions", status: "published",
    skill_names: ["custom-skill"], tool_names: ["custom-tool"],
    mcp_client_ids: ["custom-mcp"], subagent_slugs: ["custom-helper"], skillsFormat: "markdown",
  };
  const calls: string[] = [];
  const patches: unknown[] = [];
  const stamped: string[] = [];
  let stampCount = 0;
  let mirrorCount = 0;
  let readFailure: Error | null = null;
  let publishWrongContent = false;
  const deps: OnboardingSkillDependencies = {
    request: async (_tenant, path, init) => {
      calls.push(`${init?.method ?? "GET"} ${path}`);
      if (path.startsWith("/admin/editor/agents/")) return { agent: structuredClone(agent) };
      if (path === "/admin/skills" && init?.method === "POST") {
        const body = JSON.parse(String(init.body));
        skill = { id: body.skillId, description: body.description, instructions: publishWrongContent ? "Different" : body.instructions };
        return { skill };
      }
      if (readFailure) throw readFailure;
      if (!skill) throw new RuntimeHttpError(404, '{"error":"skill not found"}', "missing");
      return { skill };
    },
    stamp: async (_tenant, entry) => { stampCount++; stamped.push(entry.name ?? ""); },
    saveAgent: async (_tenant, payload, method, slug) => {
      assert.equal(method, "PATCH");
      assert.equal(slug, agent.slug);
      patches.push(payload);
      agent = { ...agent, ...payload as Partial<RuntimeEditorAgent> };
      return { ok: true, agent: structuredClone(agent) };
    },
    mirrorAgents: async () => { mirrorCount++; return { ok: true }; },
    shippedDigests: { en: [], ja: [skillHelpers.onboardingSkillDigest(older)], "zh-CN": [] },
  };
  const input = { tenantId: "tenant", agentSlug: agent.slug, locale: "ja" as const };
  return {
    ...skillHelpers, expected, older, deps, calls, patches, stamped, input,
    agent: () => structuredClone(agent),
    counts: () => ({ stampCount, mirrorCount }),
    setSkill: (next: typeof skill) => { skill = next; },
    setStatus: (status: string) => { agent.status = status; },
    setReadFailure: (status: number, body: string) => { readFailure = new RuntimeHttpError(status, body, "failed read"); },
    corruptPublication: () => { publishWrongContent = true; },
  };
}

test("skill preflight is read-only and absent skill is published once with verified content", async () => {
  const f = await fixture();
  assert.deepEqual(await f.inspectOnboardingSkill("tenant", "ja", f.deps), { id: f.expected.id, status: "missing" });
  assert.equal(f.calls.filter((call) => call.startsWith("POST")).length, 0);
  assert.equal(f.counts().stampCount, 0);
  await f.ensureOnboardingSkill("tenant", "ja", f.deps);
  await f.ensureOnboardingSkill("tenant", "ja", f.deps);
  assert.equal(f.calls.filter((call) => call.startsWith("POST")).length, 1);
  assert.equal(f.counts().stampCount, 2);
  // The runtime names a skill after its id; the library gets the localized title.
  assert.deepEqual(f.stamped, [f.expected.name, f.expected.name]);
});

test("an unedited earlier managed text is replaced in place, once", async () => {
  const f = await fixture();
  f.setSkill(f.older);
  assert.deepEqual(await f.inspectOnboardingSkill("tenant", "ja", f.deps), { id: f.expected.id, status: "outdated" });
  assert.equal(f.calls.some((call) => call.startsWith("POST")), false, "preflight stays read-only");
  await f.attachOnboardingSkillToAgent(f.input, f.deps);
  await f.ensureOnboardingSkill("tenant", "ja", f.deps);
  assert.equal(f.calls.filter((call) => call.startsWith("POST")).length, 1);
  assert.deepEqual(await f.inspectOnboardingSkill("tenant", "ja", f.deps), { id: f.expected.id, status: "ready" });
  assert.deepEqual(f.agent().skill_names, ["custom-skill", f.expected.id]);
});

test("changing the skill copy records the replaced text first", async () => {
  const { onboardingSkillDigest, SHIPPED_ONBOARDING_SKILL_DIGESTS } = await import("./ensure-skill");
  const pinned = {
    en: "ce4400c14ca73a862e8bcc76f287e36b3e506834e8480f4137aaf5818c9ddb17",
    ja: "0a65685464bd7867df5ed4b9ac454bbc0a7a7a3ee9e7d70940557681906ca123",
    "zh-CN": "d97433ae9a8afbc9dcf6e361aebaf0904a1764cf9492c8f25150653787bb2855",
  };
  for (const locale of ["en", "ja", "zh-CN"] as const) {
    const digest = onboardingSkillDigest(onboardingSkill(locale));
    assert.equal(
      digest,
      pinned[locale],
      `The ${locale} onboarding skill changed: add ${pinned[locale]} to SHIPPED_ONBOARDING_SKILL_DIGESTS so unedited copies upgrade, then pin ${digest} here.`,
    );
    assert.ok(!SHIPPED_ONBOARDING_SKILL_DIGESTS[locale].includes(digest));
  }
});

test("operator preflight reports a customized skill without any mutations", async () => {
  const f = await fixture();
  f.setSkill({ ...f.expected, instructions: "My edited playbook" });
  await assert.rejects(f.inspectOnboardingSkill("tenant", "ja", f.deps), f.OnboardingSkillConflict);
  assert.equal(f.calls.some((call) => call.startsWith("POST")), false);
  assert.deepEqual(f.counts(), { stampCount: 0, mirrorCount: 0 });
  assert.deepEqual(f.patches, []);
});

test("member setup reuses edited skill content and attaches it without publishing a new version", async () => {
  for (const edits of [
    { instructions: "My edited playbook" },
    { description: "Our team's onboarding guide" },
  ]) {
    const f = await fixture();
    const customized = { ...f.expected, ...edits };
    f.setSkill(customized);
    assert.equal(await f.ensureOnboardingSkill("tenant", "ja", f.deps), f.expected.id);
    const before = f.agent();
    const attached = await f.attachOnboardingSkillToAgent(f.input, f.deps);
    assert.deepEqual(attached, { ...before, skill_names: [...before.skill_names!, f.expected.id] });
    assert.equal(f.calls.some((call) => call.startsWith("POST")), false);
    assert.deepEqual(await f.deps.request("tenant", `/admin/skills/${f.expected.id}`), { skill: customized });
    assert.deepEqual(f.counts(), { stampCount: 2, mirrorCount: 1 });
  }
});

test("unavailable routes and transport failures never count as a missing skill", async () => {
  for (const [status, body] of [[404, "404 Not Found"], [503, '{"asleep":true}']] as const) {
    const f = await fixture();
    f.setReadFailure(status, body);
    await assert.rejects(f.ensureOnboardingSkill("tenant", "ja", f.deps), /failed read/);
    assert.equal(f.calls.some((call) => call.startsWith("POST")), false);
    assert.equal(f.counts().stampCount, 0);
  }
});

test("publishing verifies persisted skill before stamping its provenance", async () => {
  const f = await fixture();
  f.corruptPublication();
  await assert.rejects(f.ensureOnboardingSkill("tenant", "ja", f.deps), f.OnboardingSkillConflict);
  assert.equal(f.counts().stampCount, 0);
});

test("retrofit merges only skill_names and repeat attachment creates no agent version", async () => {
  const f = await fixture();
  const before = f.agent();
  const result = await f.attachOnboardingSkillToAgent(f.input, f.deps);
  assert.deepEqual(f.patches, [{ skill_names: ["custom-skill", f.expected.id] }]);
  assert.deepEqual(result, { ...before, skill_names: ["custom-skill", f.expected.id] });
  await f.attachOnboardingSkillToAgent(f.input, f.deps);
  assert.equal(f.patches.length, 1);
  assert.equal(f.counts().mirrorCount, 2, "retry may repair the mirror without a runtime edit");
});

test("archived managers cannot be reactivated or cause a skill publication", async () => {
  const f = await fixture();
  f.setStatus("archived");
  await assert.rejects(f.attachOnboardingSkillToAgent(f.input, f.deps), /onboarding_agent_not_available/);
  assert.deepEqual(f.patches, []);
  assert.equal(f.calls.some((call) => call.startsWith("POST")), false);
});

test("attachment includes skills added while the library publication was pending", async () => {
  const f = await fixture();
  const request = f.deps.request;
  let agentReads = 0;
  f.deps.request = async (tenant, path, init) => {
    const result = await request(tenant, path, init);
    if (path.startsWith("/admin/editor/agents/") && ++agentReads === 2) {
      const { agent } = result as { agent: RuntimeEditorAgent };
      agent.skill_names = [...agent.skill_names!, "recently-added-skill"];
    }
    return result;
  };
  await f.attachOnboardingSkillToAgent(f.input, f.deps);
  assert.deepEqual(f.patches, [{
    skill_names: ["custom-skill", "recently-added-skill", f.expected.id],
  }]);
});
