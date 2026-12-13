import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import {
  buildAgentDetailUrl,
  buildFeedGroupUrl,
  buildModuleUrl,
  buildSpecialistCategoryUrl,
  canonicalizeShellPath,
  findItemBySlug,
  getItemKey,
  hqMemberUrl,
  legacyIntroduceUrl,
  moduleIdFromSegment,
  navModules,
  parseShellPath,
  resolveChatSelection,
  tasksCanonicalPath,
  VIRTUAL_ITEM_LABELS,
} from "./navigation";

// The chat module serializes as /hq with renamed item slugs (home, tasks)
// while the internal routing keys stay chat:start-chat / chat:agent-tasks.
// These tests pin the round-trip and the legacy-URL acceptance.

test("buildModuleUrl emits the hq serialization for chat", () => {
  assert.equal(buildModuleUrl("ws", "chat", "start-chat"), "/ws/hq/home");
  assert.equal(buildModuleUrl("ws", "chat", "agent-tasks"), "/ws/hq/tasks");
  assert.equal(buildModuleUrl("ws", "chat", null), "/ws/hq");
  // Modules without a remap serialize plainly (agents reads as /talent — see
  // the two-arg test below).
  assert.equal(buildModuleUrl("ws", "inbox", "Notifications"), "/ws/inbox/notifications");
});

test("hqMemberUrl opens HQ home on one person's team", () => {
  assert.equal(hqMemberUrl("ws", "user-1"), "/ws/hq/home?member=user-1");
  // The palette has no slug for a moment while the workspace resolves.
  assert.equal(hqMemberUrl(null, "user-1"), "/hq/home?member=user-1");
});

test("buildSpecialistCategoryUrl carries the category as an encoded query param", () => {
  assert.equal(buildSpecialistCategoryUrl("ws", null), "/ws/talent/specialists");
  assert.equal(
    buildSpecialistCategoryUrl("ws", "Back office"),
    "/ws/talent/specialists?category=Back%20office",
  );
  // The embed shell can render before a slug resolves; the path stays rooted.
  assert.equal(buildSpecialistCategoryUrl("", "CRM"), "/talent/specialists?category=CRM");
});

test("parseShellPath resolves the new hq URLs to the stable chat keys", () => {
  assert.deepEqual(parseShellPath("/ws/hq/home", "ws"), {
    moduleId: "chat",
    itemLabel: "start-chat",
    agentDetailId: null,
    taskTicketId: null,
  });
  assert.deepEqual(parseShellPath("/ws/hq/tasks", "ws"), {
    moduleId: "chat",
    itemLabel: "agent-tasks",
    agentDetailId: null,
    taskTicketId: null,
  });
  assert.equal(parseShellPath("/ws/hq/tasks/tk_123", "ws").taskTicketId, "tk_123");
  assert.equal(parseShellPath("/ws/hq/direct-messages", "ws").itemLabel, "Direct messages");
});

test("parseShellPath still accepts the legacy chat URLs", () => {
  assert.equal(parseShellPath("/ws/chat/start-chat", "ws").itemLabel, "start-chat");
  assert.equal(parseShellPath("/ws/chat/agent-tasks", "ws").itemLabel, "agent-tasks");
  assert.equal(parseShellPath("/ws/chat/agent-tasks/tk_9", "ws").taskTicketId, "tk_9");
  assert.equal(parseShellPath("/ws/chat/tasks/tk_9", "ws").taskTicketId, "tk_9");
  assert.equal(parseShellPath("/ws/chat/direct-messages", "ws").itemLabel, "Direct messages");
});

test("moduleIdFromSegment accepts both serializations, rejects agent computer slugs", () => {
  assert.equal(moduleIdFromSegment("hq"), "chat");
  assert.equal(moduleIdFromSegment("chat"), "chat");
  assert.equal(moduleIdFromSegment("settings"), "settings");
  assert.equal(moduleIdFromSegment("acme-partner"), null);
});

test("tasksCanonicalPath uses the new serialization", () => {
  assert.equal(tasksCanonicalPath("ws"), "/ws/hq/tasks");
});

test("buildModuleUrl reads a two-arg call as agent computer + module", () => {
  // Regression: the overload used to discriminate on argument count, so
  // this call parsed "ws" as the module and "chat" as the item slug,
  // emitting the legacy /ws/chat instead of /ws/hq.
  assert.equal(buildModuleUrl("ws", "chat"), "/ws/hq");
  assert.equal(buildModuleUrl("ws", "agents"), "/ws/talent");
  assert.equal(buildModuleUrl("ws", "agents", "specialists"), "/ws/talent/specialists");
  // Module-first calls (no workspace slug) still resolve.
  assert.equal(buildModuleUrl("chat"), "/hq");
  assert.equal(buildModuleUrl("chat", "Direct messages"), "/hq/direct-messages");
});

test("canonicalizeShellPath rewrites legacy chat URLs", () => {
  assert.equal(canonicalizeShellPath("/ws/chat", "ws"), "/ws/hq");
  assert.equal(canonicalizeShellPath("/ws/chat/start-chat", "ws"), "/ws/hq/home");
  assert.equal(canonicalizeShellPath("/ws/chat/agent-tasks/tk_9", "ws"), "/ws/hq/tasks/tk_9");
  assert.equal(canonicalizeShellPath("/chat/direct-messages", null), "/hq/direct-messages");
  // Already-canonical paths pass through untouched.
  assert.equal(canonicalizeShellPath("/ws/hq/home", "ws"), null);
  assert.equal(canonicalizeShellPath("/ws/hq/team", "ws"), null);
});

test("feed groups read /hq/groups in the address bar", () => {
  // The routing key stays `chat:feed`; only the address bar says groups.
  assert.equal(buildFeedGroupUrl("ws"), "/ws/hq/groups");
  assert.equal(buildFeedGroupUrl("ws", "ch_1"), "/ws/hq/groups/ch_1");
  assert.equal(buildModuleUrl("ws", "chat", "feed"), "/ws/hq/groups");
  const parsed = parseShellPath("/ws/hq/groups/ch_1", "ws");
  assert.equal(parsed.itemLabel, "feed");
  assert.equal(parsed.feedChannelId, "ch_1");
  assert.equal(parseShellPath("/ws/hq/groups", "ws").itemLabel, "feed");
  // Old `/hq/feed` links (bookmarks, notification hrefs) still parse, and
  // tidy to the groups form with the tail intact.
  assert.equal(parseShellPath("/ws/hq/feed/ch_1", "ws").feedChannelId, "ch_1");
  assert.equal(canonicalizeShellPath("/ws/hq/feed/ch_1", "ws"), "/ws/hq/groups/ch_1");
  assert.equal(canonicalizeShellPath("/ws/hq/feed", "ws"), "/ws/hq/groups");
  assert.equal(canonicalizeShellPath("/ws/chat/feed/ch_1", "ws"), "/ws/hq/groups/ch_1");
  assert.equal(canonicalizeShellPath("/ws/hq/groups/ch_1", "ws"), null);
});

test("fleet management moved out of the catalog and into HQ", () => {
  // The agents module is the acquisition catalog now; the roster, its
  // ownership filter, the skill library and every agent page live under HQ.
  // Old links must land on the new surface rather than 404 into a default.
  assert.equal(canonicalizeShellPath("/ws/agents/workspace", "ws"), "/ws/hq/team");
  assert.equal(canonicalizeShellPath("/ws/agents/mine", "ws"), "/ws/hq/team?filter=mine");
  assert.equal(canonicalizeShellPath("/ws/agents/skills", "ws"), "/ws/hq/skills");
  assert.equal(canonicalizeShellPath("/ws/agents/a/browser-bot", "ws"), "/ws/hq/a/browser-bot");
  assert.equal(canonicalizeShellPath("/agents/a/browser-bot", null), "/hq/a/browser-bot");
  // The Talent module itself reads `/talent` in the address bar now; old
  // `/agents` links (and the older `catalog` alias) tidy to it.
  assert.equal(canonicalizeShellPath("/ws/agents", "ws"), "/ws/talent");
  assert.equal(canonicalizeShellPath("/ws/agents/specialists", "ws"), "/ws/talent/specialists");
  assert.equal(canonicalizeShellPath("/ws/agents/catalog", "ws"), "/ws/talent/specialists");
  assert.equal(canonicalizeShellPath("/ws/talent/specialists", "ws"), null);
  assert.equal(parseShellPath("/ws/talent/specialists", "ws").moduleId, "agents");
  assert.equal(parseShellPath("/ws/talent/specialists", "ws").itemLabel, "specialists");
  assert.equal(parseShellPath("/ws/agents/specialists", "ws").itemLabel, "specialists");
  // Agent Plugins is paused; its old links return to Organization.
  assert.equal(canonicalizeShellPath("/ws/agents/plugins", "ws"), "/ws/hq/team");
  assert.equal(canonicalizeShellPath("/ws/agents/mcp", "ws"), "/ws/settings/mcp");
});

test("retired plugin URLs resolve to Organization before and after canonicalization", () => {
  for (const workspace of ["ws", null]) {
    for (const moduleSegment of ["hq", "chat", "agents", "talent"]) {
      const prefix = workspace ? `/${workspace}` : "";
      const path = `${prefix}/${moduleSegment}/plugins`;
      const destination = `${prefix}/hq/team`;
      const parsed = parseShellPath(path, workspace);
      assert.equal(parsed.moduleId, "chat", path);
      assert.equal(parsed.itemLabel, "team", path);
      assert.equal(canonicalizeShellPath(path, workspace), destination, path);
      assert.deepEqual(parseShellPath(destination, workspace), parsed, path);
      assert.equal(canonicalizeShellPath(destination, workspace), null, destination);
    }
  }
});

test("MCP tools resolve in Settings from the old catalog links", () => {
  const mcp = parseShellPath("/ws/agents/mcp", "ws");
  assert.equal(mcp.moduleId, "settings");
  assert.equal(mcp.itemLabel, "mcp");
  // And the new canonical links parse to the same keys.
  assert.equal(parseShellPath("/ws/settings/mcp", "ws").itemLabel, "mcp");
});

test("an agent page resolves under HQ from either serialization", () => {
  // Whichever link a user arrives by, the rail must show HQ (its team), never
  // the catalog — and the Team row stays the highlighted item.
  for (const path of ["/ws/hq/a/browser-bot", "/ws/agents/a/browser-bot"]) {
    const parsed = parseShellPath(path, "ws");
    assert.equal(parsed.moduleId, "chat", path);
    assert.equal(parsed.agentDetailId, "browser-bot", path);
    assert.equal(parsed.itemLabel, "team", path);
  }
  assert.equal(buildAgentDetailUrl("ws", "browser-bot"), "/ws/hq/a/browser-bot");
});

test("HQ's team and skills surfaces parse to real routing keys", () => {
  assert.equal(parseShellPath("/ws/hq/team", "ws").itemLabel, "team");
  assert.equal(parseShellPath("/ws/hq/skills", "ws").itemLabel, "skills");
  assert.equal(buildModuleUrl("ws", "chat", "team"), "/ws/hq/team");
});

test("the CLI rename keeps the settings routing key and URL stable", () => {
  // The item's visible label is "CLI"; its slug pins the pre-rename key
  // ("settings:CLI tools") and URL so deep links from tool-gated cards and
  // bookmarks keep resolving.
  assert.equal(buildModuleUrl("ws", "settings", "CLI tools"), "/ws/settings/cli-tools");
  assert.equal(parseShellPath("/ws/settings/cli-tools", "ws").itemLabel, "CLI tools");
});

test("the retired Secrets and Slack pages resolve to Keychain, the ChatGPT-subscription page to Providers", () => {
  // Old bookmarks and stale deep links must land where the thing lives now
  // rather than on a placeholder.
  assert.equal(parseShellPath("/ws/settings/secrets", "ws").itemLabel, "Keychain");
  assert.equal(parseShellPath("/ws/settings/slack", "ws").itemLabel, "Keychain");
  assert.equal(parseShellPath("/ws/settings/chatgpt-subscription", "ws").itemLabel, "Providers");
  // The ChatGPT plan and the model keys have their own page, next to Keychain.
  assert.equal(buildModuleUrl("ws", "settings", "Providers"), "/ws/settings/providers");
  assert.equal(parseShellPath("/ws/settings/providers", "ws").itemLabel, "Providers");
});

test("the retired Approval policy page sends old links to the approvals inbox", () => {
  assert.equal(findItemBySlug("settings", "approval-policy"), null);
  for (const workspaceSlug of ["ws", null]) {
    const prefix = workspaceSlug ? `/${workspaceSlug}` : "";
    const oldPath = `${prefix}/settings/approval-policy`;
    const inboxPath = `${prefix}/inbox/waiting-on-you`;
    assert.deepEqual(parseShellPath(oldPath, workspaceSlug), {
      moduleId: "inbox",
      itemLabel: "Waiting on you",
      agentDetailId: null,
      taskTicketId: null,
    });
    assert.deepEqual(parseShellPath(oldPath, workspaceSlug), parseShellPath(inboxPath, workspaceSlug));
    assert.equal(canonicalizeShellPath(oldPath, workspaceSlug), inboxPath);
    assert.equal(canonicalizeShellPath(inboxPath, workspaceSlug), null);
  }
});

test("an old introduction link opens the chat with the agent, not the Talent pool", () => {
  const introduce = (slug: string) => new URLSearchParams({ introduce: slug });
  assert.equal(
    legacyIntroduceUrl("/ws/agents", "ws", introduce("mio-pay")),
    "/ws/hq/direct-messages?agent=mio-pay",
  );
  // Whichever runs first, the Talent rewrite of `/agents` lands on the same chat.
  assert.equal(
    legacyIntroduceUrl("/ws/talent", "ws", introduce("mio-pay")),
    "/ws/hq/direct-messages?agent=mio-pay",
  );
  assert.equal(
    legacyIntroduceUrl("/ws/agents", "ws", introduce("a b/c")),
    "/ws/hq/direct-messages?agent=a%20b%2Fc",
  );
  // Only the module root carries the old link; nothing else forwards.
  assert.equal(legacyIntroduceUrl("/ws/agents", "ws", new URLSearchParams()), null);
  assert.equal(legacyIntroduceUrl("/ws/agents", "ws", introduce("  ")), null);
  assert.equal(legacyIntroduceUrl("/ws/talent/specialists", "ws", introduce("mio-pay")), null);
  assert.equal(legacyIntroduceUrl("/ws/hq/direct-messages", "ws", introduce("mio-pay")), null);
});

// The shell copies `?agent=` / `?thread=` into React state from an effect, so a
// raw URL update reaches the chat page one render early. These pin that the
// rendered selection comes from the URL in that render, not from stale state.

test("a chat URL naming an agent wins over the previous selection", () => {
  // Org-chart card click after a thread was open: the state still holds the
  // old thread + agent, the URL names the clicked agent and no thread.
  assert.deepEqual(
    resolveChatSelection({
      activeKey: "chat",
      activeItemKey: "chat:Direct messages",
      agentParam: "agent-manager-5d2d3bff",
      threadParam: null,
      selectedConversationId: "c3ba16c9-25c9-4e7c-9398-402a916bb61d",
      selectedChatAgentSlug: "project-manager-c639fcc9",
    }),
    { conversationId: null, agentSlug: "agent-manager-5d2d3bff" },
  );
});

test("a chat URL naming a thread selects that thread", () => {
  assert.deepEqual(
    resolveChatSelection({
      activeKey: "chat",
      activeItemKey: "chat:Direct messages",
      agentParam: "browser-c639fcc9",
      threadParam: "thread-1",
      selectedConversationId: null,
      selectedChatAgentSlug: null,
    }),
    { conversationId: "thread-1", agentSlug: "browser-c639fcc9" },
  );
  // `?thread=` alone: the thread row carries its own agent.
  assert.deepEqual(
    resolveChatSelection({
      activeKey: "chat",
      activeItemKey: "chat:Direct messages",
      agentParam: null,
      threadParam: "thread-1",
      selectedConversationId: "stale",
      selectedChatAgentSlug: "stale-agent",
    }),
    { conversationId: "thread-1", agentSlug: null },
  );
});

test("a legacy cv_agent thread param selects the agent, not a thread", () => {
  assert.deepEqual(
    resolveChatSelection({
      activeKey: "chat",
      activeItemKey: "chat:Direct messages",
      agentParam: null,
      threadParam: "cv_agent_zapier-c639fcc9",
      selectedConversationId: null,
      selectedChatAgentSlug: null,
    }),
    { conversationId: null, agentSlug: "zapier-c639fcc9" },
  );
});

test("a param-less chat route keeps the state selection (pinned landings)", () => {
  assert.deepEqual(
    resolveChatSelection({
      activeKey: "chat",
      activeItemKey: "chat:Direct messages",
      agentParam: null,
      threadParam: null,
      selectedConversationId: "pinned-thread",
      selectedChatAgentSlug: "browser-c639fcc9",
    }),
    { conversationId: "pinned-thread", agentSlug: "browser-c639fcc9" },
  );
});

test("routes that cannot carry a thread select nothing; other modules pass state through", () => {
  assert.deepEqual(
    resolveChatSelection({
      activeKey: "chat",
      activeItemKey: "chat:start-chat",
      agentParam: "browser-c639fcc9",
      threadParam: "thread-1",
      selectedConversationId: "thread-1",
      selectedChatAgentSlug: "browser-c639fcc9",
    }),
    { conversationId: null, agentSlug: null },
  );
  assert.deepEqual(
    resolveChatSelection({
      activeKey: "projects",
      activeItemKey: "projects:All projects",
      agentParam: null,
      threadParam: null,
      selectedConversationId: "thread-1",
      selectedChatAgentSlug: "browser-c639fcc9",
    }),
    { conversationId: "thread-1", agentSlug: "browser-c639fcc9" },
  );
});

// The render switches compare `activeItemKey` against string literals, so a
// copy rename that edits a key there but not the nav item's pinned slug (or
// the reverse) compiles fine and silently falls through to the default page —
// #800 did exactly that to Audit → Files, which then showed Traces.
test("every routing key the shell compares against resolves to a nav item", () => {
  const known = new Set<string>();
  for (const navModule of navModules) {
    for (const section of navModule.sections) {
      for (const item of section.items) known.add(getItemKey(navModule.id, item));
    }
  }
  for (const [moduleId, aliases] of Object.entries(VIRTUAL_ITEM_LABELS)) {
    for (const label of Object.values(aliases ?? {})) known.add(`${moduleId}:${label}`);
  }

  const files = ["application-shell.tsx", "shell-sidebar.tsx"];
  const compared = new Set<string>();
  for (const file of files) {
    const source = readFileSync(join(import.meta.dirname, file), "utf8");
    for (const match of source.matchAll(/activeItemKey\s*[!=]==\s*"([a-z-]+:[^"]+)"/g)) {
      compared.add(match[1]);
    }
  }

  assert.ok(compared.has("audit:Workspace"), "expected the Audit → Files key to be compared");
  const unknown = [...compared].filter((key) => !known.has(key));
  assert.deepEqual(unknown, [], `routing keys with no nav item: ${unknown.join(", ")}`);
});


test("General and Status share one computer overview without breaking existing URLs", () => {
  const items = navModules.find(module => module.id === "settings")!.sections[0].items;
  assert.equal(items.filter(item => item.label === "Overview").length, 1);
  assert.ok(!items.some(item => item.label === "General" || item.label === "Status"));
  assert.equal(buildModuleUrl("ws", "settings", "Overview"), "/ws/settings/runtime");
  assert.equal(buildModuleUrl("ws", "settings", "Runtime"), "/ws/settings/runtime");
  for (const workspace of ["ws", null]) {
    const prefix = workspace ? `/${workspace}` : "";
    const destination = `${prefix}/settings/runtime`;
    for (const slug of ["general", "status", "overview", "runtime"]) {
      const path = `${prefix}/settings/${slug}`;
      const parsed = parseShellPath(path, workspace);
      assert.equal(parsed.moduleId, "settings", path);
      assert.equal(parsed.itemLabel, "Runtime", path);
      assert.deepEqual(parsed, parseShellPath(destination, workspace));
      assert.equal(canonicalizeShellPath(path, workspace), slug === "runtime" ? null : destination);
    }
    assert.equal(parseShellPath(`${prefix}/settings/members`, workspace).itemLabel, "Members");
    assert.equal(parseShellPath(`${prefix}/settings/keychain`, workspace).itemLabel, "Keychain");
  }
});
