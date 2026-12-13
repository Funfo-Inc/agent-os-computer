import assert from "node:assert/strict";
import { test } from "node:test";

import type { ActingScope } from "./agent-admin";
import {
  carriersSeenBy,
  skillFileEditDenial,
  skillFileEditTool,
  skillFileNextStep,
  withSkillFileTools,
} from "./skill-files";

function rcWith(entries: Record<string, unknown>) {
  const map = new Map(Object.entries(entries));
  return { get: (key: string) => map.get(key) };
}

const WEB = { session_id: "s-1", user_id: "u-1" };

const member = (editable: string[], readable: string[] = editable): ActingScope => ({
  all: false,
  editable: new Set(editable),
  readable: new Set(readable),
});

// --- who may change a skill's files -----------------------------------------

test("a skill no agent carries, or only the person's own agents carry, may be changed", () => {
  assert.equal(skillFileEditDenial("daily-report", member(["mine"]), []), null);
  assert.equal(skillFileEditDenial("daily-report", member(["mine", "mine-too"]), ["mine", "mine-too"]), null);
});

test("a member is refused when another member's agent carries the skill too", () => {
  const denial = skillFileEditDenial("handoff", member(["mine"], ["mine", "support"]), ["mine", "support"]);
  assert.ok(denial);
  assert.match(denial, /'support'/);
  assert.doesNotMatch(denial, /'mine'/, "the agents the person may edit are not the problem");
  assert.match(denial, /Do not retry/);
});

test("an agent the person can't see is counted, never named", () => {
  const denial = skillFileEditDenial("handoff", member(["mine"], ["mine", "support"]), [
    "mine",
    "support",
    "private-a",
    "private-b",
  ]);
  assert.ok(denial);
  assert.match(denial, /'support', 2 other private agents/);
  assert.doesNotMatch(denial, /private-a|private-b/);

  const onlyHidden = skillFileEditDenial("handoff", member(["mine"]), ["private-a"]);
  assert.ok(onlyHidden);
  assert.match(onlyHidden, /\(1 private agent\)/);
  assert.doesNotMatch(onlyHidden, /private-a/);
});

test("an owner or admin may change any skill except one on another member's private agent", () => {
  assert.equal(skillFileEditDenial("handoff", { all: true }, ["support", "sales"]), null);

  const readable = skillFileEditDenial("handoff", { all: true, uneditable: new Set(["support"]) }, ["support", "sales"]);
  assert.ok(readable);
  assert.match(readable, /'support'/);
  assert.doesNotMatch(readable, /'sales'/);

  const hidden = skillFileEditDenial(
    "handoff",
    { all: true, uneditable: new Set(["support"]), unreadable: new Set(["support"]) },
    ["support"],
  );
  assert.ok(hidden);
  assert.doesNotMatch(hidden, /support/);
});

// --- where the pair is offered ----------------------------------------------

test("the file list names only the carriers the person in the chat can see", () => {
  assert.deepEqual(carriersSeenBy(member(["mine"], ["mine", "support"]), ["mine", "support", "private-a"]), {
    named: ["mine", "support"],
    hidden: 1,
  });
  assert.deepEqual(carriersSeenBy({ all: true }, ["support", "sales"]), { named: ["support", "sales"], hidden: 0 });
  // An admin role does not open another member's private agent, by name either.
  assert.deepEqual(carriersSeenBy({ all: true, unreadable: new Set(["private-a"]) }, ["support", "private-a"]), {
    named: ["support"],
    hidden: 1,
  });
});

test("the pair joins a web-app turn that offers skill_upsert, and no other", () => {
  const pair = { read: "READ", edit: "EDIT" };
  const offered = (tools: Record<string, string>, rc: Record<string, unknown>) =>
    Object.keys(withSkillFileTools(tools, rcWith(rc), pair)).sort();

  assert.deepEqual(offered({ skill_upsert: "x" }, WEB), ["skill_file_edit", "skill_file_read", "skill_upsert"]);
  // The owner took skill authoring off this agent, or a visitor's turn lost it.
  assert.deepEqual(offered({ agent_run: "x" }, WEB), ["agent_run"]);
  for (const lane of [
    { ...WEB, channel: { platform: "lark", isDM: true } },
    { ...WEB, trigger_kind: "task_ticket" },
    { ...WEB, background_run_id: "run-1" },
    { ...WEB, assessment_mode: true },
    { session_id: "s-1" },
  ]) {
    assert.deepEqual(offered({ skill_upsert: "x" }, lane), ["skill_upsert"]);
  }
});

test("skill_file_edit refuses every lane but the web app before it reads anything", async () => {
  const execute = skillFileEditTool.execute as unknown as (input: unknown, context: unknown) => Promise<unknown>;
  const input = { skillId: "handoff", path: "scripts/notify.py", old_text: "a", new_text: "b" };
  const lanes: Array<[Record<string, unknown>, RegExp]> = [
    [{ ...WEB, channel: { platform: "slack", isDM: false } }, /messaging channel/],
    [{ ...WEB, trigger_kind: "agent_dispatch" }, /unattended run/],
    [{ ...WEB, assessment_mode: true }, /hidden test thread/],
  ];
  for (const [lane, reason] of lanes) {
    await assert.rejects(execute(input, { requestContext: rcWith(lane) }), reason);
  }
});

test("skill_file_edit refuses a call that says two things at once", async () => {
  const execute = skillFileEditTool.execute as unknown as (input: unknown, context: unknown) => Promise<unknown>;
  const context = { requestContext: rcWith(WEB) };
  await assert.rejects(
    execute({ skillId: "handoff", path: "a.md", delete: true, new_text: "x" }, context),
    /delete removes the whole file/,
  );
  await assert.rejects(
    execute({ skillId: "handoff", path: "a.md", old_text: "a", new_text: "b", overwrite: true }, context),
    /not both/,
  );
});

// --- what the agent is told to do next --------------------------------------

test("the next step names who can run the skill's check", () => {
  const own = skillFileNextStep({ skillId: "handoff", carriers: ["support", "me"], self: "me" });
  assert.match(own, /You carry 'handoff'/);
  assert.match(own, /never a real send or write/);

  const others = skillFileNextStep({ skillId: "handoff", carriers: ["support"], self: "manager" });
  assert.match(others, /support uses this version/);
  assert.match(others, /agent_run/);

  const nobody = skillFileNextStep({ skillId: "handoff", carriers: [], self: "manager" });
  assert.match(nobody, /No agent carries 'handoff' yet/);
});
