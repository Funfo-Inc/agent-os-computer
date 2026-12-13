/**
 * A chat-channel turn with nobody signed in behind it isn't offered the tools that
 * act for a member (member-only-tools.ts), and its Channel context block says
 * where that work happens instead.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { formatChannelContextBlock, WEB_APP_ONLY_LINE } from "./agent-request-context.js";
import {
  MEMBER_ONLY_TOOL_IDS,
  channelTurnWithoutMember,
  withholdMemberOnlyTools,
  withoutMemberOnlyTools,
} from "./member-only-tools.js";
import { canonicalToolId } from "./tool-id-aliases.js";
import { knownRuntimeToolIds } from "./tools.js";
import {
  AGENT_CREATE_TOOL_ID,
  AGENT_GET_TOOL_ID,
  AGENT_LIST_TOOL_ID,
  AGENT_SHARE_TOOL_ID,
  AGENT_UPDATE_TOOL_ID,
  MEMBER_LIST_TOOL_ID,
} from "./tools/agent-admin.js";
import { AGENT_CHAT_LIST_TOOL_ID } from "./tools/agent-chat-list.js";
import { AGENT_EVAL_TOOL_ID } from "./tools/agent-eval.js";
import { AGENT_RUN_TOOL_ID } from "./tools/agent-run.js";
import { CLI_MANAGE_TOOL_ID } from "./tools/cli-manage.js";
import {
  PROJECT_MANAGE_TOOL_ID,
  PROJECT_LIST_TOOL_ID,
  PROJECT_MEMBER_ADD_TOOL_ID,
  PROJECT_MEMBER_LIST_TOOL_ID,
  PROJECT_MEMBER_REMOVE_TOOL_ID,
} from "./tools/project-admin.js";
import { PROJECT_CHAT_POST_TOOL_ID } from "./tools/project-chat.js";
import { TASK_MANAGE_TOOL_ID } from "./tools/schedules.js";
import { TASK_ASSIGN_TOOL_ID } from "./tools/task-assign.js";
import { AGENT_REPORT_TOOL_ID, SECURITY_REPORT_TOOL_ID, VOLUME_REPORT_TOOL_ID } from "./tools/workspace-ops.js";

function context(values: Record<string, unknown>) {
  return { get: (key: string) => values[key] };
}

const LARK_DM = { platform: "lark", isDM: true, userId: "ou_sender", messageId: "om_1" };

test("the literals match the tools' own ids", () => {
  const exported = [
    AGENT_RUN_TOOL_ID,
    AGENT_LIST_TOOL_ID,
    AGENT_GET_TOOL_ID,
    AGENT_UPDATE_TOOL_ID,
    AGENT_SHARE_TOOL_ID,
    MEMBER_LIST_TOOL_ID,
    AGENT_EVAL_TOOL_ID,
    AGENT_CHAT_LIST_TOOL_ID,
    TASK_MANAGE_TOOL_ID,
    TASK_ASSIGN_TOOL_ID,
    PROJECT_LIST_TOOL_ID,
    PROJECT_CHAT_POST_TOOL_ID,
    PROJECT_MANAGE_TOOL_ID,
    PROJECT_MEMBER_LIST_TOOL_ID,
    PROJECT_MEMBER_ADD_TOOL_ID,
    PROJECT_MEMBER_REMOVE_TOOL_ID,
    CLI_MANAGE_TOOL_ID,
    AGENT_REPORT_TOOL_ID,
    VOLUME_REPORT_TOOL_ID,
    SECURITY_REPORT_TOOL_ID,
  ];
  for (const id of exported) assert.ok(MEMBER_ONLY_TOOL_IDS.includes(id), `${id} is listed`);
  // The two without an exported id still have to be real tools.
  const known = knownRuntimeToolIds();
  for (const id of MEMBER_ONLY_TOOL_IDS) assert.ok(known.has(id), `${id} is a runtime tool`);
  assert.ok(MEMBER_ONLY_TOOL_IDS.includes("agent_thread_fetch"));
  assert.ok(MEMBER_ONLY_TOOL_IDS.includes("agent_assessment"));
  // Works without a member, so it stays offered.
  assert.ok(!MEMBER_ONLY_TOOL_IDS.includes(AGENT_CREATE_TOOL_ID));
});

test("only a channel turn with no member behind it", () => {
  assert.equal(channelTurnWithoutMember(context({ channel: LARK_DM })), true);
  assert.equal(channelTurnWithoutMember(context({ channel: { platform: "wechat", isDM: true } })), true);
  // An Agent OS conversation carries its member.
  assert.equal(
    channelTurnWithoutMember(context({ channel: { platform: "agentos", isDM: false }, user_id: "user-1" })),
    false,
  );
  // Web chat and background lanes aren't channel turns.
  assert.equal(channelTurnWithoutMember(context({ session_id: "s1", user_id: "user-1" })), false);
  assert.equal(channelTurnWithoutMember(context({ background_run_id: "run-1" })), false);
  assert.equal(channelTurnWithoutMember(undefined), false);
  // A blank user_id is no member.
  assert.equal(channelTurnWithoutMember(context({ channel: LARK_DM, user_id: "  " })), true);
});

test("withholds the member-only tools and keeps the rest", () => {
  const tools: Record<string, unknown> = Object.fromEntries(
    [...MEMBER_ONLY_TOOL_IDS, "agent_create", "group_post", "group_read", "reply_buttons", "web_search"].map(
      (id) => [id, {}],
    ),
  );
  withholdMemberOnlyTools(tools);
  assert.deepEqual(Object.keys(tools).sort(), ["agent_create", "group_post", "group_read", "reply_buttons", "web_search"]);
});

test("drops their guidance, old ids included", () => {
  const stored = ["agent_run", "task_list", "schedule_manage", "feed_post", "web_search", "agent_create"];
  assert.deepEqual(withoutMemberOnlyTools(stored, canonicalToolId), ["feed_post", "web_search", "agent_create"]);
  assert.deepEqual(withoutMemberOnlyTools(null, canonicalToolId), []);
});

test("the Channel context block sends the person to the web app, never a visitor", () => {
  const member = formatChannelContextBlock({ channel: { ...LARK_DM, channelId: null, userName: null }, webAppOnly: true });
  assert.ok(member.includes(WEB_APP_ONLY_LINE));
  const visitor = formatChannelContextBlock({
    channel: { platform: "email", isDM: true, channelId: null, messageId: null, userId: "a@example.com", userName: null },
    webAppOnly: true,
    visitor: true,
  });
  assert.ok(!visitor.includes(WEB_APP_ONLY_LINE));
  const agentOs = formatChannelContextBlock({ channel: { ...LARK_DM, channelId: null, userName: null } });
  assert.ok(!agentOs.includes(WEB_APP_ONLY_LINE));
});
