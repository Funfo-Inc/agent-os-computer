import assert from "node:assert/strict";
import test from "node:test";

import type { InboxNotification, PendingWorkspaceInvitation } from "@/components/shell/types";

import {
  INBOX_LANES,
  LOCAL_HIDDEN_LANES,
  filterInboxItems,
  inboxDetailTarget,
  inboxItemDigest,
  inboxItemKey,
  inboxItemLane,
  isInboxItemUnread,
  mergeInboxItems,
  notificationIdOfKey,
  type InboxItem,
} from "./inbox-items";

/** English, with the values filled in: what `t` returns without a dictionary. */
const t = (key: string, values?: Record<string, string | number | null | undefined>) =>
  key.replace(/\{(\w+)\}/g, (match, token) =>
    values?.[token] === null || values?.[token] === undefined ? match : String(values[token]),
  );

const TOPIC = "11111111-2222-3333-4444-555555555555";

function notification(partial: Record<string, unknown>): InboxNotification {
  return {
    id: "n1",
    createdAt: "2026-11-16T01:00:00.000Z",
    readAt: null,
    href: "/w/somewhere",
    ...partial,
  } as unknown as InboxNotification;
}

function question(partial: Record<string, unknown> = {}, payload: Record<string, unknown> = {}) {
  return notification({
    kind: "agent_question",
    payload: {
      questionId: "q1",
      sessionId: "s1",
      agentSlug: "pm",
      agentName: "Project Manager",
      preview: "Shall I name it **To-do**?",
      status: "pending",
      answerSummary: null,
      ...payload,
    },
    ...partial,
  });
}

function projectComment(payload: Record<string, unknown> = {}, partial: Record<string, unknown> = {}) {
  return notification({
    kind: "project_comment_created",
    subjectDeleted: false,
    payload: {
      projectId: "p1",
      projectName: "To-do",
      topicId: TOPIC,
      anchorKind: null,
      anchorRef: null,
      anchorName: null,
      commentId: "c1",
      parentId: null,
      preview: "Created the task.",
      authorUserId: null,
      agentId: "a1",
      agentName: "Project Manager",
      ...payload,
    },
    ...partial,
  });
}

function groupMessage(payload: Record<string, unknown> = {}, partial: Record<string, unknown> = {}) {
  return notification({
    kind: "feed_message_created",
    subjectDeleted: false,
    payload: {
      channelId: "g1",
      channelName: "public",
      messageId: "m1",
      parentId: null,
      preview: "Done.",
      authorUserId: null,
      agentId: "a1",
      agentName: "Browser Ben",
      ...payload,
    },
    ...partial,
  });
}

function invitation(partial: Partial<PendingWorkspaceInvitation> = {}): PendingWorkspaceInvitation {
  return {
    id: "i1",
    tenantId: "t1",
    email: "someone@example.com",
    role: "member",
    status: "pending",
    expiresAt: "2026-12-01T00:00:00.000Z",
    createdAt: "2026-11-16T03:00:00.000Z",
    href: "/invite/abc",
    tenant: { id: "t1", slug: "acme", name: "Acme" },
    ...partial,
  };
}

const asItem = (n: InboxNotification): InboxItem => ({
  kind: "notification",
  id: n.id,
  createdAt: n.createdAt,
  notification: n,
});

test("invitations and notifications make one list, newest first", () => {
  const items = mergeInboxItems(
    [invitation()],
    [
      question({ id: "old", createdAt: "2026-11-15T00:00:00.000Z" }),
      question({ id: "new", createdAt: "2026-11-16T05:00:00.000Z" }),
    ],
  );
  assert.deepEqual(items.map(inboxItemKey), ["new", "inv:i1", "old"]);
});

test("an invitation's key can never be read as a notification id", () => {
  assert.equal(notificationIdOfKey("inv:i1"), null);
  assert.equal(notificationIdOfKey("n1"), "n1");
});

test("unread: a notification nobody opened, and an invitation still waiting", () => {
  assert.equal(isInboxItemUnread(asItem(question())), true);
  assert.equal(isInboxItemUnread(asItem(question({ readAt: "2026-11-16T02:00:00.000Z" }))), false);
  const [pending] = mergeInboxItems([invitation()], []);
  const [accepted] = mergeInboxItems([invitation({ status: "accepted" })], []);
  assert.equal(isInboxItemUnread(pending!), true);
  assert.equal(isInboxItemUnread(accepted!), false);
});

test("a personal edition keeps the Threads lane: an agent's question lives there", () => {
  assert.equal(inboxItemLane(asItem(question())), "threads");
  assert.equal(LOCAL_HIDDEN_LANES.has("threads"), false);
  assert.deepEqual(
    INBOX_LANES.filter((lane) => !LOCAL_HIDDEN_LANES.has(lane.id)).map((lane) => lane.id),
    ["all", "threads", "tasks", "agents"],
  );
});

test("the list narrows by lane and by unread, and never drops the open row", () => {
  const read = "2026-11-16T02:00:00.000Z";
  const items = [
    asItem(question({ id: "q-unread" })),
    asItem(question({ id: "q-read", readAt: read })),
    asItem(notification({ id: "task", kind: "task_mentioned", payload: { ticketId: "k1", ticketTitle: "Ship", projectId: null } })),
  ];
  assert.deepEqual(
    filterInboxItems(items, { lane: "tasks", unreadOnly: false }).map(inboxItemKey),
    ["task"],
  );
  assert.deepEqual(
    filterInboxItems(items, { lane: "all", unreadOnly: true }).map(inboxItemKey),
    ["q-unread", "task"],
  );
  // Opening a row marks it read. It stays listed while it is open.
  assert.deepEqual(
    filterInboxItems(items, { lane: "all", unreadOnly: true, keepKey: "q-read" }).map(inboxItemKey),
    ["q-unread", "q-read", "task"],
  );
  // The lane still applies to the open row.
  assert.deepEqual(
    filterInboxItems(items, { lane: "tasks", unreadOnly: true, keepKey: "q-read" }).map(inboxItemKey),
    ["task"],
  );
});

test("an agent's question, a shared thread and an interrupted run open the chat thread", () => {
  assert.deepEqual(inboxDetailTarget(question()), { view: "chat", agentSlug: "pm", sessionId: "s1" });
  assert.deepEqual(
    inboxDetailTarget(
      notification({ kind: "chat_session_shared", payload: { sessionId: "s2", agentSlug: "ben", title: null } }),
    ),
    { view: "chat", agentSlug: "ben", sessionId: "s2" },
  );
  assert.deepEqual(
    inboxDetailTarget(
      notification({ kind: "agent_run_interrupted", payload: { runId: "r1", sessionId: "s3", agentSlug: "ben" } }),
    ),
    { view: "chat", agentSlug: "ben", sessionId: "s3" },
  );
});

test("a run with no chat thread has nowhere to open, so it is a card", () => {
  assert.deepEqual(
    inboxDetailTarget(
      notification({ kind: "agent_run_interrupted", payload: { runId: "r1", sessionId: null, agentSlug: "ben" } }),
    ),
    { view: "card" },
  );
});

test("a project comment opens the project's own discussion, or the page's", () => {
  assert.deepEqual(inboxDetailTarget(projectComment()), {
    view: "discussion",
    projectId: "p1",
    anchorKind: "topic",
    anchorRef: TOPIC,
    title: null,
  });
  assert.deepEqual(
    inboxDetailTarget(
      projectComment({ anchorKind: "page", anchorRef: "pages/plan.md", anchorName: "Plan" }),
    ),
    { view: "discussion", projectId: "p1", anchorKind: "page", anchorRef: "pages/plan.md", title: "Plan" },
  );
});

test("a project comment that does not say which discussion stays a card", () => {
  // An old row from before the page's reference was sent with the notification.
  assert.deepEqual(inboxDetailTarget(projectComment({ anchorKind: "page", anchorRef: null })), { view: "card" });
  // A row older than project channels.
  assert.deepEqual(inboxDetailTarget(projectComment({ topicId: null })), { view: "card" });
  // A kind with no discussion page of its own.
  assert.deepEqual(
    inboxDetailTarget(projectComment({ anchorKind: "table_row", anchorRef: "t1/r1" })),
    { view: "card" },
  );
});

test("a group message opens the group at the message, unless the message is gone", () => {
  assert.deepEqual(inboxDetailTarget(groupMessage()), { view: "group", channelId: "g1", messageId: "m1" });
  assert.deepEqual(inboxDetailTarget(groupMessage({}, { subjectDeleted: true })), {
    view: "group",
    channelId: "g1",
    messageId: null,
  });
});

test("a task update opens the task, and an agent notice is a card", () => {
  assert.deepEqual(
    inboxDetailTarget(
      notification({ kind: "task_comment_created", subjectDeleted: false, payload: { ticketId: "k1", ticketTitle: "Ship" } }),
    ),
    { view: "task", ticketId: "k1" },
  );
  assert.deepEqual(
    inboxDetailTarget(
      notification({ kind: "specialist_updated", payload: { agentSlug: "ben", agentName: "Ben", toVersion: "1.2.0" } }),
    ),
    { view: "card" },
  );
});

test("an invitation to clone opens the agent, and other agent notices stay cards", () => {
  const share = (kind: string, agentSlug: string) =>
    notification({
      kind,
      payload: { agentId: "a1", agentSlug, agentName: "Mio", actorUserId: "u2", actorEmail: null, actorName: "Li" },
    });
  assert.deepEqual(inboxDetailTarget(share("agent_introduced", "mio")), {
    view: "clone-invitation",
    agentSlug: "mio",
  });
  // An older row that never recorded which agent has only its card to show.
  assert.deepEqual(inboxDetailTarget(share("agent_introduced", "")), { view: "card" });
  assert.deepEqual(inboxDetailTarget(share("agent_shared_workspace", "mio")), { view: "card" });
  assert.deepEqual(inboxDetailTarget(share("agent_cloned", "mio")), { view: "card" });
});

const finishedRun = (payload: Record<string, unknown> = {}, overrides: Record<string, unknown> = {}) =>
  notification({
    kind: "task_comment_created",
    subjectDeleted: false,
    payload: {
      ticketId: "k1", ticketTitle: "Daily review", agentSlug: "max", agentName: "Max",
      runStatus: "succeeded", runSessionId: "s1", preview: "Spend is **12%** under plan.",
      ...payload,
    },
    ...overrides,
  });

test("a finished run opens its own chat, with the task one step away", () => {
  assert.deepEqual(inboxDetailTarget(finishedRun()), {
    view: "chat",
    agentSlug: "max",
    sessionId: "s1",
    task: { ticketId: "k1", title: "Daily review" },
  });
  // The API leaves the thread out for anyone it does not belong to (another
  // assignee), and a run from before threads were recorded has none: both
  // open the task, as every message a person wrote on it does.
  assert.deepEqual(inboxDetailTarget(finishedRun({ runSessionId: null })), { view: "task", ticketId: "k1" });
  assert.deepEqual(inboxDetailTarget(finishedRun({ agentSlug: null })), { view: "task", ticketId: "k1" });
  assert.deepEqual(
    inboxDetailTarget(finishedRun({ runStatus: null, runSessionId: null, mentioned: true })),
    { view: "task", ticketId: "k1" },
  );
});

test("a finished run's row says what happened to the task, and a failure asks for a look", () => {
  const done = inboxItemDigest(asItem(finishedRun()), t);
  assert.equal(done.title, "Max finished a task");
  assert.deepEqual(done.context, { event: "Task finished", sender: "Max", subject: "Daily review" });
  // The result itself, flattened: not the sentence that says a run finished.
  assert.equal(done.preview, "Spend is 12% under plan.");
  assert.equal(done.attention, false);

  const failed = inboxItemDigest(asItem(finishedRun({ runStatus: "failed", preview: "The model refused." })), t);
  assert.equal(failed.title, "Max could not finish a task");
  assert.deepEqual(failed.context, { event: "Task failed", sender: "Max", subject: "Daily review" });
  assert.equal(failed.attention, true);
  // Read once, it stops asking.
  assert.equal(
    inboxItemDigest(asItem(finishedRun({ runStatus: "failed" }, { readAt: "2026-12-10T02:00:00.000Z" })), t).attention,
    false,
  );

  const cancelled = inboxItemDigest(asItem(finishedRun({ runStatus: "cancelled", preview: null })), t);
  assert.equal(cancelled.title, "A task's run was cancelled");
  assert.equal(cancelled.context?.event, "Task cancelled");
  assert.equal(cancelled.attention, false);
});

test("a row says who did what, then the message as plain text", () => {
  const digest = inboxItemDigest(asItem(question()), t);
  assert.equal(digest.title, "Project Manager asked you a question");
  assert.deepEqual(digest.context, { event: "Needs your answer", sender: "Project Manager" });
  // Markdown is flattened: a row has no room for syntax.
  assert.equal(digest.preview, "Shall I name it To-do?");
  assert.equal(digest.unread, true);
  // Still waiting on the person.
  assert.equal(digest.attention, true);

  const answered = inboxItemDigest(
    asItem(question({ readAt: "2026-11-16T02:00:00.000Z" }, { status: "answered", answerSummary: "Yes" })),
    t,
  );
  assert.equal(answered.preview, "Yes");
  assert.equal(answered.attention, false);
  assert.equal(answered.unread, false);
});

test("a discussion row names the place: the project, the page or the #group", () => {
  assert.deepEqual(inboxItemDigest(asItem(projectComment({ answered: true })), t).context, {
    event: "Replied to you", sender: "Project Manager", subject: "To-do",
  });
  assert.deepEqual(inboxItemDigest(asItem(projectComment({ anchorName: "Plan", mentioned: true })), t).context, {
    event: "Mentioned you", sender: "Project Manager", subject: "Plan",
  });
  assert.deepEqual(inboxItemDigest(asItem(groupMessage({ parentId: "m0" })), t).context, {
    event: "Reply", sender: "Browser Ben", subject: "#public",
  });
  assert.equal(
    inboxItemDigest(asItem(projectComment({ answered: true })), t).title,
    "Project Manager replied to you in To-do",
  );
  assert.equal(
    inboxItemDigest(asItem(projectComment({ anchorName: "Plan", mentioned: true })), t).title,
    "Project Manager mentioned you in Plan",
  );
  assert.equal(
    inboxItemDigest(asItem(groupMessage({ parentId: "m0" })), t).title,
    "Browser Ben replied in #public",
  );
  assert.equal(inboxItemDigest(asItem(groupMessage()), t).title, "Browser Ben commented in #public");
});

test("task comments keep the task title separate from the sender and message", () => {
  const digest = inboxItemDigest(asItem(notification({
    kind: "task_comment_created", subjectDeleted: false,
    payload: { ticketId: "k1", ticketTitle: "Ship the Mac app", projectId: "p1", agentName: "Project Manager", mentioned: true, preview: "**Ready** for review." },
  })), t);
  assert.deepEqual(digest.context, { event: "Mentioned you", sender: "Project Manager", subject: "Ship the Mac app" });
  assert.equal(digest.preview, "Ready for review.");
});

test("a deleted message keeps its row and loses its text", () => {
  const digest = inboxItemDigest(asItem(groupMessage({}, { subjectDeleted: true })), t);
  assert.equal(digest.preview, "This message was deleted");
});

test("an invitation row", () => {
  const [pending] = mergeInboxItems([invitation()], []);
  assert.deepEqual(inboxItemDigest(pending!, t), {
    title: "You've been invited to join Acme",
    preview: null,
    unread: true,
    attention: true,
  });
});

test("a task given to you and a task you asked for that is done open the task, under Tasks", () => {
  const given = notification({
    id: "given",
    kind: "task_mentioned",
    payload: { ticketId: "k1", ticketTitle: "Check the invoice", projectId: null, mentionedBy: "u1", mentionedByName: "Aya" },
  });
  const done = notification({
    id: "done",
    kind: "task_completed",
    payload: { ticketId: "k2", ticketTitle: "Send the quote", projectId: null, completedBy: "u2", completedByName: "Ken" },
  });

  // Whoever put you on the task: by hand, or through their agent.
  const givenDigest = inboxItemDigest(asItem(given), t);
  assert.equal(givenDigest.title, "Aya gave you a task");
  assert.deepEqual(givenDigest.context, { event: "Gave you a task", sender: "Aya", subject: "Check the invoice" });

  const doneDigest = inboxItemDigest(asItem(done), t);
  assert.equal(doneDigest.title, "Ken finished a task you asked for");
  assert.deepEqual(doneDigest.context, { event: "Task finished", sender: "Ken", subject: "Send the quote" });

  // Without a name, the sentence still stands.
  const anonymous = notification({ kind: "task_completed", payload: { ticketId: "k2", ticketTitle: "", projectId: null, completedBy: null } });
  assert.equal(inboxItemDigest(asItem(anonymous), t).title, "A task you asked for is done");

  assert.deepEqual(inboxDetailTarget(done), { view: "task", ticketId: "k2" });
  assert.deepEqual(
    filterInboxItems([asItem(given), asItem(done)], { lane: "tasks", unreadOnly: false }).map(inboxItemKey),
    ["given", "done"],
  );
});
