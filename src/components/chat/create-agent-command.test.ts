import assert from "node:assert/strict";
import { test } from "node:test";

import {
  AGENT_CREATE_TOOL,
  canCreateAgents,
  describeSourceAgentConfig,
} from "@/components/chat/create-agent-command";
import { DEFAULT_LEADER_ADMIN_TOOLS } from "@/lib/mastra/default-agents";

test("the tool id still matches the one the seed hands admin agents", () => {
  // `create-agent-command.ts` restates the id because `default-agents.ts`
  // can't be imported client-side. This is the crosscheck: if the seed ever
  // renames the tool, the gate would silently hide the command from every
  // Agent Manager.
  assert.ok(
    (DEFAULT_LEADER_ADMIN_TOOLS as readonly string[]).includes(AGENT_CREATE_TOOL),
  );
});

test("an agent seeded with the admin tools is offered the command", () => {
  assert.equal(canCreateAgents({ tool_names: [...DEFAULT_LEADER_ADMIN_TOOLS] }), true);
});

test("a worker without agent_create is not, however much else it carries", () => {
  // `agent_run` lets a worker delegate, but delegating the build to a manager
  // is exactly the hand-off the command no longer offers.
  assert.equal(
    canCreateAgents({ tool_names: ["browser_open", "drive_upload", "agent_run"] }),
    false,
  );
});

test("no row, or a row that never carried tool_names, reads as cannot", () => {
  // No evidence of the tool keeps the command hidden — the roster may still be
  // loading, and offering it prematurely would show it on every agent.
  assert.equal(canCreateAgents(null), false);
  assert.equal(canCreateAgents(undefined), false);
  assert.equal(canCreateAgents({}), false);
  assert.equal(canCreateAgents({ tool_names: null }), false);
  assert.equal(canCreateAgents({ tool_names: [] }), false);
});

test("the config block carries every id the new agent has to be built with", () => {
  assert.equal(
    describeSourceAgentConfig(
      {
        slug: "yara",
        name: "Yara",
        model: "openai/gpt-5.4-mini",
        tool_names: ["browser_open", "drive_upload"],
        mcp_client_ids: ["freee"],
        skill_names: ["deep-research"],
      },
      "yara",
    ),
    [
      "- name: Yara (`yara`)",
      "- model: `openai/gpt-5.4-mini`",
      "- tool_names: `browser_open`, `drive_upload`",
      "- mcp_client_ids: `freee`",
      "- skill_names: `deep-research`",
    ].join("\n"),
  );
});

test("an empty list reads as none, an absent one as unknown", () => {
  // Not the same claim: "(none) attached" is something the model may act on,
  // "(unknown)" says the roster row never carried the field.
  const block = describeSourceAgentConfig(
    { slug: "yara", name: "yara", tool_names: [] },
    "yara",
  );
  assert.match(block, /^- name: `yara`$/m, "a name equal to the slug isn't doubled");
  assert.match(block, /^- model: \(unknown\)$/m);
  assert.match(block, /^- tool_names: \(none\)$/m);
  assert.match(block, /^- skill_names: \(unknown\)$/m);
});

test("with no roster row at all the block still names the agent", () => {
  const block = describeSourceAgentConfig(null, "yara");
  assert.match(block, /^- name: `yara`$/m);
  assert.match(block, /^- tool_names: \(unknown\)$/m);
});
