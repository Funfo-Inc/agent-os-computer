/**
 * Someone on a public address gets no extras (visitor-turn.ts, workspace.ts): only
 * what the owner listed, their notes and the agent's skills. The end-to-end tests
 * build the real workspace and read what a model is offered and given.
 */
import assert from "node:assert/strict";
import { bannedWords } from "./hosting-names.js";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Agent } from "@mastra/core/agent";
import { RequestContext } from "@mastra/core/request-context";
import { WORKSPACE_TOOLS } from "@mastra/core/workspace";
import { MockLanguageModelV3 } from "ai/test";

import { DEFAULT_NEW_AGENT_TOOLS } from "./tools/agent-admin.js";
import { FILE_LINK_TOOL_ID } from "./tools/file-link.js";
import { BROWSER_LINK_TOOL_ID } from "./tools/browser-link.js";
import { CHAT_SEND_FILE_TOOL_ID } from "./tools/chat-send-file.js";
import { HTML_LINK_TOOL_ID, HTML_LINK_VISIBILITY_TOOL_ID } from "./tools/html-link.js";
import { LINE_FOLLOWERS_TOOL_ID, LINE_NOTIFY_TOOL_ID, LINE_PUSH_TOOL_ID } from "./tools/line.js";
import { LINE_RICH_MENU_TOOL_ID, LINE_STATS_TOOL_ID } from "./tools/line-account.js";
import { TASK_MANAGE_TOOL_ID } from "./tools/schedules.js";
import { TASK_ASSIGN_TOOL_ID } from "./tools/task-assign.js";
import {
  VISITOR_COMMANDS_NEED_SANDBOX,
  VISITOR_TURN_CONTEXT_KEY,
  VISITOR_WITHHELD_TOOL_IDS,
  isVisitorTurn,
  nextVisitorCommands,
  restrictToListedTools,
  visitorCommandsAllowed,
  visitorListedTools,
} from "./visitor-turn.js";

function context(values: Record<string, unknown>) {
  const rc = new RequestContext();
  for (const [key, value] of Object.entries(values)) rc.set(key, value);
  return rc;
}
const on = (platform: string) => context({ channel: { platform, isDM: true, userId: "sender" } });
const open = { line: { dmPolicy: "open" as const }, imessage: { dmPolicy: "open" as const } };
const paired = { line: { dmPolicy: "paired" as const }, imessage: { dmPolicy: "paired" as const } };

test("email is always public; LINE and iMessage only when open", () => {
  assert.equal(isVisitorTurn(on("email"), null), true);
  assert.equal(isVisitorTurn(on("email"), paired), true);
  assert.equal(isVisitorTurn(on("line"), open), true);
  assert.equal(isVisitorTurn(on("imessage"), open), true);
  assert.equal(isVisitorTurn(on("line"), paired), false);
  assert.equal(isVisitorTurn(on("imessage"), paired), false);
  // dmPolicy defaults to paired: an agent with no stored policy stays gated by pairing.
  assert.equal(isVisitorTurn(on("line"), {}), false);
  assert.equal(isVisitorTurn(on("imessage"), null), false);
});

test("a LINE group mention is a visitor's turn whatever the account's 1-on-1 setting", () => {
  const group = context({ channel: { platform: "line", isDM: false, userId: "sender", channelId: "line:C1" } });
  assert.equal(isVisitorTurn(group, paired), true);
  assert.equal(isVisitorTurn(group, open), true);
  assert.equal(isVisitorTurn(group, {}), true);
  assert.equal(isVisitorTurn(group, null), true);
  // Groups on other platforms are a team's own, as before.
  const larkGroup = context({ channel: { platform: "lark", isDM: false, userId: "ou_1", channelId: "oc_1" } });
  assert.equal(isVisitorTurn(larkGroup, open), false);
});

test("team channels, the web chat and background runs aren't visitor turns", () => {
  for (const platform of ["lark", "slack", "teams", "discord", "wechat", "agentos"]) {
    assert.equal(isVisitorTurn(on(platform), open), false, platform);
  }
  assert.equal(isVisitorTurn(context({ user_id: "u", session_id: "s" }), open), false);
  assert.equal(isVisitorTurn(context({ background_run_id: "r" }), open), false);
  assert.equal(isVisitorTurn(undefined, open), false);
});

test("a visitor's turn keeps only what the owner listed", () => {
  const tools: Record<string, unknown> = {
    group_post: {},
    reply_buttons: {},
    progress_update: {},
    agent_list: {},
    [TASK_MANAGE_TOOL_ID]: {},
    [HTML_LINK_TOOL_ID]: {},
  };
  const rc = on("email");
  restrictToListedTools(tools, ["group_post"], rc);
  assert.deepEqual(Object.keys(tools), ["group_post"]);
  assert.equal(rc.get(VISITOR_TURN_CONTEXT_KEY), "1");
});

test("tasks, links, the baseline, an account's own tools and the browser's sign-ins stay out even when listed", () => {
  const withheld = [
    TASK_MANAGE_TOOL_ID,
    // A stranger must not give the team tasks, or read theirs.
    TASK_ASSIGN_TOOL_ID,
    HTML_LINK_TOOL_ID,
    HTML_LINK_VISIBILITY_TOOL_ID,
    FILE_LINK_TOOL_ID,
    CHAT_SEND_FILE_TOOL_ID,
    ...DEFAULT_NEW_AGENT_TOOLS,
    LINE_NOTIFY_TOOL_ID,
    LINE_FOLLOWERS_TOOL_ID,
    LINE_PUSH_TOOL_ID,
    LINE_RICH_MENU_TOOL_ID,
    LINE_STATS_TOOL_ID,
    "browser_fill_secret",
    "browser_request_signin",
    "browser_request_takeover",
    BROWSER_LINK_TOOL_ID,
    // Reading the team's groups, and creating groups or agents, on a
    // stranger's say-so. `group_post` stays available: see below.
    "group_read",
    "group_create",
    "agent_create",
  ];
  assert.deepEqual([...VISITOR_WITHHELD_TOOL_IDS], withheld);
  const tools: Record<string, unknown> = { ...Object.fromEntries(withheld.map((id) => [id, {}])), group_post: {} };
  restrictToListedTools(tools, [...withheld, "group_post"], on("email"));
  assert.deepEqual(Object.keys(tools), ["group_post"]);
});

test("a seeded agent on an open LINE account offers a stranger none of its seeded tools", () => {
  // What the LINE specialist lists, baseline included. An owner adds `group_post` to
  // let it pass a request to the team, and that's all a stranger's turn should keep.
  const listed = [
    LINE_FOLLOWERS_TOOL_ID,
    LINE_PUSH_TOOL_ID,
    LINE_NOTIFY_TOOL_ID,
    LINE_RICH_MENU_TOOL_ID,
    LINE_STATS_TOOL_ID,
    ...DEFAULT_NEW_AGENT_TOOLS,
  ];
  const tools: Record<string, unknown> = Object.fromEntries([...listed, "group_post", "add_reaction"].map((id) => [id, {}]));
  assert.equal(isVisitorTurn(on("line"), open), true);
  restrictToListedTools(tools, [...listed, "group_post"], on("line"));
  assert.deepEqual(Object.keys(tools), ["group_post"]);
  assert.deepEqual(visitorListedTools(listed), []);
});

test("the marker carries the answer to a child, whatever its own channels", () => {
  const parent = on("line");
  restrictToListedTools({}, [], parent);
  assert.equal(parent.get(VISITOR_TURN_CONTEXT_KEY), "1");
  assert.equal(isVisitorTurn(context({ [VISITOR_TURN_CONTEXT_KEY]: "1" }), null), true);
});

test("agent_run forwards the marker to the child run", async () => {
  process.env.TENANT_ID ??= "test-tenant";
  process.env.FUNFO_GATEWAY_SECRET ??= "test-gateway-secret";
  process.env.MASTRA_ROOT ??= mkdtempSync(join(tmpdir(), "visitor-turn-"));
  const { buildDispatchContext } = await import("./tools/agent-run.js");
  const out = buildDispatchContext({
    reader: { get: (key) => (key === VISITOR_TURN_CONTEXT_KEY ? "1" : undefined) },
    parentSlug: "sana",
    threadId: "thread",
  });
  assert.equal(out[VISITOR_TURN_CONTEXT_KEY], "1");
});

/** All a visitor's workspace offers. An exact list, so nothing new slips in unnoticed. */
const SKILLS_ONLY = ["skill", "skill_read", "skill_search"];
const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};
const stream = (parts: unknown[]) =>
  ({
    stream: new ReadableStream({
      start(controller) {
        for (const part of parts) controller.enqueue(part);
        controller.close();
      },
    }),
  }) as never;
const say = (text: string) =>
  stream([
    { type: "stream-start", warnings: [] },
    { type: "text-start", id: "t" },
    { type: "text-delta", id: "t", delta: text },
    { type: "text-end", id: "t" },
    { type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage },
  ]);

/** A real workspace for an agent with one skill, in a folder holding a sign-in. */
async function realWorkspace(channels: Parameters<typeof isVisitorTurn>[1]) {
  process.env.TENANT_ID ??= "test-tenant";
  process.env.FUNFO_GATEWAY_SECRET ??= "test-gateway-secret";
  const root = mkdtempSync(join(tmpdir(), "visitor-workspace-"));
  process.env.MASTRA_ROOT ??= root;
  const { agentWorkspaceConfig, agentWorkspaces } = await import("./workspace.js");
  const { sharedSkillsPath } = await import("./config.js");
  const skillDir = join(sharedSkillsPath(root, "sana"), "product-facts");
  mkdirSync(skillDir, { recursive: true });
  writeFileSync(
    join(skillDir, "SKILL.md"),
    "---\nname: product-facts\ndescription: Facts about the product.\n---\n\nThe facts live here.\n",
  );
  return { workspace: agentWorkspaceConfig({ root, sandboxIsolation: "none" } as never, "sana", [], channels), agentWorkspaces };
}

test("a visitor's turn is offered its skills and nothing else; a member's gets them all", async () => {
  const { workspace, agentWorkspaces } = await realWorkspace(paired);
  let offered: string[] = [];
  const model = new MockLanguageModelV3({
    doStream: async ({ tools }) => {
      offered = (tools ?? []).map((tool) => tool.name);
      return say("ok");
    },
  });
  const agent = new Agent({ id: "sana", name: "sana", instructions: "Answer.", model: model as never, workspace: workspace as never });
  const turn = async (requestContext: RequestContext) => {
    await (await agent.stream("hi", { requestContext })).text;
    return offered;
  };

  const member = await turn(on("lark"));
  assert.equal(member.includes(WORKSPACE_TOOLS.SANDBOX.EXECUTE_COMMAND), true, "a member keeps commands");
  assert.equal(member.includes(WORKSPACE_TOOLS.FILESYSTEM.READ_FILE), true, "a member keeps files");
  assert.equal(member.includes("skill"), true, "a member keeps skills");

  assert.equal(member.includes(WORKSPACE_TOOLS.SEARCH.SEARCH), true, "a member keeps search");

  const visitor = await turn(on("email"));
  assert.deepEqual([...visitor].sort(), SKILLS_ONLY, "a visitor gets skills and nothing else");

  // A marked child is treated the same, and the member's workspace is untouched.
  const child = await turn(context({ [VISITOR_TURN_CONTEXT_KEY]: "1", user_id: "u" }));
  assert.deepEqual([...child].sort(), SKILLS_ONLY, "so does a marked child");
  assert.equal((await turn(on("lark"))).includes(WORKSPACE_TOOLS.SANDBOX.EXECUTE_COMMAND), true);

  // Skill edits reach both kinds of workspace (skill-editor.ts).
  assert.equal(agentWorkspaces("sana").length, 2);
});

test("a skill really loads on a visitor's turn", async () => {
  const { workspace } = await realWorkspace(null);
  let secondPrompt = "";
  let calls = 0;
  const model = new MockLanguageModelV3({
    doStream: async ({ prompt }) => {
      calls += 1;
      if (calls === 1) {
        return stream([
          { type: "stream-start", warnings: [] },
          { type: "tool-call", toolCallId: "c1", toolName: "skill", input: JSON.stringify({ name: "product-facts" }) },
          { type: "finish", finishReason: { unified: "tool-calls", raw: "tool_calls" }, usage },
        ]);
      }
      secondPrompt = JSON.stringify(prompt);
      return say("done");
    },
  });
  const agent = new Agent({ id: "sana", name: "sana", instructions: "Answer.", model: model as never, workspace: workspace as never });
  const output = await agent.stream("hi", { requestContext: on("email"), stopWhen: () => false });
  assert.equal(await output.text, "done");
  assert.equal(secondPrompt.includes("The facts live here."), true, "the skill's text reached the model");
});

test("a stranger's turn keeps reply buttons: they only shape the reply to that person", () => {
  const listed = [LINE_PUSH_TOOL_ID, LINE_STATS_TOOL_ID, "line_reply_buttons"];
  const tools: Record<string, unknown> = Object.fromEntries(listed.map((id) => [id, {}]));
  restrictToListedTools(tools, listed, on("line"));
  assert.deepEqual(Object.keys(tools), ["line_reply_buttons"]);
});

test("a visitor-facing agent can still post a hand-off to the team, but not read the team's groups", () => {
  // The hand-off is the point of a public-facing agent (it posts what the
  // visitor asked for where the team will see it). Reading is the other
  // direction: it would bring the team's conversations out to a stranger.
  const tools: Record<string, unknown> = { group_post: {}, group_read: {}, group_create: {}, agent_create: {} };
  restrictToListedTools(tools, ["group_post", "group_read", "group_create", "agent_create"], on("line"));
  assert.deepEqual(Object.keys(tools), ["group_post"]);
});

test("with the sandbox asked for and unable to start, a member's turn gets skills only; the override brings commands back", async () => {
  const { commandSandboxAvailable, resetCommandSandboxProbeForTests } = await import("./command-sandbox.js");
  const { agentWorkspaceConfig } = await import("./workspace.js");
  const { sharedSkillsPath } = await import("./config.js");
  const root = mkdtempSync(join(tmpdir(), "closed-workspace-"));
  const skillDir = join(sharedSkillsPath(root, "sana"), "product-facts");
  mkdirSync(skillDir, { recursive: true });
  writeFileSync(join(skillDir, "SKILL.md"), "---\nname: product-facts\ndescription: Facts about the product.\n---\n\nThe facts live here.\n");

  let offered: string[] = [];
  const model = new MockLanguageModelV3({
    doStream: async ({ tools }) => {
      offered = (tools ?? []).map((tool) => tool.name);
      return say("ok");
    },
  });
  const memberTurn = async (env: { sandboxIsolation: "bwrap"; sandboxFailOpen?: boolean }) => {
    const workspace = agentWorkspaceConfig({ root, ...env } as never, "sana", [], paired);
    const agent = new Agent({ id: "sana", name: "sana", instructions: "Answer.", model: model as never, workspace: workspace as never });
    await (await agent.stream("hi", { requestContext: on("lark") })).text;
    return offered;
  };

  resetCommandSandboxProbeForTests();
  // The probe fails here, as it would on a computer where bwrap cannot start.
  commandSandboxAvailable(() => ({ ok: false, reason: "probe exited 1: test" }));
  try {
    const closed = await memberTurn({ sandboxIsolation: "bwrap" });
    assert.deepEqual([...closed].sort(), SKILLS_ONLY, "no commands and no files, for a member too");

    const open = await memberTurn({ sandboxIsolation: "bwrap", sandboxFailOpen: true });
    assert.equal(open.includes(WORKSPACE_TOOLS.SANDBOX.EXECUTE_COMMAND), true, "the operator's override runs commands without it");
    assert.equal(open.includes(WORKSPACE_TOOLS.FILESYSTEM.READ_FILE), true);
  } finally {
    resetCommandSandboxProbeForTests();
    // Leave the process as the other tests expect it: no sandbox asked for.
    agentWorkspaceConfig({ root, sandboxIsolation: "none" } as never, "sana", [], paired);
  }
});

// --- Commands on a visitor's turn, where the owner switched them on ---

const openWithCommands = {
  line: { dmPolicy: "open" as const, visitorCommands: true },
  imessage: { dmPolicy: "open" as const, visitorCommands: true },
};

/** Whether a real bubblewrap sandbox can be built on this machine (the agent computer's image has it). */
const BWRAP_HERE = process.platform === "linux" && spawnSync("bwrap", ["--version"]).status === 0;

test("a visitor's turn may run commands only on an open LINE or iMessage line whose owner switched them on", () => {
  assert.equal(visitorCommandsAllowed(on("line"), openWithCommands), true);
  assert.equal(visitorCommandsAllowed(on("imessage"), openWithCommands), true);
  // Not switched on: as before.
  assert.equal(visitorCommandsAllowed(on("line"), open), false);
  assert.equal(visitorCommandsAllowed(on("line"), null), false);
  // One line's switch says nothing about the other.
  assert.equal(visitorCommandsAllowed(on("imessage"), { line: openWithCommands.line, imessage: open.imessage }), false);
  // A stored flag on a line that isn't open means nothing.
  assert.equal(visitorCommandsAllowed(on("line"), { line: { dmPolicy: "paired", visitorCommands: true } }), false);
  // Email has no such setting, whatever the other lines say.
  assert.equal(visitorCommandsAllowed(on("email"), openWithCommands), false);
  // A LINE group follows the account's switch: on when visitors may run them, else off.
  const group = context({ channel: { platform: "line", isDM: false, userId: "sender", channelId: "line:C1" } });
  assert.equal(visitorCommandsAllowed(group, openWithCommands), true);
  assert.equal(visitorCommandsAllowed(group, open), false);
  assert.equal(visitorCommandsAllowed(group, paired), false);
  // A run a visitor's turn delegated carries the marker and no channel.
  assert.equal(visitorCommandsAllowed(context({ [VISITOR_TURN_CONTEXT_KEY]: "1", user_id: "u" }), openWithCommands), false);
});

test("the switch is off for linked members only, starts off when a line is opened, and a save that doesn't mention it keeps it", () => {
  assert.equal(nextVisitorCommands({ dmPolicy: "open" }, "open", true), true);
  assert.equal(nextVisitorCommands({ dmPolicy: "open", visitorCommands: true }, "open", false), false);
  // The "who can chat" buttons send no value.
  assert.equal(nextVisitorCommands({ dmPolicy: "open", visitorCommands: true }, "open", undefined), true);
  assert.equal(nextVisitorCommands({ dmPolicy: "open" }, "open", undefined), false);
  // Linked members only: there are no visitors, so never on, even when asked.
  assert.equal(nextVisitorCommands({ dmPolicy: "open", visitorCommands: true }, "paired", undefined), false);
  assert.equal(nextVisitorCommands({ dmPolicy: "open", visitorCommands: true }, "paired", true), false);
  // Opening a line again does not bring an old choice back.
  assert.equal(nextVisitorCommands({ dmPolicy: "paired", visitorCommands: true }, "open", undefined), false);
  assert.equal(nextVisitorCommands(undefined, "open", undefined), false);
  assert.doesNotMatch(VISITOR_COMMANDS_NEED_SANDBOX, bannedWords("bwrap", "mastra", "runtime"));
});

test("with the switch on and the sandbox working, a visitor gets one command tool beside its skills: no files, no background, nothing else", async () => {
  const { commandSandboxAvailable, resetCommandSandboxProbeForTests } = await import("./command-sandbox.js");
  const { agentWorkspaceConfig, agentWorkspaces } = await import("./workspace.js");
  const { sharedSkillsPath } = await import("./config.js");
  const root = mkdtempSync(join(tmpdir(), "visitor-commands-"));
  const skillDir = join(sharedSkillsPath(root, "sana"), "product-facts");
  mkdirSync(skillDir, { recursive: true });
  writeFileSync(join(skillDir, "SKILL.md"), "---\nname: product-facts\ndescription: Facts about the product.\n---\n\nThe facts live here.\n");

  let offered: string[] = [];
  let system = "";
  const model = new MockLanguageModelV3({
    doStream: async ({ tools, prompt }) => {
      offered = (tools ?? []).map((tool) => tool.name);
      system = JSON.stringify(prompt);
      return say("ok");
    },
  });
  const turn = async (
    env: { sandboxIsolation: "bwrap" | "none"; sandboxFailOpen?: boolean },
    channels: Parameters<typeof isVisitorTurn>[1],
    requestContext: RequestContext,
  ) => {
    const workspace = agentWorkspaceConfig({ root, ...env } as never, "sana", [], channels);
    const agent = new Agent({ id: "sana", name: "sana", instructions: "Answer.", model: model as never, workspace: workspace as never });
    await (await agent.stream("hi", { requestContext })).text;
    return [...offered].sort();
  };
  const WITH_COMMANDS = [...SKILLS_ONLY, WORKSPACE_TOOLS.SANDBOX.EXECUTE_COMMAND].sort();

  resetCommandSandboxProbeForTests();
  commandSandboxAvailable(() => ({ ok: true, reason: "" }));
  try {
    if (BWRAP_HERE) {
      assert.deepEqual(await turn({ sandboxIsolation: "bwrap" }, openWithCommands, on("line")), WITH_COMMANDS);
      assert.match(system, /someone outside the team/, "the turn is told what its sandbox holds");
      assert.match(system, /users\/line-sender\/workspace/);
      assert.equal(agentWorkspaces("sana").length, 1, "one workspace for that visitor");
    } else {
      // No bubblewrap on this machine: the sandbox can't be built, and the turn
      // goes on with skills only rather than failing or running unsandboxed.
      assert.deepEqual(await turn({ sandboxIsolation: "bwrap" }, openWithCommands, on("line")), SKILLS_ONLY);
    }

    // The same agent, the same moment: every other visitor's turn is as before.
    assert.deepEqual(await turn({ sandboxIsolation: "bwrap" }, openWithCommands, on("email")), SKILLS_ONLY, "email never");
    assert.deepEqual(await turn({ sandboxIsolation: "bwrap" }, open, on("line")), SKILLS_ONLY, "not switched on");
    assert.deepEqual(
      await turn({ sandboxIsolation: "bwrap" }, openWithCommands, context({ [VISITOR_TURN_CONTEXT_KEY]: "1", user_id: "u" })),
      SKILLS_ONLY,
      "a delegated child",
    );
    // No sender to give a folder to: skills only.
    assert.deepEqual(
      await turn({ sandboxIsolation: "bwrap" }, openWithCommands, context({ channel: { platform: "line", isDM: true } })),
      SKILLS_ONLY,
    );

    // A visitor's command never runs outside the sandbox: not when none was
    // asked for, and not when the operator let members' commands run without it.
    assert.deepEqual(await turn({ sandboxIsolation: "none" }, openWithCommands, on("line")), SKILLS_ONLY);
    resetCommandSandboxProbeForTests();
    commandSandboxAvailable(() => ({ ok: false, reason: "probe exited 1: test" }));
    assert.deepEqual(await turn({ sandboxIsolation: "bwrap" }, openWithCommands, on("line")), SKILLS_ONLY, "closed");
    assert.deepEqual(
      await turn({ sandboxIsolation: "bwrap", sandboxFailOpen: true }, openWithCommands, on("line")),
      SKILLS_ONLY,
      "fail-open is for members",
    );
  } finally {
    resetCommandSandboxProbeForTests();
    agentWorkspaceConfig({ root, sandboxIsolation: "none" } as never, "sana", [], paired);
  }
});
