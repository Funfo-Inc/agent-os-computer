/**
 * Tools that act for the Agent OS member behind a turn, withheld where there is none.
 *
 * A chat-channel turn (Lark, Slack, Teams, Discord, LINE, iMessage, email) carries
 * the sender's id on that platform, not a member: nothing links a Lark open_id or a
 * LINE user to someone signed in to Agent OS, so the turn has no `user_id`. WeChat
 * is linked: its turns act as the member who connected it (channel-member.ts), so
 * they keep these tools. Each tool below decides what it may do from that member (run access to
 * other agents, edit rights, their tasks, Projects and chats) and refuses without
 * one, so on such a turn the model could only call it to be refused. It was being
 * called: Lark chats on one agent computer hit `agent_list`, `task_manage` and `agent_run`
 * refusals a dozen times between 2026-09 and 2026-11.
 *
 * So those turns don't offer them, and the Channel context block tells the agent to
 * send the person to the web app for that work (`WEB_APP_ONLY_LINE` in
 * agent-request-context.ts). A stopgap on
 * purpose: linking the other platforms' senders to members would let these run there
 * too, and isn't built. Agent OS conversations carry their member (channels.ts) and
 * keep the tools; so does every web chat. Visitors on a public address never had them
 * (visitor-turn.ts) and don't get the line, since they can't sign in.
 *
 * Only tools that refuse on EVERY call without a member are listed. `agent_create`
 * works without one (only seeding subagents needs a member) and the group tools
 * still reach public groups, so they stay.
 *
 * Spelled out as literals to keep this module free of the tools' imports;
 * member-only-tools.test.ts pins each against its tool's exported id.
 */
import { readChannelFromRequestContext, readStringFromRequestContext } from "./agent-request-context.js";

export const MEMBER_ONLY_TOOL_IDS: readonly string[] = [
  // Other agents: dispatch, the roster, their config and sharing, tests.
  "agent_run",
  "agent_list",
  "agent_get",
  "agent_update",
  "agent_share",
  "member_list",
  "agent_eval",
  "agent_assessment",
  // Other chats.
  "agent_chat_list",
  "agent_thread_fetch",
  // Tasks (the agent's own Tasks tab and a Project Manager's any-agent lane).
  "task_manage",
  // Tasks for people: given, listed and reminded for the member asking.
  "task_assign",
  // Projects and their chats.
  "project_list",
  "project_chat_post",
  "project_manage",
  "project_member_list",
  "project_member_add",
  "project_member_remove",
  // Agent computer administration.
  "cli_manage",
  "agent_report",
  "volume_report",
  "security_report",
];

const MEMBER_ONLY = new Set(MEMBER_ONLY_TOOL_IDS);

type ContextLike = { get?: (key: string) => unknown } | null | undefined;

/**
 * A chat-channel turn nobody signed in to Agent OS is behind. Agent OS
 * conversations set `user_id` with the channel marker, so they never match.
 */
export function channelTurnWithoutMember(requestContext: ContextLike): boolean {
  if (!readChannelFromRequestContext(requestContext?.get?.("channel"))) return false;
  return !readStringFromRequestContext(requestContext?.get?.("user_id"));
}

/** Drops the member-only tools from a turn's tool map, in place. Keys are canonical ids. */
export function withholdMemberOnlyTools(tools: Record<string, unknown>): void {
  for (const id of Object.keys(tools)) {
    if (MEMBER_ONLY.has(id)) delete tools[id];
  }
}

/**
 * The stored tool list without them, so the turn's prompt carries no guidance for
 * tools it isn't offered. Takes stored ids, which may be pre-rename aliases.
 */
export function withoutMemberOnlyTools(
  toolNames: readonly string[] | null | undefined,
  canonical: (id: string) => string,
): string[] {
  return (toolNames ?? []).filter((id) => !MEMBER_ONLY.has(canonical(id)));
}
