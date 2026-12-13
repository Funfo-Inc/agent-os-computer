import assert from "node:assert/strict";
import { test } from "node:test";

import { buildAgentLinks, type AgentLinkAgentRow } from "@/lib/agents/agent-links";

const ME = "user-me";
const OTHER = "user-other";

function agent(id: string, over: Partial<AgentLinkAgentRow> = {}): AgentLinkAgentRow {
  return {
    id,
    slug: `slug-${id}`,
    owner_user_id: ME,
    run_visibility: "public",
    mcp_client_ids: [],
    status: "running",
    ...over,
  };
}

const none = { grants: new Map<string, string>(), channels: [], oauth: [], mcp: [] };

test("working and failing links show; unfinished and removed ones do not", () => {
  const links = buildAgentLinks({
    ...none,
    userId: ME,
    agents: [agent("a", { mcp_client_ids: ["linear"] })],
    channels: [
      { agent_slug: "slug-a", platform: "line", status: "active" },
      { agent_slug: "slug-a", platform: "slack", status: "error" },
      { agent_slug: "slug-a", platform: "teams", status: "pending" },
      { agent_slug: "slug-a", platform: "discord", status: "disabled" },
    ],
    oauth: [
      { agent_id: "a", provider: "gws", status: "active" },
      { agent_id: "a", provider: "github", status: "error" },
      { agent_id: "a", provider: "freee", status: "pending" },
      // The ChatGPT plan and an own Google app's client are not sign-ins.
      { agent_id: "a", provider: "codex", status: "active" },
      { agent_id: "a", provider: "gws-client", status: "active" },
    ],
    mcp: [
      { agent_id: "a", runtime_mcp_client_id: "linear", name: "Linear", oauth_status: "active" },
      // A server the agent no longer carries.
      { agent_id: "a", runtime_mcp_client_id: "sentry", name: "Sentry", oauth_status: "active" },
    ],
  });
  assert.deepEqual(links["slug-a"], {
    channels: [
      { platform: "slack", state: "attention" },
      { platform: "line", state: "ok" },
    ],
    connections: [
      { kind: "lane", id: "gws", state: "ok" },
      { kind: "lane", id: "github", state: "attention" },
      { kind: "mcp", id: "linear", name: "Linear", state: "ok" },
    ],
  });
});

test("an agent with nothing, or deleted, is left out", () => {
  const links = buildAgentLinks({
    ...none,
    userId: ME,
    agents: [agent("a"), agent("b", { status: "deleted" })],
    channels: [{ agent_slug: "slug-b", platform: "line", status: "active" }],
  });
  assert.deepEqual(links, {});
});

test("a teammate's private agent shows nothing, whatever the caller's role", () => {
  const links = buildAgentLinks({
    ...none,
    userId: ME,
    agents: [agent("p", { owner_user_id: OTHER, run_visibility: "private" })],
    channels: [{ agent_slug: "slug-p", platform: "lark", status: "active" }],
    oauth: [{ agent_id: "p", provider: "gws", status: "active" }],
  });
  assert.deepEqual(links, {});
});

test("a private agent shared to run shows its connections; its channels need an editor", () => {
  const rows = {
    agents: [agent("p", { owner_user_id: OTHER, run_visibility: "private" })],
    channels: [{ agent_slug: "slug-p", platform: "lark", status: "active" }],
    oauth: [{ agent_id: "p", provider: "gws", status: "active" }],
    mcp: [],
  };
  const runner = buildAgentLinks({ ...rows, userId: ME, grants: new Map([["p", "runner"]]) });
  assert.deepEqual(runner["slug-p"], {
    channels: [],
    connections: [{ kind: "lane", id: "gws", state: "ok" }],
  });
  const editor = buildAgentLinks({ ...rows, userId: ME, grants: new Map([["p", "editor"]]) });
  assert.deepEqual(editor["slug-p"]?.channels, [{ platform: "lark", state: "ok" }]);
});

test("a shared agent's links show to every member, and the owner sees their private one", () => {
  const links = buildAgentLinks({
    ...none,
    userId: ME,
    agents: [
      agent("shared", { owner_user_id: OTHER }),
      agent("mine", { run_visibility: "private" }),
    ],
    channels: [
      { agent_slug: "slug-shared", platform: "line", status: "active" },
      { agent_slug: "slug-mine", platform: "lark", status: "active" },
    ],
  });
  assert.deepEqual(Object.keys(links).sort(), ["slug-mine", "slug-shared"]);
});
