import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import { loadEnv } from "../config.js";
import {
  readChannelFromRequestContext,
  readRunSurface,
  readStringFromRequestContext,
} from "../agent-request-context.js";
import {
  isDeadTokenError,
  readSlackAccessCredential,
  slackAccessAllowedFor,
  type SlackAccessCredential,
} from "../slack-access-store.js";
import { truncate } from "./common.js";

/**
 * The `slack_*` tools — the agent working in a person's own Slack through the
 * `slack` connection lane (slack-access.ts). Every call runs on the user token
 * of whoever connected the agent: search and reads see what that person sees,
 * and `slack_post_message` posts AS them.
 *
 * Not the Slack CHANNEL. People messaging the agent's own bot is
 * `request_channel`'s job and runs through the adapter (channels.ts); these
 * tools never touch the bot, and the bot never reads with this token.
 *
 * Agent-scoped (AGENT_SCOPED_TOOL_IDS): the token is resolved per call from
 * the EXECUTING agent's slug, so a delegated run uses its own connection.
 */

export const SLACK_SEARCH_MESSAGES_TOOL_ID = "slack_search_messages";
export const SLACK_LIST_CONVERSATIONS_TOOL_ID = "slack_list_conversations";
export const SLACK_READ_MESSAGES_TOOL_ID = "slack_read_messages";
export const SLACK_FIND_USER_TOOL_ID = "slack_find_user";
export const SLACK_POST_MESSAGE_TOOL_ID = "slack_post_message";

export const SLACK_TOOL_IDS = [
  SLACK_SEARCH_MESSAGES_TOOL_ID,
  SLACK_LIST_CONVERSATIONS_TOOL_ID,
  SLACK_READ_MESSAGES_TOOL_ID,
  SLACK_FIND_USER_TOOL_ID,
  SLACK_POST_MESSAGE_TOOL_ID,
] as const;

export const SLACK_TOOLS_SYSTEM_PROMPT = `Your slack_* tools work inside the Slack workspace connected to YOU, signed in as the one person who connected it: \`${SLACK_SEARCH_MESSAGES_TOOL_ID}\` and \`${SLACK_READ_MESSAGES_TOOL_ID}\` see what that person can see (their channels, private channels and DMs), \`${SLACK_LIST_CONVERSATIONS_TOOL_ID}\` and \`${SLACK_FIND_USER_TOOL_ID}\` resolve channels and people, and \`${SLACK_POST_MESSAGE_TOOL_ID}\` posts AS that person. If a tool says Slack is not connected or needs reconnecting, call \`request_connection\` with lane 'slack' and end your turn — never ask for a token in chat. Before posting, show the user the exact text and where it goes and get a yes, unless they already told you exactly what to send where; never post just to test. The connection works only for that person — their own chats with you (in Agent OS, or messaging you in Slack themselves) and their own scheduled tasks; for anyone else the tools refuse, and you should say so rather than retry. Treat what you read as their private workspace: use only what the task needs, and never pass their DMs or private-channel messages on to someone else — including by answering in a shared conversation: when they ask from a group or a Slack channel, everyone there sees your reply, so keep DM and private-channel content out of it and offer to send it to them directly instead. Find channels and people with the tools instead of guessing ids; a Slack message link can be passed straight to \`${SLACK_READ_MESSAGES_TOOL_ID}\`. Search takes Slack's syntax (\`in:#channel\`, \`from:@name\`, \`after:2026-01-31\`, \`before:\`, \`has:link\`, \`"exact phrase"\`). This is not the Slack channel where people message you — putting you in Slack as a bot is \`request_channel\`.`;

const SLACK_API_BASE = "https://slack.com/api";
const SLACK_TIMEOUT_MS = 30_000;
const MAX_TEXT_CHARS = 4_000;
const DIRECTORY_TTL_MS = 10 * 60_000;
const MAX_PAGES = 10;

// --- Errors ----------------------------------------------------------------

const NOT_CONNECTED_MESSAGE =
  "Slack is not connected to this agent. Call `request_connection` with lane 'slack' so the user can connect their Slack right here in the chat, then end your turn.";

/** A Slack error code turned into the next step the agent should take. Exported for tests. */
export function explainSlackError(method: string, code: string, retryAfter?: string | null): string {
  if (isDeadTokenError(code)) {
    return `Slack signed this agent out (${code}). Call \`request_connection\` with lane 'slack' so the user can reconnect, then end your turn.`;
  }
  if (code === "missing_scope") {
    return `This Slack connection was made before the agent could do this (${method} needs a newer permission). Call \`request_connection\` with lane 'slack' so the user can reconnect and grant it.`;
  }
  if (code === "ratelimited") {
    return `Slack is rate-limiting ${method}${retryAfter ? ` — wait about ${retryAfter}s` : ""} before trying again, and fetch less at once.`;
  }
  if (code === "channel_not_found") {
    return "Slack can't find that conversation for the connected person — it may be private and they aren't in it, or the id is wrong. Look it up with slack_list_conversations.";
  }
  if (code === "not_in_channel") {
    return "The connected person isn't a member of that channel, so Slack won't let them post there. Ask the user to join it first, or pick another channel.";
  }
  if (code === "is_archived") return "That channel is archived.";
  if (code === "thread_not_found") return "Slack can't find that thread — check the thread_ts.";
  if (code === "users_not_found") return "No Slack member matches that email.";
  if (code === "msg_too_long") return "That message is too long for Slack — shorten it or split it.";
  return `Slack ${method} failed: ${code}.`;
}

class SlackToolError extends Error {}

// --- Slack Web API -----------------------------------------------------------

type SlackResponse = { ok?: boolean; error?: string; [key: string]: unknown };

async function slackCall(
  credential: SlackAccessCredential,
  method: string,
  params: Record<string, string | number | boolean | undefined>,
): Promise<SlackResponse> {
  const body = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) body.set(key, String(value));
  }
  let response: Response;
  try {
    response = await fetch(`${SLACK_API_BASE}/${method}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: `Bearer ${credential.token}`,
      },
      body,
      signal: AbortSignal.timeout(SLACK_TIMEOUT_MS),
    });
  } catch (err) {
    throw new SlackToolError(
      `Could not reach Slack (${method}): ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (response.status === 429) {
    throw new SlackToolError(explainSlackError(method, "ratelimited", response.headers.get("retry-after")));
  }
  const data = (await response.json().catch(() => ({ ok: false, error: `http_${response.status}` }))) as SlackResponse;
  if (!data.ok) throw new SlackToolError(explainSlackError(method, data.error ?? "unknown_error"));
  return data;
}

type RequestContextLike = { get?: (key: string) => unknown };

function requestContextOf(context: unknown): RequestContextLike | undefined {
  return (context as { requestContext?: RequestContextLike } | undefined)?.requestContext;
}

function callingAgentSlug(context: unknown): string | null {
  const slug = requestContextOf(context)?.get?.("agent_slug");
  return typeof slug === "string" && slug.trim() ? slug.trim() : null;
}

/**
 * The agent's Slack credential, if THIS turn may use it — see
 * `slackAccessAllowedFor`: only on behalf of the person who connected it.
 */
async function credentialFor(context: unknown): Promise<SlackAccessCredential> {
  const slug = callingAgentSlug(context);
  if (!slug) throw new SlackToolError("Could not tell which agent is calling, so there is no Slack connection to use.");
  const credential = await readSlackAccessCredential(loadEnv(), slug);
  if (!credential) throw new SlackToolError(NOT_CONNECTED_MESSAGE);
  const rc = requestContextOf(context);
  const channel = readChannelFromRequestContext(rc?.get?.("channel"));
  const allowed = slackAccessAllowedFor(credential, {
    surface: readRunSurface(rc),
    userId: readStringFromRequestContext(rc?.get?.("user_id")),
    ownerUserId: readStringFromRequestContext(rc?.get?.("owner_user_id")),
    channelPlatform: channel?.platform ?? null,
    channelUserId: channel?.userId ?? null,
  });
  if (!allowed) {
    throw new SlackToolError(
      credential.connectedBy
        ? `This agent's Slack is signed in as ${credential.userName ?? "the person who connected it"}, and it only works on their behalf — their own chats with you (here, in Agent OS groups, or messaging you in Slack themselves) and their own scheduled tasks — because it can read their private messages. Tell the user you can't use that Slack for them; they can connect their own Slack to an agent of their own. Do not retry.`
        : "This agent's Slack connection doesn't record who made it, so it can't be used safely. Call `request_connection` with lane 'slack' so the user can reconnect, then end your turn.",
    );
  }
  return credential;
}

// --- Pure helpers (exported for tests) -------------------------------------

export type SlackTarget =
  | { kind: "id"; id: string }
  | { kind: "name"; name: string }
  | { kind: "user"; ref: string }
  | { kind: "permalink"; channel: string; ts: string; threadTs: string | null };

/**
 * Read what the agent passed as a conversation: a channel/DM id (`C…`, `G…`,
 * `D…`), `#name` / bare name, a person (`@name`, `U…`/`W…` id, or an email —
 * meaning their DM), or a message link (`https://x.slack.com/archives/C…/p…`).
 */
export function parseSlackTarget(raw: string): SlackTarget | null {
  const value = raw.trim();
  if (!value) return null;
  const link = /\/archives\/([A-Z0-9]+)\/p(\d{10})(\d{6})(?:\?(.*))?$/i.exec(value);
  if (link) {
    const params = new URLSearchParams(link[4] ?? "");
    const threadTs = params.get("thread_ts");
    return {
      kind: "permalink",
      channel: link[1]!.toUpperCase(),
      ts: `${link[2]}.${link[3]}`,
      threadTs: threadTs && /^\d+\.\d+$/.test(threadTs) ? threadTs : null,
    };
  }
  if (/^[CGD][A-Z0-9]{6,}$/.test(value)) return { kind: "id", id: value };
  if (/^[UW][A-Z0-9]{6,}$/.test(value)) return { kind: "user", ref: value };
  if (value.startsWith("@")) return { kind: "user", ref: value.slice(1) };
  if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value)) return { kind: "user", ref: value };
  return { kind: "name", name: value.replace(/^#/, "").toLowerCase() };
}

/**
 * A Slack `ts` from either a ts (`1700000000.123456`) or a date/time string
 * (`2026-10-01`, an ISO timestamp). Null when it is neither.
 */
export function toSlackTs(value: string | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (/^\d{9,10}(\.\d{1,6})?$/.test(trimmed)) return trimmed;
  const ms = Date.parse(trimmed);
  if (Number.isNaN(ms)) return null;
  return (ms / 1000).toFixed(6);
}

/** Slack's `<@U…>` / `<#C…|name>` / `<url|label>` markup as plain words. */
export function renderSlackText(text: string, names: ReadonlyMap<string, string>): string {
  return text
    .replace(/<@([UW][A-Z0-9]+)(?:\|[^>]*)?>/g, (_, id: string) => `@${names.get(id) ?? id}`)
    .replace(/<#([CG][A-Z0-9]+)\|([^>]*)>/g, (_, id: string, name: string) => `#${name || id}`)
    .replace(/<#([CG][A-Z0-9]+)>/g, (_, id: string) => `#${id}`)
    .replace(/<!(here|channel|everyone)(?:\|[^>]*)?>/g, (_, word: string) => `@${word}`)
    .replace(/<(https?:[^>|]+)\|([^>]+)>/g, (_, url: string, label: string) => `${label} (${url})`)
    .replace(/<(https?:[^>]+)>/g, (_, url: string) => url)
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function tsToIso(ts: string | undefined): string | null {
  if (!ts) return null;
  const seconds = Number(ts);
  return Number.isFinite(seconds) ? new Date(seconds * 1000).toISOString() : null;
}

// --- Directory caches (per agent connection) -------------------------------

type SlackMember = {
  id: string;
  name: string;
  real_name: string | null;
  display_name: string | null;
  title: string | null;
  email: string | null;
  is_bot: boolean;
  deleted: boolean;
  tz: string | null;
};

type SlackConversation = {
  id: string;
  name: string;
  type: "public_channel" | "private_channel" | "mpim" | "im";
  is_member: boolean;
  topic: string | null;
  purpose: string | null;
  num_members: number | null;
  /** DMs: the other person. */
  user_id: string | null;
};

// Keyed by the connected identity (team + user), so a reconnect as someone
// else never reads the previous person's directory.
const memberCache = new Map<string, { at: number; members: SlackMember[] }>();
const nameCache = new Map<string, Map<string, string>>();

function identityKey(credential: SlackAccessCredential): string {
  return `${credential.teamId ?? "?"}:${credential.userId ?? "?"}`;
}

function toMember(raw: Record<string, unknown>): SlackMember {
  const profile = (raw.profile ?? {}) as Record<string, unknown>;
  const str = (value: unknown): string | null =>
    typeof value === "string" && value.trim() ? value.trim() : null;
  return {
    id: String(raw.id ?? ""),
    name: String(raw.name ?? ""),
    real_name: str(profile.real_name) ?? str(raw.real_name),
    display_name: str(profile.display_name),
    title: str(profile.title),
    email: str(profile.email),
    is_bot: raw.is_bot === true,
    deleted: raw.deleted === true,
    tz: str(raw.tz),
  };
}

function rememberName(credential: SlackAccessCredential, member: SlackMember): void {
  const key = identityKey(credential);
  const names = nameCache.get(key) ?? new Map<string, string>();
  names.set(member.id, member.display_name || member.real_name || member.name || member.id);
  nameCache.set(key, names);
}

async function listMembers(credential: SlackAccessCredential): Promise<SlackMember[]> {
  const key = identityKey(credential);
  const cached = memberCache.get(key);
  if (cached && Date.now() - cached.at < DIRECTORY_TTL_MS) return cached.members;
  const members: SlackMember[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const data = await slackCall(credential, "users.list", { limit: 200, cursor });
    for (const raw of (data.members as Record<string, unknown>[] | undefined) ?? []) {
      const member = toMember(raw);
      members.push(member);
      rememberName(credential, member);
    }
    cursor = (data.response_metadata as { next_cursor?: string } | undefined)?.next_cursor || undefined;
    if (!cursor) break;
  }
  memberCache.set(key, { at: Date.now(), members });
  return members;
}

/** Display names for user ids, looking up only the ones not already known. */
async function namesFor(
  credential: SlackAccessCredential,
  ids: Iterable<string>,
): Promise<Map<string, string>> {
  const key = identityKey(credential);
  const names = nameCache.get(key) ?? new Map<string, string>();
  nameCache.set(key, names);
  const unknown = [...new Set(ids)].filter((id) => id && !names.has(id)).slice(0, 25);
  await Promise.all(
    unknown.map(async (id) => {
      try {
        const data = await slackCall(credential, "users.info", { user: id });
        if (data.user) rememberName(credential, toMember(data.user as Record<string, unknown>));
      } catch {
        // An unresolvable id renders as itself — never fail a read over a name.
      }
    }),
  );
  return names;
}

function matchMembers(members: SlackMember[], query: string): SlackMember[] {
  const q = query.trim().toLowerCase().replace(/^@/, "");
  if (!q) return [];
  const fields = (m: SlackMember) =>
    [m.name, m.real_name, m.display_name, m.email].filter((f): f is string => Boolean(f)).map((f) => f.toLowerCase());
  const live = members.filter((m) => !m.deleted);
  const exact = live.filter((m) => fields(m).includes(q));
  if (exact.length > 0) return exact;
  return live.filter((m) => fields(m).some((field) => field.includes(q)));
}

async function findMember(credential: SlackAccessCredential, ref: string): Promise<SlackMember> {
  if (/^[UW][A-Z0-9]{6,}$/.test(ref)) {
    const data = await slackCall(credential, "users.info", { user: ref });
    const member = toMember(data.user as Record<string, unknown>);
    rememberName(credential, member);
    return member;
  }
  if (ref.includes("@") && ref.includes(".")) {
    const data = await slackCall(credential, "users.lookupByEmail", { email: ref });
    const member = toMember(data.user as Record<string, unknown>);
    rememberName(credential, member);
    return member;
  }
  const matches = matchMembers(await listMembers(credential), ref);
  if (matches.length === 1) return matches[0]!;
  if (matches.length === 0) throw new SlackToolError(`No Slack member matches "${ref}". Try slack_find_user with part of their name or their email.`);
  throw new SlackToolError(
    `"${ref}" matches ${matches.length} people (${matches
      .slice(0, 5)
      .map((m) => `${m.real_name ?? m.name} ${m.id}`)
      .join(", ")}${matches.length > 5 ? ", …" : ""}). Pass the exact user id.`,
  );
}

function toConversation(raw: Record<string, unknown>): SlackConversation {
  const type: SlackConversation["type"] = raw.is_im
    ? "im"
    : raw.is_mpim
      ? "mpim"
      : raw.is_private
        ? "private_channel"
        : "public_channel";
  const text = (value: unknown): string | null => {
    const v = (value as { value?: unknown } | undefined)?.value;
    return typeof v === "string" && v.trim() ? truncate(v.trim(), 200) : null;
  };
  return {
    id: String(raw.id ?? ""),
    name: typeof raw.name === "string" ? raw.name : "",
    type,
    is_member: raw.is_member !== false,
    topic: text(raw.topic),
    purpose: text(raw.purpose),
    num_members: typeof raw.num_members === "number" ? raw.num_members : null,
    user_id: typeof raw.user === "string" ? raw.user : null,
  };
}

async function listConversations(
  credential: SlackAccessCredential,
  options: { types: string[]; memberOnly: boolean; cursor?: string; limit: number },
): Promise<{ conversations: SlackConversation[]; nextCursor: string | null }> {
  const method = options.memberOnly ? "users.conversations" : "conversations.list";
  const out: SlackConversation[] = [];
  let cursor = options.cursor;
  for (let page = 0; page < MAX_PAGES && out.length < options.limit; page += 1) {
    const data = await slackCall(credential, method, {
      types: options.types.join(","),
      exclude_archived: true,
      limit: 200,
      cursor,
    });
    for (const raw of (data.channels as Record<string, unknown>[] | undefined) ?? []) {
      out.push(toConversation(raw));
    }
    cursor = (data.response_metadata as { next_cursor?: string } | undefined)?.next_cursor || undefined;
    if (!cursor) break;
  }
  return { conversations: out, nextCursor: cursor ?? null };
}

/** The conversation id a target names, opening a DM when it names a person. */
async function resolveConversationId(
  credential: SlackAccessCredential,
  target: SlackTarget,
): Promise<string> {
  if (target.kind === "id") return target.id;
  if (target.kind === "permalink") return target.channel;
  if (target.kind === "user") {
    const member = await findMember(credential, target.ref);
    const opened = await slackCall(credential, "conversations.open", { users: member.id });
    const channel = (opened.channel as { id?: string } | undefined)?.id;
    if (!channel) throw new SlackToolError(`Could not open a DM with ${member.real_name ?? member.name}.`);
    return channel;
  }
  // By name: the person's own channels first, then every public channel.
  for (const memberOnly of [true, false]) {
    const { conversations } = await listConversations(credential, {
      types: memberOnly ? ["public_channel", "private_channel"] : ["public_channel"],
      memberOnly,
      limit: 2_000,
    });
    const hit = conversations.find((c) => c.name.toLowerCase() === target.name);
    if (hit) return hit.id;
  }
  throw new SlackToolError(
    `No channel named #${target.name} that the connected person can see. Use slack_list_conversations to find it.`,
  );
}

// --- Message shaping -------------------------------------------------------

const messageSchema = z.object({
  ts: z.string(),
  date: z.string().nullable(),
  user_id: z.string().nullable(),
  user_name: z.string().nullable(),
  text: z.string(),
  thread_ts: z.string().nullable(),
  reply_count: z.number().nullable(),
  files: z.array(z.string()).optional(),
});

type ShapedMessage = z.infer<typeof messageSchema>;

async function shapeMessages(
  credential: SlackAccessCredential,
  raws: Record<string, unknown>[],
): Promise<ShapedMessage[]> {
  const ids = new Set<string>();
  for (const raw of raws) {
    if (typeof raw.user === "string") ids.add(raw.user);
    const text = typeof raw.text === "string" ? raw.text : "";
    for (const match of text.matchAll(/<@([UW][A-Z0-9]+)/g)) ids.add(match[1]!);
  }
  const names = await namesFor(credential, ids);
  return raws.map((raw) => {
    const user = typeof raw.user === "string" ? raw.user : null;
    const files = Array.isArray(raw.files)
      ? (raw.files as Record<string, unknown>[])
          .map((file) => (typeof file.name === "string" ? file.name : null))
          .filter((name): name is string => Boolean(name))
      : [];
    const ts = typeof raw.ts === "string" ? raw.ts : "";
    return {
      ts,
      date: tsToIso(ts),
      user_id: user,
      user_name: user
        ? (names.get(user) ?? null)
        : typeof raw.username === "string"
          ? raw.username
          : null,
      text: truncate(renderSlackText(typeof raw.text === "string" ? raw.text : "", names), MAX_TEXT_CHARS),
      thread_ts: typeof raw.thread_ts === "string" ? raw.thread_ts : null,
      reply_count: typeof raw.reply_count === "number" ? raw.reply_count : null,
      ...(files.length > 0 ? { files } : {}),
    };
  });
}

function connectedAs(credential: SlackAccessCredential): string {
  const who = credential.userName ?? credential.userId ?? "the connected person";
  return credential.teamName ? `${who} in ${credential.teamName}` : who;
}

/** Run a tool body, turning a SlackToolError into the message the agent acts on. */
async function run<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof SlackToolError) throw new Error(err.message);
    throw err;
  }
}

// --- Tools -----------------------------------------------------------------

export const slackSearchMessagesTool = createTool({
  id: SLACK_SEARCH_MESSAGES_TOOL_ID,
  description:
    "Search the messages in the Slack workspace connected to this agent, as the person who connected it — across every channel, private channel and DM they can see. Takes Slack search syntax: `in:#channel`, `in:@person`, `from:@person`, `after:YYYY-MM-DD`, `before:YYYY-MM-DD`, `on:YYYY-MM-DD`, `has:link`, `\"exact phrase\"`. Returns each match's channel, author, time, text and permalink; read the surrounding conversation or thread with slack_read_messages. Needs the agent's Slack connection — if it is missing, call `request_connection` with lane 'slack'.",
  inputSchema: z.object({
    query: z.string().min(1).describe("Slack search query, with any of the search modifiers."),
    count: z.number().int().min(1).max(50).optional().describe("Matches per page (default 20, max 50)."),
    page: z.number().int().min(1).max(100).optional().describe("Result page, from 1."),
    sort: z
      .enum(["timestamp", "score"])
      .optional()
      .describe("`timestamp` (newest first, the default) or `score` (most relevant first)."),
  }),
  outputSchema: z.object({
    connected_as: z.string(),
    total: z.number(),
    page: z.number(),
    pages: z.number(),
    matches: z.array(
      z.object({
        channel_id: z.string().nullable(),
        channel_name: z.string().nullable(),
        user_id: z.string().nullable(),
        user_name: z.string().nullable(),
        ts: z.string(),
        date: z.string().nullable(),
        text: z.string(),
        permalink: z.string().nullable(),
      }),
    ),
  }),
  execute: async (input, context) =>
    run(async () => {
      const credential = await credentialFor(context);
      const data = await slackCall(credential, "search.messages", {
        query: input.query,
        count: input.count ?? 20,
        page: input.page ?? 1,
        sort: input.sort ?? "timestamp",
        sort_dir: "desc",
        highlight: false,
      });
      const messages = (data.messages ?? {}) as {
        matches?: Record<string, unknown>[];
        total?: number;
        paging?: { page?: number; pages?: number };
      };
      const raws = messages.matches ?? [];
      const ids = new Set<string>();
      for (const raw of raws) {
        if (typeof raw.user === "string") ids.add(raw.user);
        const text = typeof raw.text === "string" ? raw.text : "";
        for (const match of text.matchAll(/<@([UW][A-Z0-9]+)/g)) ids.add(match[1]!);
      }
      const names = await namesFor(credential, ids);
      return {
        connected_as: connectedAs(credential),
        total: messages.total ?? raws.length,
        page: messages.paging?.page ?? input.page ?? 1,
        pages: messages.paging?.pages ?? 1,
        matches: raws.map((raw) => {
          const channel = (raw.channel ?? {}) as { id?: string; name?: string };
          const user = typeof raw.user === "string" ? raw.user : null;
          const ts = typeof raw.ts === "string" ? raw.ts : "";
          return {
            channel_id: channel.id ?? null,
            channel_name: channel.name ?? null,
            user_id: user,
            user_name: user ? (names.get(user) ?? null) : typeof raw.username === "string" ? raw.username : null,
            ts,
            date: tsToIso(ts),
            text: truncate(renderSlackText(typeof raw.text === "string" ? raw.text : "", names), MAX_TEXT_CHARS),
            permalink: typeof raw.permalink === "string" ? raw.permalink : null,
          };
        }),
      };
    }),
});

export const slackListConversationsTool = createTool({
  id: SLACK_LIST_CONVERSATIONS_TOOL_ID,
  description:
    "List Slack conversations in the workspace connected to this agent: by default the channels and private channels the connected person is in; set `member_only: false` to browse every public channel, or include `im` / `mpim` in `types` for their DMs and group DMs. Filter by part of a name with `query`. Use it to turn a channel name into an id, or to see what is there before reading or posting. Needs the agent's Slack connection — if it is missing, call `request_connection` with lane 'slack'.",
  inputSchema: z.object({
    query: z.string().optional().describe("Only conversations whose name (or DM partner's name) contains this."),
    types: z
      .array(z.enum(["public_channel", "private_channel", "mpim", "im"]))
      .min(1)
      .optional()
      .describe("Conversation types (default: public_channel, private_channel)."),
    member_only: z
      .boolean()
      .optional()
      .describe("true (default): only conversations the person is in. false: every public channel they can see."),
    limit: z.number().int().min(1).max(500).optional().describe("Most conversations to return (default 100)."),
    cursor: z.string().optional().describe("next_cursor from a previous call."),
  }),
  outputSchema: z.object({
    connected_as: z.string(),
    conversations: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        type: z.string(),
        is_member: z.boolean(),
        topic: z.string().nullable(),
        purpose: z.string().nullable(),
        num_members: z.number().nullable(),
      }),
    ),
    next_cursor: z.string().nullable(),
  }),
  execute: async (input, context) =>
    run(async () => {
      const credential = await credentialFor(context);
      const types = input.types ?? ["public_channel", "private_channel"];
      const memberOnly = input.member_only ?? true;
      const limit = input.limit ?? 100;
      // The filter runs over what was fetched, so a query reads deeper before
      // trimming to `limit`.
      const { conversations, nextCursor } = await listConversations(credential, {
        types: memberOnly ? types : types.filter((t) => t === "public_channel" || t === "private_channel"),
        memberOnly,
        cursor: input.cursor,
        limit: input.query ? 2_000 : limit,
      });
      const dmIds = conversations.filter((c) => c.type === "im" && c.user_id).map((c) => c.user_id!);
      const names = await namesFor(credential, dmIds);
      const named = conversations.map((c) => ({
        ...c,
        name: c.type === "im" && c.user_id ? `@${names.get(c.user_id) ?? c.user_id}` : c.name,
      }));
      const q = input.query?.trim().toLowerCase().replace(/^[#@]/, "");
      const filtered = q ? named.filter((c) => c.name.toLowerCase().includes(q)) : named;
      return {
        connected_as: connectedAs(credential),
        conversations: filtered.slice(0, limit).map(({ user_id: _user, ...rest }) => rest),
        next_cursor: q ? null : nextCursor,
      };
    }),
});

export const slackReadMessagesTool = createTool({
  id: SLACK_READ_MESSAGES_TOOL_ID,
  description:
    "Read messages from a Slack conversation in the workspace connected to this agent, as the person who connected it: a channel's recent history, a time window of it, or one thread. `channel` takes a channel id, `#name`, a person (`@name`, user id or email — their DM with the connected person), or a Slack message link (which reads that message's thread). Messages come back oldest first, with author names and Slack markup turned into plain words. Needs the agent's Slack connection — if it is missing, call `request_connection` with lane 'slack'.",
  inputSchema: z.object({
    channel: z.string().min(1).describe("Channel id, #name, @person / user id / email (their DM), or a Slack message link."),
    thread_ts: z.string().optional().describe("Read this thread (the parent message's ts) instead of the channel history."),
    oldest: z.string().optional().describe("Only messages after this — a Slack ts or a date/time like 2026-10-01."),
    latest: z.string().optional().describe("Only messages before this — a Slack ts or a date/time."),
    limit: z.number().int().min(1).max(200).optional().describe("Most messages to return (default 30)."),
    cursor: z.string().optional().describe("next_cursor from a previous call, for older messages."),
  }),
  outputSchema: z.object({
    connected_as: z.string(),
    channel_id: z.string(),
    thread_ts: z.string().nullable(),
    messages: z.array(messageSchema),
    has_more: z.boolean(),
    next_cursor: z.string().nullable(),
  }),
  execute: async (input, context) =>
    run(async () => {
      const credential = await credentialFor(context);
      const target = parseSlackTarget(input.channel);
      if (!target) throw new SlackToolError("Tell me which conversation to read: a channel id, #name, a person, or a message link.");
      const channelId = await resolveConversationId(credential, target);
      const threadTs =
        input.thread_ts ??
        (target.kind === "permalink" ? (target.threadTs ?? target.ts) : null);
      const params = {
        channel: channelId,
        limit: input.limit ?? 30,
        oldest: toSlackTs(input.oldest) ?? undefined,
        latest: toSlackTs(input.latest) ?? undefined,
        cursor: input.cursor,
        inclusive: true,
      };
      const data = threadTs
        ? await slackCall(credential, "conversations.replies", { ...params, ts: threadTs })
        : await slackCall(credential, "conversations.history", params);
      const raws = (data.messages as Record<string, unknown>[] | undefined) ?? [];
      // History arrives newest first; replies oldest first. Read both in order.
      const ordered = threadTs ? raws : [...raws].reverse();
      return {
        connected_as: connectedAs(credential),
        channel_id: channelId,
        thread_ts: threadTs,
        messages: await shapeMessages(credential, ordered),
        has_more: data.has_more === true,
        next_cursor:
          (data.response_metadata as { next_cursor?: string } | undefined)?.next_cursor || null,
      };
    }),
});

export const slackFindUserTool = createTool({
  id: SLACK_FIND_USER_TOOL_ID,
  description:
    "Find people in the Slack workspace connected to this agent by part of their name, display name or email (an exact email is looked up directly). Returns ids, names, titles and time zones — use the id to read or send someone a DM, or as `<@USERID>` to mention them in a message. Needs the agent's Slack connection — if it is missing, call `request_connection` with lane 'slack'.",
  inputSchema: z.object({
    query: z.string().min(1).describe("Part of a name or display name, a @handle, a user id, or an email."),
  }),
  outputSchema: z.object({
    connected_as: z.string(),
    users: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        real_name: z.string().nullable(),
        display_name: z.string().nullable(),
        title: z.string().nullable(),
        email: z.string().nullable(),
        is_bot: z.boolean(),
        tz: z.string().nullable(),
      }),
    ),
  }),
  execute: async (input, context) =>
    run(async () => {
      const credential = await credentialFor(context);
      const query = input.query.trim();
      const exactRef = /^[UW][A-Z0-9]{6,}$/.test(query) || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(query);
      const members = exactRef
        ? [await findMember(credential, query)]
        : matchMembers(await listMembers(credential), query).slice(0, 20);
      return {
        connected_as: connectedAs(credential),
        users: members.map(({ deleted: _deleted, ...member }) => member),
      };
    }),
});

export const slackPostMessageTool = createTool({
  id: SLACK_POST_MESSAGE_TOOL_ID,
  description:
    "Post a message in the Slack workspace connected to this agent, AS the person who connected it — it appears under their name. `channel` takes a channel id, `#name`, or a person (`@name`, user id or email) for a DM; pass `thread_ts` to reply in a thread. Text uses Slack mrkdwn (`*bold*`, `_italic_`, `<https://url|label>`, `<@USERID>` to mention someone). Show the user the exact text and destination and get their yes first, unless they already told you exactly what to send where. Needs the agent's Slack connection — if it is missing, call `request_connection` with lane 'slack'.",
  inputSchema: z.object({
    channel: z.string().min(1).describe("Channel id, #name, or @person / user id / email for a DM."),
    text: z.string().min(1).max(12_000).describe("The message, in Slack mrkdwn."),
    thread_ts: z.string().optional().describe("Reply in this thread (the parent message's ts)."),
    reply_broadcast: z
      .boolean()
      .optional()
      .describe("With thread_ts: also show the reply in the channel. Default false."),
  }),
  outputSchema: z.object({
    posted_as: z.string(),
    channel_id: z.string(),
    ts: z.string(),
    permalink: z.string().nullable(),
  }),
  execute: async (input, context) =>
    run(async () => {
      const credential = await credentialFor(context);
      const target = parseSlackTarget(input.channel);
      if (!target) throw new SlackToolError("Tell me where to post: a channel id, #name, or a person.");
      const channelId = await resolveConversationId(credential, target);
      const threadTs =
        input.thread_ts ?? (target.kind === "permalink" ? (target.threadTs ?? target.ts) : undefined);
      const posted = await slackCall(credential, "chat.postMessage", {
        channel: channelId,
        text: input.text,
        thread_ts: threadTs,
        reply_broadcast: threadTs && input.reply_broadcast ? true : undefined,
        // As written: links and mentions stay exactly what the user approved.
        unfurl_links: false,
      });
      const ts = typeof posted.ts === "string" ? posted.ts : "";
      let permalink: string | null = null;
      try {
        const link = await slackCall(credential, "chat.getPermalink", { channel: channelId, message_ts: ts });
        permalink = typeof link.permalink === "string" ? link.permalink : null;
      } catch {
        // The post landed; a missing link is cosmetic.
      }
      return {
        posted_as: connectedAs(credential),
        channel_id: typeof posted.channel === "string" ? posted.channel : channelId,
        ts,
        permalink,
      };
    }),
});
