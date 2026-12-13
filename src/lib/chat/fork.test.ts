import assert from "node:assert/strict";
import { test } from "node:test";

import {
  CHAT_FORK_MIN_RUNTIME_VERSION,
  CHAT_FORK_TITLE_MAX_LENGTH,
  forkAnchorMessageId,
  forkRefusalFromRuntime,
  forkSessionRow,
  forkTitle,
  forkTitleFor,
} from "@/lib/chat/fork";
import { chatCoveredByHistorySharing } from "@/lib/chat/history-sharing";
import { translate } from "@/lib/i18n/translate";

test("a reply loaded from the stored chat names its stored message", () => {
  // The transcript route splits one stored reply into `<id>:text:<n>` rows.
  assert.equal(
    forkAnchorMessageId("0b6f0a4e-1c1d-4b0e-9a55-0f0f0f0f0f0f:text:3"),
    "0b6f0a4e-1c1d-4b0e-9a55-0f0f0f0f0f0f",
  );
  // A stored reply with no parts keeps its own id as the row id.
  assert.equal(forkAnchorMessageId("msg_abc123"), "msg_abc123");
  assert.equal(forkAnchorMessageId("  msg_abc123:text:0 "), "msg_abc123");
});

test("a reply this browser is still showing its own copy of has none", () => {
  for (const local of [
    "m_1763500000000_a",
    "m_1763500000000_a_text_2",
    "m_1763500000000_u",
    "agent_reconnect_7b0f0a4e",
    "agent_reconnect_7b0f0a4e_text_1",
    "reconnect_pending_0b6f0a4e",
    "start_0b6f0a4e",
    "",
    null,
    undefined,
  ]) {
    assert.equal(forkAnchorMessageId(local), null, String(local));
  }
});

test("the saved title is the one asked for, else the source chat's", () => {
  assert.equal(forkTitle("  Fork: Menu  ", "Menu"), "Fork: Menu");
  assert.equal(forkTitle("", "Menu"), "Menu");
  assert.equal(forkTitle(42, " Menu "), "Menu");
  assert.equal(forkTitle(undefined, null), "New chat");
  assert.equal(forkTitle("x".repeat(500), null).length, CHAT_FORK_TITLE_MAX_LENGTH);
});

test("a fork is titled after its source in the person's language, marked once", () => {
  for (const [locale, expected] of [
    ["en", "Fork: Menu ideas"],
    ["ja", "分岐: Menu ideas"],
    ["zh-CN", "分支：Menu ideas"],
  ] as const) {
    const format = (title: string) => translate(locale, "Fork: {title}", { title });
    const once = forkTitleFor("Menu ideas", format);
    assert.equal(once, expected);
    // A fork of a fork keeps the one mark.
    assert.equal(forkTitleFor(once, format), expected);
  }
  const long = forkTitleFor("y".repeat(500), (title) => `Fork: ${title}`);
  assert.equal(long.length, CHAT_FORK_TITLE_MAX_LENGTH);
  assert.ok(long.startsWith("Fork: y"));
});

test("an agent computer from before forking is told apart from a refused fork", () => {
  // What an agent computer with no such route answers.
  assert.deepEqual(forkRefusalFromRuntime(404, "404 Not Found"), {
    status: 409,
    error: `forking a chat needs agent computer version ${CHAT_FORK_MIN_RUNTIME_VERSION} or later`,
    code: "unsupported",
  });
  // The copy route's own 404s are not that.
  assert.deepEqual(
    forkRefusalFromRuntime(404, JSON.stringify({ error: "message not found", code: "message_not_found" })),
    { status: 409, error: "this reply is still being saved", code: "reply_not_saved" },
  );
  assert.deepEqual(
    forkRefusalFromRuntime(404, JSON.stringify({ error: "conversation not found", code: "source_not_found" })),
    { status: 404, error: "this chat has no saved messages yet" },
  );
});

test("other refusals keep their meaning, and anything else is the computer's fault", () => {
  assert.equal(
    forkRefusalFromRuntime(409, JSON.stringify({ code: "thread_exists" })).status,
    409,
  );
  assert.equal(
    forkRefusalFromRuntime(403, JSON.stringify({ code: "wrong_resource" })).status,
    403,
  );
  const busy = forkRefusalFromRuntime(500, JSON.stringify({ error: "SQLITE_BUSY: database is locked" }));
  assert.equal(busy.status, 502);
  assert.equal(busy.code, undefined);
  assert.match(busy.error, /agent computer returned 500/);
  assert.equal(forkRefusalFromRuntime(503, "null").status, 502);
});

test("a fork starts when its source did, so history sharing covers it only if it covered the source", () => {
  const agent = { owner_user_id: "agent-owner", chat_history_shared_at: "2026-11-10T00:00:00.000Z" };
  const row = (sourceCreatedAt: string) =>
    forkSessionRow({
      id: "fork",
      tenantId: "tenant",
      agentId: "agent",
      userId: "member",
      title: "Fork: Menu",
      now: "2026-11-19T12:00:00.000Z",
      source: { created_at: sourceCreatedAt, attachment_ids: ["file-1"], delegation: null },
    });
  const covered = (created_at: string) =>
    chatCoveredByHistorySharing(agent, { user_id: "member", created_at });

  // A chat from before the switch went on stays the member's own, forked or not.
  const before = row("2026-11-01T00:00:00.000Z");
  assert.equal(before.created_at, "2026-11-01T00:00:00.000Z");
  assert.equal(covered(before.created_at), false);
  // Dated now, the same fork would have been opened to the agent's owner.
  assert.equal(covered("2026-11-19T12:00:00.000Z"), true);

  // A chat the owner could already read is still one after a fork.
  assert.equal(covered(row("2026-11-12T00:00:00.000Z").created_at), true);

  assert.equal(before.last_message_at, "2026-11-19T12:00:00.000Z");
  assert.deepEqual(before.attachment_ids, ["file-1"]);
  assert.equal(before.user_id, "member");
});
