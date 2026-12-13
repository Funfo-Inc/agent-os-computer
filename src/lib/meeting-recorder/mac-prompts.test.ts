import assert from "node:assert/strict";
import test from "node:test";
import type { RuntimeAgentRow } from "@/components/shell/types";
import { meetingPreferences, meetingPromptAgent } from "./mac-prompts";

const agent: RuntimeAgentRow = {
  id: "custom", slug: "custom", name: "Minutes", status: "active", can_run: true, tool_names: ["transcribe_meeting"],
};
const emma = { ...agent, id: "emma-id", slug: "renamed-emma", template_id: "meeting-minutes" };

test("the prompt prefers the installed specialist and only offers a usable destination", () => {
  const mounted = [agent.slug, emma.slug];
  assert.equal(meetingPromptAgent([agent, emma], mounted), emma);
  for (const hidden of [{ can_run: false }, { editor_status: "archived" }, { tool_names: [] }, { status: "failed" as const }]) {
    assert.equal(meetingPromptAgent([agent, { ...emma, ...hidden }], mounted), agent);
  }
  assert.equal(meetingPromptAgent([agent, emma], [agent.slug]), agent);
  assert.equal(meetingPromptAgent([agent], []), undefined);
});

test("meeting prompt preferences default on and remember a global opt-out and muted apps", () => {
  assert.deepEqual(meetingPreferences(null), { enabled: true, ignored: [] });
  assert.deepEqual(meetingPreferences("invalid"), { enabled: true, ignored: [] });
  assert.deepEqual(meetingPreferences('{"enabled":false,"ignored":["Slack",5]}'), { enabled: false, ignored: ["Slack"] });
});
