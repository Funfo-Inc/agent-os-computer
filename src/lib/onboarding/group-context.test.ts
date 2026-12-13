import assert from "node:assert/strict";
import { bannedWords } from "../naming/hosting-names";
import { test } from "node:test";
import {
  onboardingGroupContext,
  type OnboardingGroupContext,
} from "./group-context";

const pending: OnboardingGroupContext = {
  step: "welcome",
  setup_state: "pending",
  guided_actions_enabled: false,
  project_id: null,
  table_id: null,
  agent_manager_slug: "my-manager",
  project_manager_slug: "my-project-manager",
  office_agent_slug: null,
};

test("personal group context routes to the locale skill and keeps current questions first", () => {
  const expected = {
    en: { id: "member-onboarding", ask: /current question first/, unavailable: /Do not direct the member to an Excel creation button/ },
    ja: { id: "member-onboarding-ja", ask: /まず今の質問に短く答え/, unavailable: /Excel 作成ボタンへ誘導しない/ },
    "zh-CN": { id: "member-onboarding-zh-cn", ask: /先简短回答成员当前的问题/, unavailable: /不要让成员点击 Excel 创建按钮/ },
  };
  for (const locale of ["en", "ja", "zh-CN"] as const) {
    const context = onboardingGroupContext(locale, pending);
    assert.ok(context.includes(`\`${expected[locale].id}\``));
    assert.match(context, expected[locale].ask);
    assert.match(context, expected[locale].unavailable);
    assert.doesNotMatch(context, bannedWords("Mastra"));
    assert.deepEqual(JSON.parse(context.split("\n").at(-1)!), pending);
  }
});

test("reserved resource IDs or a disabled rollout never imply a working Excel action", () => {
  const ready: OnboardingGroupContext = {
    ...pending,
    setup_state: "ready",
    guided_actions_enabled: true,
    project_id: "real-project",
    table_id: "real-table",
    office_agent_slug: "my-office",
  };
  for (const incomplete of [
    { setup_state: "preparing" },
    { setup_state: undefined },
    { guided_actions_enabled: false },
    { guided_actions_enabled: undefined },
    { project_id: null },
    { table_id: null },
    { office_agent_slug: null },
  ]) {
    const context = onboardingGroupContext("en", { ...ready, ...incomplete });
    assert.match(context, /Do not direct the member to an Excel creation button/);
    assert.doesNotMatch(context, /The saved guided setup is ready/);
  }
  const context = onboardingGroupContext("en", ready);
  assert.match(context, /Read its project and Table to confirm they remain available before offering/);
  assert.match(context, /reserved identifier is not proof/);
  assert.match(context, /Only link resources after a successful read/);
  assert.match(context, /not a live Table sync/);
  assert.deepEqual(JSON.parse(context.split("\n").at(-1)!), ready);
});

test("reserved project and Table ids are withheld until setup has read them back", () => {
  const reserved: OnboardingGroupContext = {
    ...pending,
    project_id: "reserved-project",
    table_id: "reserved-table",
  };
  for (const [locale, note] of [
    ["en", /`step` and `setup_state` below do not advance/],
    ["ja", /`step` と `setup_state` は進みません/],
    ["zh-CN", /`step` 和 `setup_state` 不会推进/],
  ] as const) {
    for (const setup_state of ["pending", "preparing", "error", undefined]) {
      const context = onboardingGroupContext(locale, { ...reserved, setup_state });
      const json = JSON.parse(context.split("\n").at(-1)!);
      assert.equal(json.project_id, null);
      assert.equal(json.table_id, null);
      assert.equal(json.agent_manager_slug, "my-manager", "agent bindings are not resources");
      assert.ok(!context.includes("reserved-project"));
      assert.match(context, note);
    }
  }
  const json = JSON.parse(onboardingGroupContext("en", { ...reserved, setup_state: "ready" }).split("\n").at(-1)!);
  assert.equal(json.project_id, "reserved-project");
  assert.equal(json.table_id, "reserved-table");
});

test("changing the UI language still loads the skill attached for the saved onboarding locale", () => {
  const context = onboardingGroupContext("en", { ...pending, locale: "ja" });
  assert.ok(context.includes("`member-onboarding-ja`"));
  assert.ok(!context.includes("`member-onboarding`"));
  assert.match(context, /Answer the member’s current question first/);
});

test("group context preserves the private trio and requires a request for external actions", () => {
  const context = onboardingGroupContext("en", pending);
  assert.match(context, /inspect existing agents and projects rather than assuming the member has none/);
  assert.match(context, /generic descriptions of public HQ groups do not change its actual audience/);
  assert.match(context, /do not add Office or anyone else to the group/);
  assert.match(context, /Do not send external messages or share files unless the member asks/);
  assert.match(context, /only report an agent added or work completed after verifying the saved result/);
});
