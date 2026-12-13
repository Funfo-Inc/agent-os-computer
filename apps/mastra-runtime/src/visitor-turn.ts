/**
 * A turn from someone outside the team, on an address anyone can write to.
 *
 * An email address is public, and its From can be forged. A LINE account or an
 * iMessage line with `dmPolicy: "open"` answers anyone who finds it. The message
 * on such a turn is exactly where a prompt injection would arrive, and until now
 * only the agent's instructions stood between it and everything the agent has.
 *
 * So a visitor's turn gets no extras: only the tools the owner listed on the agent,
 * its notes, and its skills. An allowlist on purpose: a tool we attach automatically
 * in future stays out of these turns without anyone remembering to exclude it. The
 * workspace has no commands and no file tools (workspace.ts).
 *
 * This is decided from the channel rather than by a setting, so connecting a public
 * address can't leave an agent exposed by someone forgetting a flag, and the owner's
 * own web chat with the agent keeps its tools.
 *
 * A LINE group is a visitor's turn whatever the account's 1-on-1 setting: the
 * owner switched group replies on for anyone in a group the account is in.
 *
 * Other channels aren't covered: Lark, Slack, Teams, Discord and WeChat reach the
 * people an organization let in, and a paired LINE or iMessage line reaches members,
 * and many of those agents need their tools. Phones have their own gate
 * (caller-origin.ts). See docs/channels/visitor-turns.md.
 *
 * The marker carries the answer to anything this turn starts: `agent_run` forwards
 * it to a child, and a subagent shares the request context. Neither could work it
 * out from the channel, since `dmPolicy` is the parent's.
 */
import { readChannelFromRequestContext, readStringFromRequestContext } from "./agent-request-context.js";

export const VISITOR_TURN_CONTEXT_KEY = "visitor_turn";

/**
 * The part of an agent's channel config that decides who can write to it, and
 * whether a visitor's turn there may run commands (`visitorCommandsAllowed`).
 */
export type PublicChannelConfig = {
  line?: { dmPolicy?: "paired" | "open"; visitorCommands?: boolean; groups?: boolean };
  imessage?: { dmPolicy?: "paired" | "open"; visitorCommands?: boolean };
} | null | undefined;

type ContextLike = { get?: (key: string) => unknown } | null | undefined;

export function isVisitorTurn(requestContext: ContextLike, channels: PublicChannelConfig): boolean {
  if (readStringFromRequestContext(requestContext?.get?.(VISITOR_TURN_CONTEXT_KEY))) return true;
  const channel = readChannelFromRequestContext(requestContext?.get?.("channel"));
  const platform = channel?.platform;
  if (platform === "email") return true;
  // A LINE group answers anyone in it, whoever the account lets write 1-on-1.
  if (platform === "line") return channel?.isDM === false || channels?.line?.dmPolicy === "open";
  if (platform === "imessage") return channels?.imessage?.dmPolicy === "open";
  return false;
}

/**
 * Whether this visitor's turn may run commands.
 *
 * Off unless the agent's owner switched it on for that LINE or iMessage line, which
 * must be open to anyone. On LINE the same switch covers the account's groups:
 * a group turn is a visitor's, so it runs commands when the owner let visitors
 * on that account run them, and never otherwise. A group sender LINE didn't
 * name has no folder to give, so no sandbox (command-sandbox.ts) and no
 * commands either. A public support agent needs it to look things up with a
 * CLI it is signed in to (`lark-cli … --as bot`). The commands run in the visitor
 * sandbox (command-sandbox.ts), which holds the visitor's own folder and the agent's
 * Lark bot token and nothing else of the agent: no other sign-in, no other person's
 * files, no Project. What the visitor can then reach in Lark is what the bot can
 * reach, so its owner limits the bot on the Lark side.
 *
 * Never for email (no setting: a From can be forged), and never for a run a visitor's
 * turn delegated: `agent_run` forwards the marker but not the channel, so the child
 * has nothing to read an owner's choice from. A subagent shares the turn's context and
 * is held to its own channel settings, not its parent's.
 */
export function visitorCommandsAllowed(requestContext: ContextLike, channels: PublicChannelConfig): boolean {
  const platform = readChannelFromRequestContext(requestContext?.get?.("channel"))?.platform;
  if (platform === "line") {
    return channels?.line?.dmPolicy === "open" && channels.line.visitorCommands === true;
  }
  if (platform === "imessage") {
    return channels?.imessage?.dmPolicy === "open" && channels.imessage.visitorCommands === true;
  }
  return false;
}

/**
 * What a line's `visitorCommands` becomes when its settings are saved. A line for
 * linked members only has no visitors, so it is always off there, and coming back to
 * "anyone" starts off again. A save that doesn't mention it (the "who can chat"
 * buttons) keeps it as it was.
 */
export function nextVisitorCommands(
  current: { dmPolicy?: "paired" | "open"; visitorCommands?: boolean } | undefined,
  dmPolicy: "paired" | "open",
  requested: boolean | undefined,
): boolean {
  if (dmPolicy !== "open") return false;
  if (typeof requested === "boolean") return requested;
  return current?.dmPolicy === "open" && current.visitorCommands === true;
}

/** What the owner is told when the setting can't be switched on here. */
export const VISITOR_COMMANDS_NEED_SANDBOX =
  "Commands for people outside the team run in the command sandbox, and it isn't running on this agent computer. Restart the agent computer from Settings → Overview and try again.";

/**
 * Not even when an owner lists them. Spelled out to keep this module free of the tools'
 * imports; visitor-turn.test.ts pins them.
 *
 * - A task runs later with the agent's commands and no visitor behind it.
 * - A link goes public on the sender's own words, so a stranger could have a scam page
 *   published on our domain.
 * - Sending a file into the chat (`chat_send_file`) would hand the agent's files to a
 *   stranger.
 * - The baseline every seeded agent lists without its owner choosing it
 *   (`DEFAULT_AGENT_BASE_TOOLS`): `skill_upsert` would let a stranger rewrite what the
 *   agent knows, `agent_run` would reach the rest of the team and the Drive tools the
 *   team's files. The rest is no use to someone who can't answer a card or see a plan.
 * - An Official Account's own tools: a stranger must not be able to message its other
 *   followers, read who they are, or change what they all see.
 * - The browser's sign-in and hand-over tools: they type the owner's saved passwords,
 *   ask a member to save one, or hand a member the controls. Listing any browser tool
 *   lists the whole browser bundle (bundles.ts), so without this a stranger's turn
 *   could drive the owner's saved sign-ins. `browser_link` too: it links the
 *   agent's browser, which only members can open, and a visitor cannot sign in.
 * - Reading the team's groups, and making groups or agents: a group tool an agent
 *   lists reaches every public group with no person behind it (agent-groups.ts), so
 *   `group_read` would read the team's conversations out to a stranger, and nobody
 *   outside the team should be able to have a group or an agent created.
 *   `group_post` is NOT here on purpose: posting a hand-off to the team is what a
 *   public-facing agent is for.
 */
export const VISITOR_WITHHELD_TOOL_IDS = [
  "task_manage",
  "task_assign",
  "html_link",
  "html_link_visibility",
  "file_link",
  "chat_send_file",
  "write_todos",
  "read_todos",
  "ask_user",
  "skill_upsert",
  "agent_run",
  "drive_upload",
  "drive_download",
  "line_notify",
  "line_followers",
  "line_push",
  "line_rich_menu",
  "line_stats",
  "browser_fill_secret",
  "browser_request_signin",
  "browser_request_takeover",
  "browser_link",
  "group_read",
  "group_create",
  "agent_create",
] as const;

/** What a visitor's turn may use of the tools listed on an agent. */
export function visitorListedTools(listed: readonly string[]): string[] {
  const withheld = new Set<string>(VISITOR_WITHHELD_TOOL_IDS);
  return listed.filter((id) => !withheld.has(id));
}

/**
 * Cut a visitor's turn down to the tools the owner listed on the agent, less the ones
 * above, and leave the marker for whatever the turn delegates to. Tools run in this
 * same request context, which is how `agent_run` and a subagent see it.
 */
export function restrictToListedTools(
  tools: Record<string, unknown>,
  listed: readonly string[],
  requestContext: unknown,
): void {
  (requestContext as { set?: (key: string, value: unknown) => void } | null | undefined)?.set?.(
    VISITOR_TURN_CONTEXT_KEY,
    "1",
  );
  const allowed = new Set(visitorListedTools(listed));
  for (const id of Object.keys(tools)) {
    if (!allowed.has(id)) delete tools[id];
  }
}
