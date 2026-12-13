import assert from "node:assert/strict";
import { test } from "node:test";

import type { ChatConversation } from "@/components/shell/types";
import { mergeSharedAgentChats, type SharedAgentChat } from "./shared-agent-chats";

const agent = { slug: "deal-manager", name: "社内案件管理アシスタント", model: "openai/gpt-5.5" };
const copy = { someone: "A member", chatOf: (name: string) => `${name}'s chat` };

function chat(id: string, extra: Partial<SharedAgentChat> = {}): SharedAgentChat {
  return {
    id,
    title: "Last month's deals",
    userId: "user-hanako",
    userName: "Hanako",
    createdAt: "2026-11-12T01:00:00.000Z",
    lastMessageAt: "2026-11-12T02:00:00.000Z",
    ...extra,
  };
}

function thread(id: string, extra: Partial<ChatConversation> = {}): ChatConversation {
  return {
    id,
    kind: "dm",
    origin: "native",
    title: "My thread",
    preview: "",
    participants: [agent.name],
    agents: [agent.name],
    runtimeAgentSlug: agent.slug,
    threadAgentSlug: agent.slug,
    persisted: true,
    updatedAt: "1h",
    unread: false,
    mention: false,
    needsApproval: false,
    saved: false,
    priority: "normal",
    messages: [],
    isOwner: true,
    ...extra,
  };
}

test("another person's chat joins the list as a read-only row with their name", () => {
  const rows = mergeSharedAgentChats([thread("mine")], agent, [chat("theirs")], copy);
  assert.equal(rows.length, 2);
  const row = rows.find((r) => r.id === "theirs");
  assert.ok(row);
  assert.equal(row.historyReader, true);
  assert.equal(row.historyStartedByName, "Hanako");
  assert.equal(row.isOwner, false);
  assert.equal(row.persisted, true);
  assert.equal(row.saved, false);
  assert.equal(row.unread, false);
  assert.equal(row.threadAgentSlug, agent.slug);
  assert.equal(row.lastMessageAt, "2026-11-12T02:00:00.000Z");
  assert.equal(row.title, "Last month's deals");
});

test("a chat without a title or a name gets one from the copy", () => {
  const [row] = mergeSharedAgentChats([], agent, [chat("theirs", { title: "  ", userName: null })], copy);
  assert.equal(row.title, "A member's chat");
  assert.equal(row.historyStartedByName, "A member");
});

test("a thread the caller owns or was shared is never turned into a reader row", () => {
  const own = thread("same-id");
  const shared = thread("shared-id", { isOwner: false, sharedByName: "Hanako" });
  const prev = [own, shared];
  const rows = mergeSharedAgentChats(prev, agent, [chat("same-id"), chat("shared-id")], copy);
  assert.equal(rows, prev);
});

test("a reload's placeholder for the chat becomes the reader row and loads again", () => {
  const placeholder = thread("theirs", {
    persisted: false,
    fromDeepLink: false,
    accessDenied: true,
    title: "Not shared with you",
    preview: "This conversation isn't shared with you",
  });
  const [row] = mergeSharedAgentChats([placeholder], agent, [chat("theirs")], copy);
  assert.equal(row.accessDenied, false);
  assert.equal(row.persisted, true);
  assert.equal(row.historyReader, true);
  assert.equal(row.title, "Last month's deals");
  assert.equal(row.preview, "No messages yet.");
});

test("an unchanged list returns the same array", () => {
  const first = mergeSharedAgentChats([], agent, [chat("theirs")], copy);
  assert.equal(mergeSharedAgentChats(first, agent, [chat("theirs")], copy), first);
});

test("switching off drops this agent's reader rows and nothing else", () => {
  const other = { slug: "other", name: "Other", model: null };
  let rows = mergeSharedAgentChats([thread("mine")], agent, [chat("theirs")], copy);
  rows = mergeSharedAgentChats(rows, other, [chat("elsewhere")], copy);
  rows = mergeSharedAgentChats(rows, agent, null, copy);
  assert.deepEqual(rows.map((r) => r.id).sort(), ["elsewhere", "mine"]);
});

test("switching off with no reader rows returns the same array", () => {
  const prev = [thread("mine")];
  assert.equal(mergeSharedAgentChats(prev, agent, null, copy), prev);
});
