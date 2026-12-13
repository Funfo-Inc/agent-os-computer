import assert from "node:assert/strict";
import test from "node:test";

import type { InboxNotification } from "@/components/shell/types";

import { macInboxReport } from "./mac-inbox-report";

/** English, with the values filled in: what `t` returns without a dictionary. */
const t = (key: string, values?: Record<string, string | number | null | undefined>) =>
  key.replace(/\{(\w+)\}/g, (match, token) =>
    values?.[token] === null || values?.[token] === undefined ? match : String(values[token]),
  );

function question(id: string, createdAt: string, partial: Record<string, unknown> = {}): InboxNotification {
  return {
    id,
    createdAt,
    readAt: null,
    href: "/acme/chat",
    kind: "agent_question",
    payload: {
      questionId: `q-${id}`,
      sessionId: "s1",
      agentSlug: "pm",
      agentName: "Project Manager",
      preview: "Shall I name it **To-do**?",
      status: "pending",
      answerSummary: null,
    },
    ...partial,
  } as unknown as InboxNotification;
}

const base = {
  scope: "acme",
  name: "Acme",
  inboxPath: "/acme/inbox/notifications",
  t,
  fallbackNow: 1,
};

test("each unread notification is worded as its Inbox row and opens that row", () => {
  const report = macInboxReport({
    ...base,
    response: {
      notifications: [question("n2", "2026-12-11T05:00:02.000Z"), question("n1", "2026-12-11T05:00:01.000Z")],
      unread_count: 7,
      server_time: "2026-12-11T05:00:30.000Z",
    },
  });
  assert.equal(report.scope, "acme");
  assert.equal(report.name, "Acme");
  assert.equal(report.unread, 7);
  assert.equal(report.now, Date.parse("2026-12-11T05:00:30.000Z"));
  assert.equal(report.inbox, "/acme/inbox/notifications");
  assert.equal(report.several, "{count} new notifications");
  assert.deepEqual(report.items.map((item) => item.id), ["n2", "n1"]);
  const [first] = report.items;
  assert.equal(first.at, Date.parse("2026-12-11T05:00:02.000Z"));
  assert.equal(first.title, "Project Manager asked you a question");
  assert.equal(first.body, "Shall I name it To-do?");
  assert.equal(first.path, "/acme/inbox/notifications?n=n2");
});

test("read ones, and ones with no time, are left out", () => {
  const report = macInboxReport({
    ...base,
    response: {
      notifications: [
        question("read", "2026-12-11T05:00:02.000Z", { readAt: "2026-12-11T05:01:00.000Z" }),
        question("no-time", "not a time"),
        question("kept", "2026-12-11T05:00:01.000Z"),
      ],
    },
  });
  assert.deepEqual(report.items.map((item) => item.id), ["kept"]);
  // No total from the server: what is reported.
  assert.equal(report.unread, 1);
});

test("without the server's clock the page's own is used", () => {
  const report = macInboxReport({ ...base, response: { notifications: [] } });
  assert.equal(report.now, 1);
  assert.deepEqual(report.items, []);
});

test("a long message is cut short on one line", () => {
  const long = `${"word ".repeat(100)}\n\nend`;
  const report = macInboxReport({
    ...base,
    response: {
      notifications: [question("n1", "2026-12-11T05:00:01.000Z", {
        payload: {
          questionId: "q1",
          sessionId: "s1",
          agentSlug: "pm",
          agentName: "Project Manager",
          preview: long,
          status: "pending",
          answerSummary: null,
        },
      })],
    },
  });
  const body = report.items[0].body;
  assert.ok(body.length <= 300, `body is ${body.length} long`);
  assert.ok(body.endsWith("…"));
  assert.doesNotMatch(body, /\n/);
});
