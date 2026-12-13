import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { WEB_CHAT_FIGURE_INSTRUCTIONS } from "./web-chat-figures.js";

import {
  CLOCK_CONTEXT_LABEL,
  formatAttachmentManifest,
  formatChannelContextBlock,
  formatClockContextMessage,
  formatDispatchContextBlock,
  formatUtcTimestamp,
  formatWebContextBlock,
  readChannelFromRequestContext,
} from "./agent-request-context.js";

// Shape mirrors core's buildEventContext channelContext, as the channel
// pipeline sets it on requestContext under the "channel" key.
const larkDm = {
  platform: "lark",
  eventType: "message",
  isDM: true,
  threadId: "lark:oc_abc:om_root",
  channelId: "oc_abc",
  messageId: "om_msg",
  userId: "ou_9f2b3c",
  userName: "佐藤花",
  botUserId: "ou_bot",
  botUserName: "入金チェック担当",
};

describe("readChannelFromRequestContext", () => {
  it("parses a Lark DM context", () => {
    const channel = readChannelFromRequestContext(larkDm);
    assert.deepEqual(channel, {
      platform: "lark",
      isDM: true,
      channelId: "oc_abc",
      messageId: "om_msg",
      userId: "ou_9f2b3c",
      userName: "佐藤花",
    });
  });

  it("returns null for missing/invalid values and web-run contexts", () => {
    assert.equal(readChannelFromRequestContext(undefined), null);
    assert.equal(readChannelFromRequestContext("lark"), null);
    // Web runs never set the key; an object without a platform is not a channel.
    assert.equal(readChannelFromRequestContext({ isDM: true }), null);
  });

  it("suppresses opaque open ids the adapter passes off as user names", () => {
    const channel = readChannelFromRequestContext({
      ...larkDm,
      userName: "ou_9f2b3c",
    });
    assert.equal(channel?.userName, null);
    assert.equal(channel?.userId, "ou_9f2b3c");
  });

  it("tolerates absent optional fields", () => {
    const channel = readChannelFromRequestContext({ platform: "line" });
    assert.deepEqual(channel, {
      platform: "line",
      isDM: null,
      channelId: null,
      messageId: null,
      userId: null,
      userName: null,
    });
  });
});

describe("formatChannelContextBlock", () => {
  it("renders a DM with directory-resolved identity taking precedence", () => {
    const channel = readChannelFromRequestContext(larkDm)!;
    const block = formatChannelContextBlock({
      channel,
      senderName: "佐藤花（サトウ ハナ）",
      senderEmail: "hana.sato@example.com",
    });
    assert.match(block, /platform: lark/);
    assert.match(block, /conversation: direct message/);
    assert.match(block, /sender_user_id: ou_9f2b3c/);
    assert.match(block, /sender_name: 佐藤花（サトウ ハナ）/);
    assert.match(block, /sender_email: hana\.sato@example\.com/);
    assert.match(block, /ONE concise message per turn/);
  });

  it("tells the model a group message mentioned it, and to answer even with other people mentioned", () => {
    const group = { platform: "lark", isDM: false, channelId: "oc_1", messageId: "om_1", userId: "ou_1", userName: null };
    const block = formatChannelContextBlock({ channel: group, mentioned: true });
    assert.match(block, /mentioned_you: yes/);
    assert.match(block, /even when it also @-mentions other people/);
    assert.match(block, /Lark removes your own name/);
    assert.match(block, /do not stay silent/);

    assert.doesNotMatch(
      formatChannelContextBlock({ channel: { ...group, platform: "slack" }, mentioned: true }),
      /Lark removes/,
      "only Lark strips the name",
    );
    assert.doesNotMatch(formatChannelContextBlock({ channel: group }), /mentioned_you/, "no mention, no line");
    assert.doesNotMatch(
      formatChannelContextBlock({ channel: { ...group, isDM: true }, mentioned: true }),
      /mentioned_you/,
      "a DM always gets an answer already",
    );
  });

  it("sends long answers as a member page, pointing at the sender's page folder", () => {
    const channel = readChannelFromRequestContext(larkDm)!;
    const block = formatChannelContextBlock({ channel, pageFolder: "users/lark-ou_9f2b3c/workspace/pages/" });
    assert.match(block, /Long answers:/);
    assert.match(block, /`html_link`/);
    assert.match(block, /under `users\/lark-ou_9f2b3c\/workspace\/pages\/`/);
    assert.match(block, /Every member of this agent computer can open the link/);
    // Without a known folder it still applies, in general terms.
    assert.match(formatChannelContextBlock({ channel }), /HTML page in your workspace/);
  });

  it("doesn't point a visitor's turn at link tools it doesn't have", () => {
    const channel = readChannelFromRequestContext(larkDm)!;
    const block = formatChannelContextBlock({ channel, visitor: true, pageFolder: "users/x/workspace/pages/" });
    assert.match(block, /Long answers: this address is open to anyone/);
    assert.doesNotMatch(block, /html_link/);
    assert.doesNotMatch(block, /html-design/);
  });

  it("offers a Slack card for short structured answers, and only on Slack", () => {
    const slack = readChannelFromRequestContext({ platform: "slack", threadId: "slack:D1", isDM: true })!;
    assert.match(formatChannelContextBlock({ channel: slack }), /`render_card`/);
    assert.doesNotMatch(formatChannelContextBlock({ channel: slack, visitor: true }), /render_card/);
    const lark = readChannelFromRequestContext(larkDm)!;
    assert.doesNotMatch(formatChannelContextBlock({ channel: lark }), /render_card/);
  });

  it("says ask_user posts buttons on Slack, only to an agent that holds it", () => {
    const slack = readChannelFromRequestContext({ platform: "slack", threadId: "slack:D1", isDM: true })!;
    assert.match(formatChannelContextBlock({ channel: slack, asksWithButtons: true }), /`ask_user` posts ONE message with buttons[^]*`fields`[^]*`choices`/);
    assert.doesNotMatch(formatChannelContextBlock({ channel: slack }), /ask_user/);
    assert.doesNotMatch(formatChannelContextBlock({ channel: slack, asksWithButtons: true, visitor: true }), /ask_user/);
    const lark = readChannelFromRequestContext(larkDm)!;
    assert.doesNotMatch(formatChannelContextBlock({ channel: lark, asksWithButtons: true }), /ask_user/);
  });

  it("gives a Slack turn the reference slack_bot_post takes, and no other turn", () => {
    const slack = readChannelFromRequestContext({ platform: "slack", threadId: "slack:C1:1.0", isDM: false })!;
    const block = formatChannelContextBlock({ channel: slack, threadRef: "slack:C1:1.0" });
    assert.match(block, /- thread_ref: slack:C1:1\.0 \(/);
    assert.match(block, /`slack_bot_post`/);
    assert.doesNotMatch(formatChannelContextBlock({ channel: slack }), /thread_ref/);
    assert.doesNotMatch(formatChannelContextBlock({ channel: slack, threadRef: "slack:C1:1.0", visitor: true }), /thread_ref/);
    const lark = readChannelFromRequestContext(larkDm)!;
    assert.doesNotMatch(formatChannelContextBlock({ channel: lark, threadRef: "lark:oc_1" }), /thread_ref/);
  });

  it("tells a Slack channel turn what it was given of the channel, and how to read further", () => {
    const slack = readChannelFromRequestContext({ platform: "slack", threadId: "slack:C1:1.0", isDM: false })!;
    const included = formatChannelContextBlock({
      channel: slack,
      groupHistory: { kind: "included", count: 12, firstWindow: true, truncated: true },
      readsHistory: true,
    });
    assert.match(
      included,
      /- group_history: 12 earlier messages from the channel's recent history are included above this message \(older ones were cut\)\. When the request points at something that is not in front of you[^\n]*`channel_history`/,
    );
    const empty = formatChannelContextBlock({ channel: slack, groupHistory: { kind: "empty", firstWindow: true }, readsHistory: true });
    assert.match(empty, /- group_history: no earlier channel messages in the starting window\. When the request points/);
    const failed = formatChannelContextBlock({ channel: slack, groupHistory: { kind: "error" } });
    assert.match(failed, /- group_history: unavailable this turn \(reading the channel's history failed\); do not assume you saw earlier messages\.$/m);
    assert.doesNotMatch(failed, /channel_history/, "not named when the agent does not hold it");
    // A reply inside a thread: nothing was read, so nothing is said.
    assert.doesNotMatch(formatChannelContextBlock({ channel: slack, readsHistory: true }), /group_history|channel_history/);
    // A Lark group keeps its own wording.
    const lark = readChannelFromRequestContext({ platform: "lark", threadId: "lark:oc_1", isDM: false })!;
    const group = formatChannelContextBlock({ channel: lark, groupHistory: { kind: "empty", firstWindow: true }, readsHistory: true });
    assert.match(group, /- group_history: no earlier group messages in the starting window\.$/m);
  });

  it("falls back to the adapter name and omits unknown identity lines", () => {
    const channel = readChannelFromRequestContext({
      ...larkDm,
      isDM: false,
      userName: "佐藤花",
    })!;
    const block = formatChannelContextBlock({ channel });
    assert.match(block, /conversation: group thread \(channel id: oc_abc\)/);
    assert.match(block, /sender_name: 佐藤花/);
    assert.doesNotMatch(block, /sender_email/);
  });

  it("omits sender lines entirely when nothing is resolvable", () => {
    const channel = readChannelFromRequestContext({ platform: "lark" })!;
    const block = formatChannelContextBlock({ channel });
    assert.doesNotMatch(block, /sender_user_id/);
    assert.doesNotMatch(block, /sender_name/);
    assert.doesNotMatch(block, /sender_email/);
    assert.doesNotMatch(block, /received_at/, "no arrival known, no clock line");
    assert.match(block, /conversation: unknown/);
  });

  it("reports the group-history outcome for a Lark group, never for a DM", () => {
    const group = readChannelFromRequestContext({ ...larkDm, isDM: false })!;
    const included = formatChannelContextBlock({
      channel: group,
      groupHistory: { kind: "included", count: 7, firstWindow: false, truncated: true },
    });
    assert.match(
      included,
      /group_history: 7 earlier messages from the group since your previous turn are included above this message \(older ones were cut\)\./,
    );

    const empty = formatChannelContextBlock({
      channel: group,
      groupHistory: { kind: "empty", firstWindow: true },
    });
    assert.match(empty, /group_history: no earlier group messages in the starting window\./);

    const dm = formatChannelContextBlock({
      channel: readChannelFromRequestContext(larkDm)!,
      groupHistory: { kind: "included", count: 3, firstWindow: false, truncated: false },
    });
    assert.doesNotMatch(dm, /group_history/);
  });

  it("spells out the missing group scope and where an admin grants it", () => {
    const group = readChannelFromRequestContext({ ...larkDm, isDM: false })!;
    const block = formatChannelContextBlock({
      channel: group,
      groupHistory: {
        kind: "missing_scope",
        appId: "cli_aae0",
        consoleUrl: "https://open.larksuite.com/app/cli_aae0",
        grantUrl:
          "https://open.larksuite.com/app/cli_aae0/auth?q=im%3Amessage.group_msg&op_from=openapi&token_type=tenant",
      },
    });
    assert.match(block, /group_history: unavailable — this agent's Lark app lacks the "Read all messages in group chats" permission \(im:message\.group_msg\)/);
    assert.match(block, /open https:\/\/open\.larksuite\.com\/app\/cli_aae0\/auth\?q=im%3Amessage\.group_msg&op_from=openapi&token_type=tenant/);
    assert.match(block, /create a version, publish it, and approve it\. Nothing changes on the Agent OS side/);

    const noApp = formatChannelContextBlock({
      channel: group,
      groupHistory: { kind: "missing_scope", appId: null, consoleUrl: null, grantUrl: null },
    });
    assert.match(noApp, /open this agent's app in the Lark developer console, confirm it under Permissions & Scopes/);

    const failed = formatChannelContextBlock({ channel: group, groupHistory: { kind: "error" } });
    assert.match(failed, /group_history: unavailable this turn/);
  });

  it("asks the agent to tell the group once, and never to claim an un-@ post was not sent", () => {
    // 2026-10-11: a report posted without an @, then 「以上の営業報告の確認お願いします」
    // — the agent answered "no images arrived" instead of "I can't see that".
    const group = readChannelFromRequestContext({ ...larkDm, isDM: false })!;
    const missing = {
      kind: "missing_scope" as const,
      appId: "cli_aae0",
      consoleUrl: "https://open.larksuite.com/app/cli_aae0",
      grantUrl: "https://open.larksuite.com/app/cli_aae0/auth?q=im%3Amessage.group_msg&op_from=openapi&token_type=tenant",
    };

    const first = formatChannelContextBlock({ channel: group, groupHistory: { ...missing, firstNotice: true } });
    assert.match(first, /This group has not been told yet: start your reply with one or two short sentences, in the group's language/);
    assert.match(first, /anything posted without an @-mention \(reports, photos, files\) never reaches you/);
    assert.match(first, /to let you read the whole group, a Lark admin does it in the developer console: open https:\/\/open\.larksuite\.com\/app\/cli_aae0\/auth/);

    for (const later of [{ ...missing, firstNotice: false }, missing]) {
      const block = formatChannelContextBlock({ channel: group, groupHistory: later });
      assert.doesNotMatch(block, /has not been told yet/);
      assert.match(block, /refers to earlier group messages you did not receive \("above", "以上", "the report I sent"\)/);
      assert.match(block, /ask them to resend it with an @-mention — never say nothing was sent/);
    }
  });

  it("tells the agent when the message arrived, in UTC, and to convert it", () => {
    // The only clock the model gets. A collector that must record the
    // submission time used to guess it from tool output — or drop the field.
    const channel = readChannelFromRequestContext(larkDm)!;
    const block = formatChannelContextBlock({
      channel,
      receivedAt: Date.UTC(2026, 8, 7, 10, 39, 41, 512),
    });
    assert.match(block, /^- received_at: 2026-09-07T10:39:41Z \(UTC — /m, "second precision, no millis");
    assert.match(block, /convert to the sender's local time zone/);
    // Sits with the identity lines, above the reply guidance.
    assert.ok(block.indexOf("received_at") < block.indexOf("Your reply is delivered"));
  });

  it("skips the clock line for a non-finite arrival", () => {
    const channel = readChannelFromRequestContext(larkDm)!;
    assert.doesNotMatch(formatChannelContextBlock({ channel, receivedAt: Number.NaN }), /received_at/);
    assert.doesNotMatch(formatChannelContextBlock({ channel, receivedAt: null }), /received_at/);
  });
});

const NO_AGENT_OWNER = {
  agentOwnerKind: null,
  agentOwnerName: null,
  agentOwnerEmail: null,
};

describe("formatWebContextBlock", () => {
  it("renders the thread creator's own turn without duplicating creator lines", () => {
    const block = formatWebContextBlock({
      callerName: "佐藤花",
      callerEmail: "hana.sato@example.com",
      callerUserId: "u-owner",
      ownerUserId: "u-owner",
      ownerName: "佐藤花",
      ownerEmail: "hana.sato@example.com",
      ...NO_AGENT_OWNER,
    });
    assert.ok(block);
    assert.match(block, /Agent OS web app/);
    assert.ok(block.includes(WEB_CHAT_FIGURE_INSTRUCTIONS));
    assert.match(block, /sender_name: 佐藤花/);
    assert.match(block, /sender_email: hana\.sato@example\.com/);
    assert.match(block, /sender_role: this thread's creator/);
    // The creator IS the sender — repeating their identity as
    // thread_created_by_* would just be noise. And the sender's thread role
    // must never be phrased as "owner": a model once answered "who owns this
    // agent?" with the sender because the role line was the prompt's only
    // "owner".
    assert.doesNotMatch(block, /thread_created_by/);
    assert.doesNotMatch(block, /owner/i);
  });

  it("labels another member's turn and names the thread creator", () => {
    const block = formatWebContextBlock({
      callerName: "Viewer",
      callerEmail: "viewer@example.com",
      callerUserId: "u-viewer",
      ownerUserId: "u-owner",
      ownerName: "佐藤花",
      ownerEmail: "hana.sato@example.com",
      ...NO_AGENT_OWNER,
    });
    assert.ok(block);
    assert.match(block, /sender_role: agent computer member on a shared thread/);
    assert.doesNotMatch(block, /sender_role: this thread's creator/);
    assert.match(block, /thread_created_by_name: 佐藤花/);
    assert.match(block, /thread_created_by_email: hana\.sato@example\.com/);
  });

  it("keeps the shared-thread role line when creator identity did not resolve", () => {
    const block = formatWebContextBlock({
      callerName: "Viewer",
      callerEmail: "viewer@example.com",
      callerUserId: "u-viewer",
      ownerUserId: "u-owner",
      ownerName: null,
      ownerEmail: null,
      ...NO_AGENT_OWNER,
    });
    assert.ok(block);
    assert.match(block, /sender_role: agent computer member on a shared thread/);
    assert.doesNotMatch(block, /thread_created_by/);
  });

  it("names the agent's owner as its own line, distinct from the sender", () => {
    const block = formatWebContextBlock({
      callerName: "Weiii",
      callerEmail: "weiii@example.com",
      callerUserId: "u-weiii",
      ownerUserId: "u-weiii",
      ownerName: "Weiii",
      ownerEmail: "weiii@example.com",
      agentOwnerKind: "member",
      agentOwnerName: "Wei",
      agentOwnerEmail: "wei@example.com",
    });
    assert.ok(block);
    // The regression this exists for: the sender created the thread but does
    // NOT own the agent — the block must say who does.
    assert.match(block, /sender_role: this thread's creator/);
    assert.match(
      block,
      /agent_owner: Wei \(wei@example\.com\) — the agent computer member who owns and administers this agent/,
    );
  });

  it("marks ownerless agents as workspace-managed", () => {
    const block = formatWebContextBlock({
      callerName: "Weiii",
      callerEmail: "weiii@example.com",
      callerUserId: "u-weiii",
      ownerUserId: "u-weiii",
      ownerName: "Weiii",
      ownerEmail: "weiii@example.com",
      agentOwnerKind: "workspace",
      agentOwnerName: null,
      agentOwnerEmail: null,
    });
    assert.ok(block);
    assert.match(
      block,
      /agent_owner: no individual member — this is a workspace-managed agent/,
    );
  });

  it("omits the role line when either id is unknown", () => {
    const block = formatWebContextBlock({
      callerName: "佐藤花",
      callerEmail: null,
      callerUserId: "u-owner",
      ownerUserId: null,
      ownerName: null,
      ownerEmail: null,
      ...NO_AGENT_OWNER,
    });
    assert.ok(block);
    assert.match(block, /sender_name: 佐藤花/);
    assert.doesNotMatch(block, /sender_email/);
    assert.doesNotMatch(block, /sender_role/);
  });

  it("returns null when no caller identity resolves (ticket/scheduled lanes)", () => {
    const block = formatWebContextBlock({
      callerName: null,
      callerEmail: null,
      callerUserId: "u-1",
      ownerUserId: "u-1",
      ownerName: null,
      ownerEmail: null,
      ...NO_AGENT_OWNER,
    });
    assert.equal(block, null);
  });
});

describe("formatDispatchContextBlock", () => {
  it("names the dispatching agent as the sender and the human as the authority", () => {
    const block = formatDispatchContextBlock({
      parentName: "スクリーンショット司書",
      parentSlug: "screenshot-librarian-c639fcc9",
      callerName: "佐藤花",
      callerEmail: "hana.sato@example.com",
    });
    assert.match(block, /sent to you by another agent on this agent computer/);
    assert.match(
      block,
      /dispatched_by_agent: スクリーンショット司書 \(slug: screenshot-librarian-c639fcc9\)/,
    );
    assert.match(block, /on_behalf_of: 佐藤花 \(hana\.sato@example\.com\)/);
    // The human is authority, never sender: the web block's framing must not
    // leak in — it is exactly what made dispatched agents stop to ask a
    // person who would never see the question.
    assert.doesNotMatch(block, /web app/);
    assert.doesNotMatch(block, /sender_name/);
    assert.doesNotMatch(block, /Address the sender/);
    assert.match(block, /do not address the member above/i);
    assert.match(block, /state the exact question in your final answer/);
    assert.match(block, /earlier exchanges in this conversation/);
    assert.match(block, /incorporate feedback/);
  });

  it("falls back to the slug when no display name was published", () => {
    const block = formatDispatchContextBlock({
      parentName: null,
      parentSlug: "leader",
      callerName: null,
      callerEmail: null,
    });
    assert.match(block, /dispatched_by_agent: leader/);
    assert.doesNotMatch(block, /slug:/);
    assert.doesNotMatch(block, /on_behalf_of/);
  });

  it("still frames the turn as a dispatch when the caller is entirely unknown", () => {
    const block = formatDispatchContextBlock({
      parentName: null,
      parentSlug: null,
      callerName: null,
      callerEmail: null,
    });
    assert.match(block, /not typed by a person/);
    assert.doesNotMatch(block, /dispatched_by_agent/);
    assert.match(block, /goes back to the dispatching agent/);
  });

  /**
   * A LINE reply came back reading `**"ITエンジニアのための…"**` — the model wrote
   * Markdown, LINE rendered none of it, and the asterisks landed in the chat
   * inside one dense block. The platform is in this block already, so the
   * guidance is per-platform rather than lowest-common-denominator.
   */
  it("tells a plain-text channel not to write Markdown, and to break up the reply", () => {
    const channel = readChannelFromRequestContext({ ...larkDm, platform: "line" })!;
    const block = formatChannelContextBlock({ channel });
    assert.match(block, /does NOT render Markdown/);
    assert.match(block, /BLANK line between paragraphs/);
  });

  it("keeps Markdown for the one channel that renders it", () => {
    const channel = readChannelFromRequestContext({ ...larkDm, platform: "teams" })!;
    const block = formatChannelContextBlock({ channel });
    assert.match(block, /renders Markdown, so light formatting is fine/);
    assert.doesNotMatch(block, /does NOT render Markdown/);
    // The spacing advice is not Markdown-specific — every channel gets it.
    assert.match(block, /BLANK line between paragraphs/);
  });

  /**
   * A Lark reply is a live card, whose markdown renders Markdown and color
   * tags — telling the agent "no Markdown" there threw that away. With the
   * card off (`LARK_LIVE_CARD=off`) it is plain posts again, and the old
   * advice stands.
   */
  it("lets Lark use Markdown and color while replies are cards, and not when they aren't", () => {
    const channel = readChannelFromRequestContext(larkDm)!;
    const cards = formatChannelContextBlock({ channel, larkCards: true });
    assert.match(cards, /shows your reply as a Lark card, which renders Markdown/);
    assert.match(cards, /<font color='red'>…<\/font>/);
    assert.doesNotMatch(cards, /does NOT render Markdown/);
    assert.match(cards, /BLANK line between paragraphs/);

    const plain = formatChannelContextBlock({ channel, larkCards: false });
    assert.match(plain, /does NOT render Markdown/);
    assert.doesNotMatch(plain, /font color/);
    // Only Lark has cards: LINE stays plain whatever the flag says.
    const line = readChannelFromRequestContext({ ...larkDm, platform: "line" })!;
    assert.match(formatChannelContextBlock({ channel: line, larkCards: true }), /does NOT render Markdown/);
  });
});

describe("formatClockContextMessage", () => {
  it("renders the turn's clock as a labelled user-role message, UTC at second precision", () => {
    const message = formatClockContextMessage(Date.UTC(2026, 8, 10, 8, 23, 41, 512));
    // `user`, not `system`: a system-role context message is hoisted into the
    // system prefix, which is exactly where a per-turn value must not go.
    assert.equal(message.role, "user");
    assert.ok(message.content.startsWith(`${CLOCK_CONTEXT_LABEL}: `));
    assert.match(message.content, /^Agent computer clock: 2026-09-10T08:23:41Z \(UTC — /);
    assert.doesNotMatch(message.content, /512/, "no milliseconds to misread");
    assert.match(message.content, /convert to the sender's local time zone/);
    assert.match(message.content, /not from the sender/, "the label says no person typed it");
  });

  it("shares the received_at formatter, so both clocks read the same", () => {
    const at = Date.UTC(2026, 8, 7, 10, 39, 41, 512);
    assert.equal(formatUtcTimestamp(at), "2026-09-07T10:39:41Z");
    const channel = readChannelFromRequestContext(larkDm)!;
    assert.match(
      formatChannelContextBlock({ channel, receivedAt: at }),
      /received_at: 2026-09-07T10:39:41Z/,
    );
  });

  // Every lane the run executor drives gets the clock — web chat, tickets,
  // schedules, feed runs, and `agent_run` dispatch. Pin both `agent.stream`
  // call sites to the helper so a refactor of either cannot silently drop it.
  // (Channel turns run inside Mastra's channel pipeline and carry
  // `received_at` in the channel block instead.)
  it("is attached as a non-persisted `context` message by both agent.stream call sites", () => {
    for (const file of ["./background-runs.ts", "./tools/agent-run.ts"]) {
      const source = readFileSync(new URL(file, import.meta.url), "utf8");
      // The clock comes first; other per-turn notes may follow it (coding-cli-choice.ts,
      // voice-choice.ts), on the same line or the next.
      assert.match(source, /context: \[\s*formatClockContextMessage\(Date\.now\(\)\)[\],]/, file);
    }
  });
});

describe("formatAttachmentManifest recordings", () => {
  const entry = (filename: string, mime_type: string) => ({
    index: 1,
    drive_object_id: "d1",
    filename,
    mime_type,
    size_bytes: 1000,
    current_turn: true,
    staged_path: `users/u/workspace/t/attachments/d1/${filename}`,
  });

  it("points a recording at the transcription tools", () => {
    const manifest = formatAttachmentManifest([entry("weekly.m4a", "audio/x-m4a")]) ?? "";
    assert.match(manifest, /`transcribe_meeting`/);
    assert.match(manifest, /`transcribe_audio`/);
    assert.match(manifest, /raw: {6}users\/u\/workspace\/t\/attachments\/d1\/weekly\.m4a/);
  });

  it("sends a video to be posted straight to the posting tool", () => {
    const manifest = formatAttachmentManifest([entry("launch.mp4", "video/mp4")]) ?? "";
    assert.match(manifest, /To post, send or upload a video, give the same `raw:` path to that tool's `video` argument/);
  });

  it("says nothing about recordings when none is attached", () => {
    const manifest = formatAttachmentManifest([entry("sales.xlsx", "application/vnd.ms-excel")]) ?? "";
    assert.doesNotMatch(manifest, /transcribe_meeting/);
  });
});
