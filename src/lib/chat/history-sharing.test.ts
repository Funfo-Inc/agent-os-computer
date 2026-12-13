import assert from "node:assert/strict";
import { test } from "node:test";

import {
  chatCoveredByHistorySharing,
  mayReadSharedChatHistory,
  newChatCoveredByHistorySharing,
} from "./history-sharing";

const OWNER = "owner";
const MEMBER = "member";
const ON_AT = "2026-11-11T09:00:00.000Z";
const agentOn = { owner_user_id: OWNER, chat_history_shared_at: ON_AT };
const agentOff = { owner_user_id: OWNER, chat_history_shared_at: null };
const chat = (over: Partial<{ user_id: string | null; created_at: string | null; channel_platform: string | null }> = {}) => ({
  user_id: MEMBER,
  created_at: "2026-11-11T10:00:00.000Z",
  channel_platform: null,
  ...over,
});

test("a chat started after the switch went on is covered", () => {
  assert.equal(chatCoveredByHistorySharing(agentOn, chat()), true);
  // The boundary belongs to the switch: a chat created in the same instant saw the notice.
  assert.equal(chatCoveredByHistorySharing(agentOn, chat({ created_at: ON_AT })), true);
});

test("never retroactive: a chat from before the switch stays private", () => {
  assert.equal(chatCoveredByHistorySharing(agentOn, chat({ created_at: "2026-11-11T08:59:59.999Z" })), false);
  assert.equal(mayReadSharedChatHistory(agentOn, chat({ created_at: "2026-11-10T10:00:00.000Z" }), OWNER), false);
});

test("off means nothing is covered", () => {
  assert.equal(chatCoveredByHistorySharing(agentOff, chat()), false);
  assert.equal(mayReadSharedChatHistory(agentOff, chat(), OWNER), false);
  assert.equal(newChatCoveredByHistorySharing(agentOff, false), false);
});

test("only the agent's owner reads, never anyone else", () => {
  assert.equal(mayReadSharedChatHistory(agentOn, chat(), OWNER), true);
  assert.equal(mayReadSharedChatHistory(agentOn, chat(), MEMBER), false);
  assert.equal(mayReadSharedChatHistory(agentOn, chat(), "an-admin"), false);
  // An agent with no owner has nobody to read for.
  const ownerless = { owner_user_id: null, chat_history_shared_at: ON_AT };
  assert.equal(chatCoveredByHistorySharing(ownerless, chat()), false);
  assert.equal(newChatCoveredByHistorySharing(ownerless, false), false);
});

test("only a person's own chat with the agent is covered", () => {
  // Ownerless threads (group and project discussions) follow their audience.
  assert.equal(chatCoveredByHistorySharing(agentOn, chat({ user_id: null })), false);
  // Channel conversations follow the agent's run access.
  assert.equal(chatCoveredByHistorySharing(agentOn, chat({ channel_platform: "lark" })), false);
  // The owner's own chat is theirs already: no notice, nothing to grant.
  assert.equal(chatCoveredByHistorySharing(agentOn, chat({ user_id: OWNER })), false);
  assert.equal(newChatCoveredByHistorySharing(agentOn, true), false);
});

test("an unreadable timestamp fails closed", () => {
  assert.equal(chatCoveredByHistorySharing(agentOn, chat({ created_at: null })), false);
  assert.equal(chatCoveredByHistorySharing(agentOn, chat({ created_at: "not a date" })), false);
  assert.equal(chatCoveredByHistorySharing({ owner_user_id: OWNER, chat_history_shared_at: "nope" }, chat()), false);
});

test("the notice on a new chat matches what the chat will be once it starts", () => {
  assert.equal(newChatCoveredByHistorySharing(agentOn, false), true);
  // Once it starts, the same chat is covered by the same rule the server uses.
  assert.equal(chatCoveredByHistorySharing(agentOn, chat({ created_at: "2026-11-11T09:00:01.000Z" })), true);
});
