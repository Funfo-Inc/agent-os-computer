import type { RawAttachmentRecord } from "./attachment-staging.js";
import type { GroupContextStatus } from "./lark-group-thread.js";
import { WEB_CHAT_FIGURE_INSTRUCTIONS } from "./web-chat-figures.js";
import { CHAT_FILE_MAX_BYTES, chatFileAppName } from "./chat-files.js";

const ATTACHMENT_MANIFEST_MAX_ENTRIES = 10;

export type DelegationContext = {
  mode: "workflow_delegation";
  target_agent_slugs: string[];
};

export function readDelegationFromRequestContext(value: unknown): DelegationContext | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (record.mode !== "workflow_delegation") return null;
  const raw = record.target_agent_slugs;
  const target_agent_slugs = Array.isArray(raw)
    ? raw.filter((s): s is string => typeof s === "string")
    : [];
  return { mode: "workflow_delegation", target_agent_slugs };
}

// Tiny defensive reader for scalar requestContext values (session_id,
// tenant_id, …). Returns null when the value is missing, empty, or the
// wrong shape so callers don't have to repeat the typeof checks.
export function readStringFromRequestContext(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * The `channel` requestContext entry set by the channel pipeline for
 * channel-originated runs (Lark/LINE DMs and group threads). Web-app runs
 * never carry this key — they have `user_email`/`user_id`/`session_id`
 * instead — so its presence is the reliable "this turn came from a messaging
 * channel" signal. Shape mirrors core's `buildEventContext` channelContext.
 */
export type ChannelContext = {
  platform: string;
  isDM: boolean | null;
  channelId: string | null;
  /** Platform message id of the inbound message — the key to its noted arrival time (channel-arrivals.ts). */
  messageId: string | null;
  userId: string | null;
  userName: string | null;
};

// Platform open ids masquerading as display names (the adapter falls back to
// the raw id when it cannot resolve the sender — same check as the sidebar
// mirror's displayableAuthorName in channel-mirror.ts).
const OPAQUE_CHANNEL_ID_RE = /^(ou|on|od)_[a-z0-9]+$/i;

export function readChannelFromRequestContext(value: unknown): ChannelContext | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const platform = readStringFromRequestContext(record.platform);
  if (!platform) return null;
  const userName = readStringFromRequestContext(record.userName);
  return {
    platform,
    isDM: typeof record.isDM === "boolean" ? record.isDM : null,
    channelId: readStringFromRequestContext(record.channelId),
    messageId: readStringFromRequestContext(record.messageId),
    userId: readStringFromRequestContext(record.userId),
    userName: userName && !OPAQUE_CHANNEL_ID_RE.test(userName) ? userName : null,
  };
}

/**
 * Which lane the current turn arrived on. Nothing in `requestContext` states
 * this directly, so it is read off the markers each lane sets:
 *
 * - **channel** — the `channel` entry the channel pipeline stamps on
 *   Lark/LINE inbound turns (see `readChannelFromRequestContext`).
 * - **assessment** — the hidden `agent_assessment` test thread
 *   (`assessment_mode`, set in `tools.ts`). A run nobody can see or answer.
 * - **background** — every unattended lane: task tickets, scheduled runs,
 *   Project/topic/feed runs, and `agent_run` dispatch. All of them carry
 *   `background_run_id` and/or `trigger_kind`; the web chat route carries
 *   neither (`src/app/api/chat/route.ts`). A turn with no `session_id` /
 *   `user_id` at all (system + CLI lanes) lands here too — there is no human
 *   on the other end to address.
 * - **web** — what is left: a member typing in the workspace web app.
 *
 * Used to decide which capabilities exist this turn. Self-service
 * configuration (`tools/self-tools.ts`) is web-only: its whole premise is
 * that the agent's owner is right there to be asked and to see what changed.
 *
 * `assessment_mode` is spelled out rather than imported from `tools.ts` to
 * keep this module free of runtime imports (it is loaded by the channel
 * pipeline); `self-tools.test.ts` pins the two literals together.
 */
export type RunSurface = "web" | "channel" | "background" | "assessment";

/**
 * A run of a task: on its schedule, from Run now, or when a Drive watch fires.
 * The control plane stamps all three alike (`enqueueLockedTicket`), and a child
 * dispatched from one carries its own trigger kind, so it isn't one.
 */
export function isTaskRun(
  requestContext: { get?: (key: string) => unknown } | null | undefined,
): boolean {
  return requestContext?.get?.("trigger_kind") === "task_ticket";
}

export function readRunSurface(
  requestContext: { get?: (key: string) => unknown } | null | undefined,
): RunSurface {
  const read = (key: string): unknown => requestContext?.get?.(key);
  if (read("assessment_mode") === true) return "assessment";
  if (readChannelFromRequestContext(read("channel"))) return "channel";
  if (readStringFromRequestContext(read("background_run_id"))) return "background";
  if (readStringFromRequestContext(read("trigger_kind"))) return "background";
  if (!readStringFromRequestContext(read("session_id"))) return "background";
  if (!readStringFromRequestContext(read("user_id"))) return "background";
  return "web";
}

/**
 * Render the per-turn channel context block appended to the system prompt so
 * the model can tell channel-originated messages apart from web-app messages
 * (nothing else in the prompt says so explicitly) and address the sender.
 * `senderName`/`senderEmail` are directory-resolved enrichments (see
 * lark-user-profile.ts) and take precedence over the adapter-provided name.
 *
 * `receivedAt` (ms since epoch) is when the message reached this agent
 * computer (channel-arrivals.ts). Channel turns run through Mastra's channel
 * pipeline, not our run executor, so this line is the clock they get (the
 * other lanes carry `formatClockContextMessage` below instead) — an agent
 * that must record a submission time otherwise guesses from tool output.
 * Rendered in UTC — the runtime does not know the workspace's time zone — and
 * labelled so the agent converts before it writes the value anywhere a person
 * will read it.
 *
 * `groupHistory` (Lark groups only; lark-group-thread.ts) says whether the
 * group's earlier messages were prepended to this turn, and when they were
 * not because the channel app lacks the group-history scope, spells out what
 * an admin must grant — so "please let me read the group" gets a correct
 * answer instead of a guess.
 *
 * `larkCards` says Lark replies go out as live cards (live-card.ts,
 * `LARK_LIVE_CARD`), which changes the formatting advice; see
 * `formattingLineFor`.
 */
export function formatChannelContextBlock(input: {
  channel: ChannelContext;
  senderName?: string | null;
  senderEmail?: string | null;
  receivedAt?: number | null;
  groupHistory?: GroupContextStatus | null;
  /** This group message @-mentioned the agent (channel-arrivals.ts). */
  mentioned?: boolean;
  larkCards?: boolean;
  /**
   * Agent-root-relative folder (ending in `/`) where this sender's long-answer
   * pages go, e.g. `users/lark-ou_abc/workspace/pages/`. Absent = "your workspace".
   */
  pageFolder?: string | null;
  /** A visitor on a public address (visitor-turn.ts), whose turn has no link tools. */
  visitor?: boolean;
  /**
   * Nobody signed in to Agent OS is behind this turn, so the member-only tools
   * are withheld (member-only-tools.ts). Ignored for a visitor, who can't sign in.
   */
  webAppOnly?: boolean;
  /**
   * This chat app takes a file the agent sends (chat-files.ts: WeChat), with
   * `chat_send_file`. Ignored for a visitor, whose turn has no file tools.
   */
  sendsFiles?: boolean;
  /**
   * The agent holds `ask_user`, which in Slack posts its options as buttons
   * (slack-questions.ts). Only read on a Slack turn.
   */
  asksWithButtons?: boolean;
  /**
   * The Slack conversation's own id, which `slack_bot_post` takes to write
   * there later as the agent's bot (tools/slack-bot-post.ts). Only read on a
   * Slack turn.
   */
  threadRef?: string | null;
  /**
   * The agent holds `channel_history` on this turn (a Slack channel whose
   * owner lets it read the channel): the `group_history` line names it.
   */
  readsHistory?: boolean;
}): string {
  const { channel } = input;
  const conversation =
    channel.isDM === true
      ? "direct message"
      : channel.isDM === false
        ? `group thread${channel.channelId ? ` (channel id: ${channel.channelId})` : ""}`
        : "unknown";
  const lines = [
    `Channel context (this message arrived through the ${channel.platform} messaging channel, not the web app):`,
    `- platform: ${channel.platform}`,
    `- conversation: ${conversation}`,
  ];
  if (channel.userId) lines.push(`- sender_user_id: ${channel.userId}`);
  const senderName = input.senderName ?? channel.userName;
  if (senderName) lines.push(`- sender_name: ${senderName}`);
  if (input.senderEmail) lines.push(`- sender_email: ${input.senderEmail}`);
  if (typeof input.receivedAt === "number" && Number.isFinite(input.receivedAt)) {
    lines.push(
      `- received_at: ${formatReceivedAt(input.receivedAt)} (UTC — when this message reached the agent computer; convert to the sender's local time zone before you record or repeat it)`,
    );
  }
  if (channel.platform === "slack" && input.threadRef && !input.visitor) {
    lines.push(
      `- thread_ref: ${input.threadRef} (this Slack conversation; keep it if you may need to write here later without being asked, for example a reminder from a task: \`slack_bot_post\` takes it)`,
    );
  }
  if (input.groupHistory && channel.isDM === false) {
    const slack = channel.platform === "slack";
    const more = slack && input.readsHistory ? SLACK_MORE_HISTORY : "";
    lines.push(`- group_history: ${describeGroupHistory(input.groupHistory, slack ? "channel" : "group")}${more}`);
  }
  if (input.mentioned && channel.isDM === false) lines.push(mentionedLine(channel.platform));
  lines.push(
    "Your reply is delivered into that conversation as chat messages — write for the person named above. Work through your tools silently and reply as ONE concise message per turn (every separate text segment you emit becomes its own chat message and notification); lead with the outcome and keep it to a few short sentences.",
  );
  lines.push(formattingLineFor(channel.platform, input.larkCards === true));
  lines.push(input.visitor ? VISITOR_LONG_ANSWER_LINE : longAnswerLine(input.pageFolder ?? null));
  if (channel.platform === "slack" && !input.visitor) lines.push(SLACK_CARD_LINE);
  if (channel.platform === "slack" && !input.visitor && input.asksWithButtons) lines.push(SLACK_QUESTION_LINE);
  if (input.webAppOnly && !input.visitor) lines.push(WEB_APP_ONLY_LINE);
  const fileApp = input.sendsFiles && !input.visitor ? chatFileAppName(channel.platform) : null;
  if (fileApp) lines.push(sendsFilesLine(fileApp));
  return lines.join("\n");
}

/**
 * Where the member-only tools went (member-only-tools.ts): the agent says so
 * instead of guessing, or telling the person it simply can't.
 */
export const WEB_APP_ONLY_LINE =
  "- Web app only: nobody in this chat is signed in to Agent OS, so from here you can't hand work to other agents, look up or change agents, manage tasks or Projects, or read other chats. When the person asks for one of those, say it isn't available in this chat and that they can do it in the Agent OS web app, where they are signed in. Do everything else as usual.";

/**
 * WeChat takes files (chat-files.ts): a file someone asks for goes to them as a
 * real file in the chat, not as a members-only link.
 */
export function sendsFilesLine(app: string): string {
  return `- Files: ${app} takes files from you. When the person asks for a file (an Excel workbook, a PDF, a document, a picture), write it in your workspace, then call \`chat_send_file\` with its path: they get it in ${app} as a file (a picture as a photo, an MP4 as a video), ${CHAT_FILE_MAX_BYTES / 1024 / 1024} MB at most. Do this instead of \`file_link\`; use \`file_link\` only when sending fails or the file is larger. To show them what your browser sees, take \`browser_screenshot\`, then call \`chat_send_file\` with \`screenshot: true\`. Never tell them you can't send files here.`;
}

/**
 * Slack turns carry core's `render_card` (channels.ts sets `generativeUI` on
 * the Slack adapter). Without this line the long-answer advice above, which
 * names "a comparison, a table", sends every structured answer to a page and
 * the card is never used.
 */
const SLACK_CARD_LINE =
  "Cards: in Slack you can also answer with ONE native card through `render_card`. Use it when the answer is short and structured: a few key facts, one table (up to 100 rows), one or two charts, link buttons. Then add one short sentence of text. A card is not a page: a report, a plan, or anything the person will read at length still goes on a page.";

/**
 * `ask_user` refuses on every other channel, and an agent that learned that
 * asks for a typed reply ("reply with …") in Slack too, where the same tool
 * posts buttons.
 */
const SLACK_QUESTION_LINE =
  "Questions: in Slack `ask_user` posts ONE message with buttons, and the answer comes back as the person's next message. Use it to confirm before you save, send or change something, instead of asking the person to type a set phrase. Settle a whole draft in that one message, not a question per turn: put what you are sure of in `fields`, and everything still undecided in `choices` (a picker each, pre-set to your best guess, `multiple: true` when several can apply). Only the person you are answering can press.";

/** The page advice would send the agent after tools this turn doesn't have. */
const VISITOR_LONG_ANSWER_LINE =
  "Long answers: this address is open to anyone, so pages and file links aren't available on this turn. Answer in the chat, keeping to what fits in those few sentences.";

/**
 * A mention always gets an answer, even one that also @-mentions other people.
 * Core's channel prompt prefers silence when people seem to be talking to each
 * other, and on Lark the model can't see its own name in a plain-text message.
 */
function mentionedLine(platform: string): string {
  const stripped =
    platform === "lark"
      ? " Lark removes your own name from the text, so you will not see it there."
      : platform === "line"
        ? " Your own @-mention is taken out of the text, so you will not see it there."
        : "";
  return `- mentioned_you: yes. This message @-mentioned you, so it is addressed to you even when it also @-mentions other people.${stripped} Answer it in text on this turn: do not stay silent or send an empty reply, and do not answer with only a reaction.`;
}

/**
 * Long answers go out as a page, not a wall of chat text
 * (docs/channels/file-links.md). The default on every chat channel: the
 * agent decides by length, and no one approves the link.
 */
export function longAnswerLine(pageFolder: string | null): string {
  const where = pageFolder ? ` under \`${pageFolder}\`` : " in your workspace";
  return `Long answers: when the full answer won't fit in those few sentences (a report, a comparison, a table, a plan, step-by-step instructions), don't send it as a long chat message. Write it as ONE self-contained HTML page${where} with the \`html-design\` skill, in the sender's language. Read its \`references/channel-pages.md\` for the editorial reading layout: a strong headline, a short lead, readable type and spacious sections; adapt \`assets/editorial-page.html\` when useful. Then call \`html_link\` with its path; it shows a button under your reply. Your reply is the outcome in a few sentences plus a pointer to the button. Every member of this agent computer can open the link after signing in, and nobody else: if the sender is not one of your team (a customer, say), answer in the chat instead. Keep links members-only; make one public (anyone with the link) only when the sender asks for that in their own words, by passing their words to \`html_link_visibility\` (or to \`html_link\` with \`visibility: "public"\`).`;
}

/**
 * The per-turn context block for an Agent OS conversation (agentos-adapter.ts):
 * the counterpart of the channel block above, in product terms (never the
 * adapter's id). The control plane renders `instructions` for the turn —
 * which group or discussion, who reads the reply, how to attach a file — in
 * the asker's language; this block adds who sent the message and when, and
 * how the reply is shown.
 */
export function formatAgentOsContextBlock(input: {
  channel: ChannelContext;
  instructions: string | null;
  receivedAt?: number | null;
}): string {
  const { channel } = input;
  const lines = [
    "Agent OS conversation context (this message arrived in a conversation inside Agent OS — a group or a discussion — not in a direct chat with you):",
  ];
  if (channel.userId) lines.push(`- sender_user_id: ${channel.userId}`);
  if (channel.userName) lines.push(`- sender_name: ${channel.userName}`);
  if (typeof input.receivedAt === "number" && Number.isFinite(input.receivedAt)) {
    lines.push(
      `- received_at: ${formatReceivedAt(input.receivedAt)} (UTC — when this message reached the agent computer; convert to the sender's local time zone before you record or repeat it)`,
    );
  }
  lines.push(
    "Your reply is posted into that conversation for you, as one live message that shows your steps while you work and your answer when you are done — do not post it yourself with `group_post`. Every message delivered to you here mentions you and expects an answer: always reply with a message (never an empty one, and not with a reaction). Work through your tools silently and answer in ONE message; lead with the outcome. A follow-up sent while you work arrives in this same turn, possibly from someone else: answer everything still open — the original request as the follow-up changed it, plus anything new it asks — and name who asked what when it was more than one person.",
    "This conversation renders Markdown: `**bold**`, `-` bullets, links and small tables display properly. Put a BLANK line between paragraphs and keep each to a couple of sentences.",
  );
  const instructions = input.instructions?.trim();
  if (instructions) lines.push("", instructions);
  return lines.join("\n");
}

/** After a Slack channel's `group_history` value, when the agent can read further back (tools/channel-history.ts). */
const SLACK_MORE_HISTORY =
  " When the request points at something that is not in front of you (an older message, a thread's replies, a file someone posted), read it with `channel_history` before you answer.";

/**
 * The `group_history` value. The missing-scope wording is written for the
 * agent to relay: which permission, where, and that nothing on the Agent OS side
 * needs changing. The first time in a group it relays it unprompted; after
 * that, whenever a message points at group messages it never received
 * (2026-10-11: 「以上の営業報告の確認お願いします」 after a report posted
 * without an @ got "no images arrived").
 */
export function describeGroupHistory(status: GroupContextStatus, place: "group" | "channel" = "group"): string {
  switch (status.kind) {
    case "included": {
      const noun = status.count === 1 ? "message" : "messages";
      const span = status.firstWindow
        ? `the ${place}'s recent history`
        : `the ${place} since your previous turn`;
      return `${status.count} earlier ${noun} from ${span} are included above this message${status.truncated ? " (older ones were cut)" : ""}.`;
    }
    case "empty":
      return status.firstWindow
        ? `no earlier ${place} messages in the starting window.`
        : `nothing was posted in the ${place} since your previous turn.`;
    case "missing_scope": {
      const where = status.grantUrl
        ? `open ${status.grantUrl} (it pre-selects the permission; the app page is ${status.consoleUrl})`
        : "open this agent's app in the Lark developer console";
      const fix = `a Lark admin does it in the developer console: ${where}, confirm it under Permissions & Scopes, create a version, publish it, and approve it. Nothing changes on the Agent OS side; it takes effect from your next mention`;
      const notice = status.firstNotice
        ? ` This group has not been told yet: start your reply with one or two short sentences, in the group's language, saying you only see messages that @-mention you — anything posted without an @-mention (reports, photos, files) never reaches you — and that to let you read the whole group, ${fix}. Then answer the message.`
        : "";
      return `unavailable — this agent's Lark app lacks the "Read all messages in group chats" permission (im:message.group_msg), so you only see messages that @-mention you.${notice} If the message refers to earlier group messages you did not receive ("above", "以上", "the report I sent"), say plainly that you only see messages that @-mention you and ask them to resend it with an @-mention — never say nothing was sent. If the user asks to enable it, tell them ${fix}.`;
    }
    case "error":
      return `unavailable this turn (reading the ${place}'s history failed); do not assume you saw earlier messages.`;
  }
}

/** `2026-09-07T10:39:41Z` — ISO-8601 UTC at second precision, no milliseconds to misread. */
export function formatUtcTimestamp(at: number): string {
  return new Date(at).toISOString().replace(/\.\d{3}Z$/, "Z");
}

const formatReceivedAt = formatUtcTimestamp;

/** First words of the clock message — what a transcript or test greps for. */
export const CLOCK_CONTEXT_LABEL = "Agent computer clock";

/**
 * The per-turn clock for every lane our run executor drives — web chat,
 * task tickets, schedules, Project/feed runs, and `agent_run` dispatch
 * (channel turns get `received_at` in the channel block instead; see
 * `formatChannelContextBlock`). Without it the model has no idea what day it
 * is: it answers "today" from its training data or from an `ls -l` mtime,
 * and a web-chat agent asked for the date confidently gave a stale one.
 *
 * Shape and placement are deliberate. This is NOT a line in the system
 * prompt: the system prompt is the prefix of every provider request, and a
 * value that changes every turn there would invalidate provider-side prefix
 * caching for the whole recalled history on every send (the web-context
 * block above is kept turn-stable for exactly that reason). It is passed as
 * a `context` message on `agent.stream(...)` — Mastra sorts context messages
 * by creation time, so it lands after the recalled history and immediately
 * before the new user turn, where a change costs nothing the new turn was not
 * already costing — and Mastra never persists context messages, so it is
 * never written to memory, never replayed as history, and never shown in a
 * transcript. The `user` role is what keeps it out of the system prefix
 * (`system`-role context messages are hoisted into the system block); the
 * label makes clear that no person typed it.
 *
 * UTC at second precision, same shape as `received_at`; the runtime has no
 * per-user time zone to render local time with.
 */
export function formatClockContextMessage(at: number): { role: "user"; content: string } {
  return {
    role: "user",
    content: `${CLOCK_CONTEXT_LABEL}: ${formatUtcTimestamp(at)} (UTC — the current date and time as this turn starts. Use it, not your own assumption, for anything that depends on "today" or "now", and convert to the sender's local time zone before you record or repeat it. This line comes from the agent computer, not from the sender.)`,
  };
}

/**
 * How the reply will actually look on this platform.
 *
 * Models write Markdown by default, and a chat app that does not render it
 * shows the syntax: a LINE reply came back reading `**"ITエンジニアのための…"**`
 * with the asterisks visible, in one dense block that fills a phone screen.
 * The platform is already known here, so say which of the two it is rather
 * than making every channel write like the worst one.
 *
 * `line` renders nothing — its bot messages are plain text. Slack has its
 * own mrkdwn (single `*bold*`), so CommonMark `**bold**` is literal there
 * too. Teams does render Markdown, and keeps it.
 *
 * Lark depends on `larkCards`. A live card's markdown renders Markdown and
 * can also color words (`<font color='red'>`), so the agent hears both. With
 * the card off,
 * Lark gets the plain-text advice as before. A reply that still falls back to
 * a plain post has its color tags stripped (patchLarkPlainFontTags), so the
 * words arrive without the tag.
 */
function formattingLineFor(platform: string, larkCards: boolean): string {
  const spacing =
    "Put a BLANK line between paragraphs and keep each to a couple of sentences — on a phone, an unbroken block is unreadable.";
  const kind = platform.toLowerCase();
  if (kind === "teams" || kind === "discord") {
    return `This channel renders Markdown, so light formatting is fine. ${spacing}`;
  }
  if (kind === "lark" && larkCards) {
    return `This channel shows your reply as a Lark card, which renders Markdown: \`**bold**\`, \`-\` bullets, links and small tables display properly. To color a few words — a warning, a key figure — wrap them in \`<font color='red'>…</font>\` (red, green, orange, blue or grey). Use color sparingly, never for whole paragraphs. ${spacing}`;
  }
  return `This channel does NOT render Markdown: \`**bold**\`, \`#\` headings, tables and \`-\` bullets all arrive as the literal characters. Write plain sentences with no Markdown syntax — for a list, use short lines, and for emphasis use the words themselves. ${spacing}`;
}

/**
 * Render the per-turn web context block for web-app-originated runs — the
 * counterpart of `formatChannelContextBlock` for turns that arrive through
 * the workspace web app. Identity comes from the `caller_*` requestContext
 * keys set by the control plane's chat route; `requestContext.user_email` is
 * deliberately NOT used here — on a shared thread it is rewritten to the
 * thread OWNER's email (the workspace-folder identity), so rendering it
 * would confidently mislabel a viewer's turn as the owner.
 *
 * Returns null when no identity resolves (ticket/scheduled runs and other
 * lanes that don't set the caller keys) so callers can skip the block
 * entirely. The role line only renders when both ids are known, and the
 * thread creator's identity only on another member's turn — on the
 * creator's own turns it would just duplicate the sender lines.
 * The block is stable across turns for the same sender, so within a
 * single-user thread it never perturbs provider-side prefix caching.
 *
 * Wording note: the sender's relationship to the THREAD is deliberately
 * phrased as "creator", never "owner". An early version said
 * "sender_role: thread owner" and, since it was the only "owner" in the
 * prompt, agents answered "who owns this agent?" with the sender. The
 * agent's actual owner is its own explicit line (`agent_owner`).
 */
export function formatWebContextBlock(input: {
  callerName: string | null;
  callerEmail: string | null;
  callerUserId: string | null;
  ownerUserId: string | null;
  ownerName: string | null;
  ownerEmail: string | null;
  agentOwnerKind: string | null;
  agentOwnerName: string | null;
  agentOwnerEmail: string | null;
}): string | null {
  if (!input.callerName && !input.callerEmail) return null;
  const lines = [
    "Web context (this message was sent from the Agent OS web app):",
  ];
  if (input.callerName) lines.push(`- sender_name: ${input.callerName}`);
  if (input.callerEmail) lines.push(`- sender_email: ${input.callerEmail}`);
  if (input.callerUserId && input.ownerUserId) {
    if (input.callerUserId === input.ownerUserId) {
      lines.push(
        "- sender_role: this thread's creator (the thread and its files live in their workspace folder)",
      );
    } else {
      lines.push(
        "- sender_role: agent computer member on a shared thread (not its creator — this thread's files and memory belong to the creator's workspace folder)",
      );
      if (input.ownerName) {
        lines.push(`- thread_created_by_name: ${input.ownerName}`);
      }
      if (input.ownerEmail) {
        lines.push(`- thread_created_by_email: ${input.ownerEmail}`);
      }
    }
  }
  if (input.agentOwnerKind === "workspace") {
    lines.push(
      "- agent_owner: no individual member — this is a workspace-managed agent",
    );
  } else if (input.agentOwnerName || input.agentOwnerEmail) {
    const identity = [
      input.agentOwnerName,
      input.agentOwnerEmail ? `(${input.agentOwnerEmail})` : null,
    ]
      .filter(Boolean)
      .join(" ");
    lines.push(
      `- agent_owner: ${identity} — the agent computer member who owns and administers this agent`,
    );
  }
  lines.push("Address the sender named above where it is natural to do so.");
  lines.push("", WEB_CHAT_FIGURE_INSTRUCTIONS);
  return lines.join("\n");
}

/**
 * Render the per-turn context block for a run dispatched by ANOTHER AGENT via
 * `agent_run` — the third sibling of the channel and web blocks above, for the
 * lane where no person typed the message at all.
 *
 * Without this block the dispatched turn used to fall through to
 * `formatWebContextBlock` (the caller identity keys are forwarded so tools
 * resolve the acting user), which told the agent a person "sent this from the
 * workspace web app" and to "address the sender" — so dispatched agents
 * addressed the human, or worse, stopped to ask the human a question nobody
 * would ever see. The human identity is still named here — it is the
 * authority the run acts under — but as `on_behalf_of`, not as a sender to
 * talk to.
 */
export function formatDispatchContextBlock(input: {
  parentName: string | null;
  parentSlug: string | null;
  callerName: string | null;
  callerEmail: string | null;
}): string {
  const parent = input.parentName
    ? `${input.parentName}${input.parentSlug ? ` (slug: ${input.parentSlug})` : ""}`
    : input.parentSlug;
  const lines = [
    "Dispatch context (this task was sent to you by another agent on this agent computer, not typed by a person):",
  ];
  if (parent) lines.push(`- dispatched_by_agent: ${parent}`);
  const human = [
    input.callerName,
    input.callerEmail ? `(${input.callerEmail})` : null,
  ]
    .filter(Boolean)
    .join(" ");
  if (human) {
    lines.push(
      `- on_behalf_of: ${human} — the agent computer member whose access and authority this run acts under`,
    );
  }
  lines.push(
    "Your final answer goes back to the dispatching agent. This is one exchange in a collaboration: follow the requested checkpoint, return your findings or draft with any remaining work clearly identified, and incorporate feedback from earlier exchanges in this conversation. The dispatching agent can send another message here with answers, corrections or the next step; you do not need to finish the entire project in one reply when asked for an intermediate result. If information, a decision or approval is needed, state the exact question in your final answer so the dispatching agent can answer or relay it. Do not address the member above or wait for anyone's reply here, and do not call the dispatching agent through agent_run just to ask a clarification question — return it in your reply.",
  );
  return lines.join("\n");
}

export type AttachmentManifestEntry = {
  index: number;
  drive_object_id: string;
  filename: string;
  mime_type: string;
  size_bytes: number | null;
  current_turn: boolean;
  /**
   * Workspace-relative path to the raw staged bytes, when staging succeeded.
   * Populated by `attachment-staging.stageThreadAttachments`. The agent's
   * filesystem/sandbox tools operate relative to the agent root, so this
   * path is directly usable from skills (e.g. `load_workbook(staged_path)`).
   */
  staged_path?: string;
  /**
   * Diagnostic when staging was skipped (e.g. file > 100 MB cap, fetch failure).
   * Useful when the agent asks the user to re-upload or to choose a smaller file.
   */
  staged_skipped_reason?: string;
};

/**
 * Parse the per-turn attachment list out of `requestContext.attachments`.
 * Mirrors the parsing inside the runtime tools (`parseChatAttachments`)
 * but kept local so we don't import cross-module just for prompt
 * composition. Returns `[]` when the field is absent or malformed.
 */
export function readAttachmentsFromRequestContext(
  value: unknown,
): AttachmentManifestEntry[] {
  if (!Array.isArray(value)) return [];
  const out: AttachmentManifestEntry[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const driveObjectId = record.drive_object_id;
    const filename = record.filename;
    const mimeType = record.mime_type;
    if (
      typeof driveObjectId !== "string" ||
      typeof filename !== "string" ||
      typeof mimeType !== "string"
    ) {
      continue;
    }
    const sizeBytes = record.size_bytes;
    const currentTurn = record.current_turn;
    const stagedPath = record.staged_path;
    const stagedSkippedReason = record.staged_skipped_reason;
    out.push({
      index: out.length,
      drive_object_id: driveObjectId,
      filename,
      mime_type: mimeType,
      size_bytes: typeof sizeBytes === "number" ? sizeBytes : null,
      current_turn: currentTurn === true,
      ...(typeof stagedPath === "string" && stagedPath.length > 0
        ? { staged_path: stagedPath }
        : {}),
      ...(typeof stagedSkippedReason === "string" && stagedSkippedReason.length > 0
        ? { staged_skipped_reason: stagedSkippedReason }
        : {}),
    });
  }
  return out;
}

/**
 * Read the full raw attachment objects from `requestContext.attachments`,
 * including the `download_url` and any already-augmented staging fields.
 * Use this when you need to forward the records to staging or to a tool;
 * for prompt composition prefer `readAttachmentsFromRequestContext` which
 * strips the download URL.
 */
export function readRawAttachmentRecords(
  value: unknown,
): RawAttachmentRecord[] {
  if (!Array.isArray(value)) return [];
  const out: RawAttachmentRecord[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const driveObjectId = record.drive_object_id;
    const filename = record.filename;
    const mimeType = record.mime_type;
    const downloadUrl = record.download_url;
    if (
      typeof driveObjectId !== "string" ||
      typeof filename !== "string" ||
      typeof mimeType !== "string" ||
      typeof downloadUrl !== "string"
    ) {
      continue;
    }
    const sizeBytes = record.size_bytes;
    const currentTurn = record.current_turn;
    const modelUrl = record.model_url;
    const stagedPath = record.staged_path;
    const stagedSkippedReason = record.staged_skipped_reason;
    out.push({
      drive_object_id: driveObjectId,
      filename,
      mime_type: mimeType,
      size_bytes: typeof sizeBytes === "number" ? sizeBytes : null,
      download_url: downloadUrl,
      // Staged records replace the request context's attachments, so what
      // isn't carried here is lost to every later reader (the assessment
      // tool reads `model_url`).
      ...(typeof modelUrl === "string" && modelUrl.length > 0 ? { model_url: modelUrl } : {}),
      current_turn: currentTurn === true,
      ...(typeof stagedPath === "string" && stagedPath.length > 0
        ? { staged_path: stagedPath }
        : {}),
      ...(typeof stagedSkippedReason === "string" && stagedSkippedReason.length > 0
        ? { staged_skipped_reason: stagedSkippedReason as RawAttachmentRecord["staged_skipped_reason"] }
        : {}),
    });
  }
  return out;
}

/**
 * The OCR/file-reading hint at the foot of the manifest, tailored to the OCR
 * tool the agent actually has. `gpt_ocr` reads attachments by
 * `driveObjectId`; `zengin_ocr` reads page-image *paths* (split a PDF first),
 * so the same hint would misdirect it. Falls back to a generic file-tool hint.
 */
function attachmentOcrHint(ocrToolId: OcrToolId | null): string {
  if (ocrToolId === "gpt_ocr") {
    return `Read PDF/image content directly when it is supplied on the current turn. Otherwise call \`${ocrToolId}\` with \`driveObjectId\` (preferred) or exact \`filename\` from this manifest. Use \`attachmentIndex\` only when unambiguous. For a new upload, pick an entry with current_turn: true unless the user refers to an older thread file.`;
  }
  if (ocrToolId === "zengin_ocr") {
    return "Read supplied PDF/image content directly for general questions. For payment extraction or a file not supplied directly, the raw file is at the `raw:` path above. For a born-digital PDF use `pdftotext`; for a scanned PDF split it into page images with `pdftoppm` and read them with `zengin_ocr` (the `zengin` skill covers the full flow).";
  }
  return "Read PDF/image content directly when supplied on the current turn; otherwise read the raw file at the `raw:` path above with your file tools (e.g. `pdftotext` / `pdftoppm` for PDFs).";
}

/**
 * Recordings can't be read as files. Both transcription tools are named because
 * which one the agent holds varies (a bundle can bring either), and the
 * "neither" sentence keeps an agent with neither honest. A video handed over
 * to be posted (X, YouTube, TikTok, LinkedIn) is no recording to transcribe,
 * so the last sentence sends it straight to the posting tool.
 */
const RECORDING_HINT =
  "Recordings (audio or video above): to know what is said in one, pass the `raw:` path to `transcribe_meeting` for a meeting or any recording with several speakers (speaker labels and timestamps), or to `transcribe_audio` for a short voice note — whichever you have. If you have neither, say you can't listen to recordings rather than guessing what was said. To post, send or upload a video, give the same `raw:` path to that tool's `video` argument — no transcript needed.";

function isRecordingMime(mimeType: string): boolean {
  const base = mimeType.split(";")[0]!.trim().toLowerCase();
  return base.startsWith("audio/") || base.startsWith("video/");
}

export type OcrToolId = "gpt_ocr" | "zengin_ocr";

/** Pick the OCR tool to reference in the manifest hint from the agent's tools. */
export function pickOcrToolId(
  toolNames: readonly string[] | null | undefined,
): OcrToolId | null {
  if (toolNames?.includes("gpt_ocr")) return "gpt_ocr";
  if (toolNames?.includes("zengin_ocr")) return "zengin_ocr";
  return null;
}

export function formatAttachmentManifest(
  attachments: AttachmentManifestEntry[],
  ocrToolId: OcrToolId | null = "gpt_ocr",
): string | null {
  if (attachments.length === 0) return null;
  const shown = attachments.slice(0, ATTACHMENT_MANIFEST_MAX_ENTRIES);
  const hiddenCount = attachments.length - shown.length;
  const lines: string[] = [];
  for (const entry of shown) {
    const sizePart =
      entry.size_bytes != null ? `, ${entry.size_bytes} bytes` : "";
    lines.push(
      `  [${entry.index}] ${entry.filename} (${entry.mime_type}${sizePart}) — drive_object_id: ${entry.drive_object_id}; current_turn: ${entry.current_turn ? "true" : "false"}`,
    );
    if (entry.staged_path) {
      lines.push(`      raw:      ${entry.staged_path}`);
    } else if (entry.staged_skipped_reason) {
      lines.push(
        `      raw:      (not staged — ${entry.staged_skipped_reason}; ask the user to re-upload or use the download URL via a network-enabled tool)`,
      );
    }
  }
  if (hiddenCount > 0) {
    lines.push(
      `  … ${hiddenCount} older attachment${hiddenCount === 1 ? "" : "s"} omitted from this prompt to keep context compact. They remain available in structured requestContext.attachments if the user refers to a specific drive_object_id or filename.`,
    );
  }
  return [
    "Attachments available to tools (structured requestContext.attachments; current-turn files are listed first, older thread files may follow):",
    ...lines,
    "Workspace paths shown above (`raw:`) are reachable from your filesystem and sandbox tools — read them directly with relative paths (e.g. openpyxl/pandas for spreadsheets, or the xlsx/docx skills). Never curl the drive_object_id download URL from the sandbox; the staged workspace path is the supported way to read attachment bytes.",
    attachmentOcrHint(ocrToolId),
    ...(shown.some((entry) => isRecordingMime(entry.mime_type)) ? [RECORDING_HINT] : []),
  ].join("\n");
}
