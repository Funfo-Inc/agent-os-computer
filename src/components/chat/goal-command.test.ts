import assert from "node:assert/strict";
import { test } from "node:test";

import {
  GOAL_HANDOFF_INSTRUCTION,
  GOAL_INSTRUCTION,
  PROJECT_CREATE_TOOLS,
  TASK_CREATE_TOOLS,
  canSetUpGoals,
  goalAgentLabel,
  goalPrompt,
  goalRoute,
} from "@/components/chat/goal-command";
import { dictionaries } from "@/lib/i18n/dictionary";
import { translate } from "@/lib/i18n/translate";
import {
  DEFAULT_LEADER_ADMIN_TOOLS,
  PROJECT_MANAGER_TOOLS,
} from "@/lib/mastra/default-agents";

test("the tool ids still match the ones the seed hands the Project Manager", () => {
  // `goal-command.ts` restates the ids because `default-agents.ts` can't be
  // imported client-side. If the seed renames either, the gate would silently
  // hide `/goal` from every Project Manager.
  const seeded = PROJECT_MANAGER_TOOLS as readonly string[];
  assert.ok(PROJECT_CREATE_TOOLS.some((tool) => seeded.includes(tool)));
  assert.ok(TASK_CREATE_TOOLS.some((tool) => seeded.includes(tool)));
});

test("a seeded Project Manager can build a goal itself", () => {
  assert.equal(canSetUpGoals({ tool_names: [...PROJECT_MANAGER_TOOLS] }), true);
});

test("the older task tools no longer build a goal: they give tasks to people now", () => {
  // Since runtime 0.387.0 `project_task_create` (and `task_create`) resolve to
  // `task_assign`, which schedules no agent; such an agent hands the build to
  // the Project Manager.
  assert.equal(
    canSetUpGoals({ tool_names: ["project_list", "project_create", "project_task_create"] }),
    false,
  );
  assert.equal(canSetUpGoals({ tool_names: ["project_create", "task_create"] }), false);
});

test("the runtime's post-rename Project id counts the same as the seed's", () => {
  // Runtime 0.299.0+ stores `project_create` as `project_manage`: without this,
  // `/goal` would vanish from every Project Manager once its computer updates.
  assert.equal(
    canSetUpGoals({ tool_names: ["project_list", "project_manage", "task_manage"] }),
    true,
  );
  assert.equal(canSetUpGoals({ tool_names: ["project_manage"] }), false);
});

test("half the capability is not enough", () => {
  // A Project with nothing scheduled in it is not a goal, and neither is a
  // schedule with no Project to keep its plan and progress in.
  assert.equal(canSetUpGoals({ tool_names: ["project_create"] }), false);
  assert.equal(canSetUpGoals({ tool_names: ["task_create", "project_task_create"] }), false);
});

test("the Agent Manager and ordinary workers cannot build one themselves", () => {
  assert.equal(canSetUpGoals({ tool_names: [...DEFAULT_LEADER_ADMIN_TOOLS] }), false);
  assert.equal(
    canSetUpGoals({ tool_names: ["browser_open", "drive_upload", "agent_run"] }),
    false,
  );
});

test("no row, or a row that never carried tool_names, reads as cannot", () => {
  assert.equal(canSetUpGoals(null), false);
  assert.equal(canSetUpGoals(undefined), false);
  assert.equal(canSetUpGoals({}), false);
  assert.equal(canSetUpGoals({ tool_names: null }), false);
  assert.equal(canSetUpGoals({ tool_names: [] }), false);
});

const PM = {
  slug: "project-manager-c639fcc9",
  name: "Project Manager",
  tool_names: [...PROJECT_MANAGER_TOOLS],
  is_owner: true,
  can_run: true,
  editor_status: "published",
};
const TUTOR = {
  slug: "french-tutor",
  name: "French Tutor",
  tool_names: ["browser_open", "agent_run"],
  is_owner: true,
  can_run: true,
};

test("the Project Manager builds; every other agent hands off to it", () => {
  assert.deepEqual(goalRoute(PM, [PM, TUTOR]), { kind: "build" });
  assert.deepEqual(goalRoute(TUTOR, [PM, TUTOR]), {
    kind: "handoff",
    manager: { slug: PM.slug, name: PM.name },
    self: { slug: TUTOR.slug, name: TUTOR.name },
  });
  // The Agent Manager is just another agent here.
  const manager = { ...TUTOR, slug: "agent-manager-c639fcc9", tool_names: [...DEFAULT_LEADER_ADMIN_TOOLS] };
  assert.equal(goalRoute(manager, [manager, PM])?.kind, "handoff");
});

test("with no Project Manager of the person's own to build it, there is no command", () => {
  assert.equal(goalRoute(TUTOR, [TUTOR]), null);
  // Another member's manager (an admin can see and run it) is never the builder.
  assert.equal(goalRoute(TUTOR, [{ ...PM, is_owner: false }, TUTOR]), null);
  // Nor a clone, a draft, or one this person cannot run.
  assert.equal(goalRoute(TUTOR, [{ ...PM, cloned_from_agent_id: "x" }]), null);
  assert.equal(goalRoute(TUTOR, [{ ...PM, editor_status: "draft" }]), null);
  assert.equal(goalRoute(TUTOR, [{ ...PM, can_run: false }]), null);
  // A manager whose row shows no way to build is no help either.
  assert.equal(goalRoute(TUTOR, [{ ...PM, tool_names: ["project_list"] }]), null);
  assert.equal(goalRoute(null, [PM]), null);
});

test("the hand-off names both agents by slug, since agent_run takes one", () => {
  assert.equal(goalAgentLabel({ slug: "french-tutor", name: "French Tutor" }), "French Tutor (`french-tutor`)");
  assert.equal(goalAgentLabel({ slug: "french-tutor", name: "french-tutor" }), "`french-tutor`");
  assert.equal(goalAgentLabel({ slug: "french-tutor", name: "  " }), "`french-tutor`");
  for (const locale of ["en", "ja", "zh-CN"] as const) {
    const route = goalRoute(TUTOR, [PM, TUTOR]);
    assert.ok(route);
    const prompt = goalPrompt(route, (key, values) => translate(locale, key, values));
    assert.ok(prompt.includes("Project Manager (`project-manager-c639fcc9`)"), locale);
    assert.ok(prompt.includes("French Tutor (`french-tutor`)"), locale);
    assert.doesNotMatch(prompt, /\{(manager|self)\}/, locale);
  }
});

test("every locale translates both prompts and keeps identifiers and placeholders verbatim", () => {
  // The dictionary key is the full English text, so editing one sentence of
  // a prompt without re-keying both locales would silently ship English.
  for (const prompt of [GOAL_INSTRUCTION, GOAL_HANDOFF_INSTRUCTION]) {
    const identifiers = [...(prompt.match(/`[^`]+`/g) ?? []), ...(prompt.match(/\{\w+\}/g) ?? [])];
    assert.ok(identifiers.length > 0);
    for (const locale of ["ja", "zh-CN"] as const) {
      const translated = (dictionaries[locale] as Record<string, string>)[prompt];
      assert.ok(translated, `${locale} has no translation for a /goal prompt`);
      for (const id of identifiers) {
        assert.ok(translated.includes(id), `${locale} dropped ${id}`);
      }
    }
  }
});
