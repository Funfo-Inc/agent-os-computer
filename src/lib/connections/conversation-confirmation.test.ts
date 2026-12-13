import assert from "node:assert/strict";
import { test } from "node:test";

import { composeChannelConnectedMessage } from "@/lib/connections/channel-connected-message";
import { composeConnectionConnectedMessage } from "@/lib/connections/connection-connected-message";
import { parseReplyCard, REPLY_REQUEST_LIMIT } from "@/lib/feed/turns/card";
import { parseMentions } from "@/lib/projects/mentions";

import {
  composeConversationConfirmation,
  parseConversationConfirmation,
  stableUuid,
} from "./conversation-confirmation";

const CONNECTED = composeConnectionConnectedMessage({ lane: "gws", brand: "Google", account: "tanaka@example.com" });

test("the confirmation mentions the agent, so the group starts its next turn", () => {
  const body = composeConversationConfirmation({ slug: "sales-sam", name: "Sales Sam" }, CONNECTED);
  assert.deepEqual(
    parseMentions(body).map((mention) => [mention.kind, mention.ref]),
    [["agent", "sales-sam"]],
  );
  assert.ok(body.endsWith(CONNECTED), "the agent reads the same text it reads in web chat");
});

test("a card's confirmation is read back as a chip, for an account and for a channel", () => {
  const account = parseConversationConfirmation(composeConversationConfirmation({ slug: "sales-sam", name: "Sales Sam" }, CONNECTED));
  assert.deepEqual(account && { brand: account.brand, detail: account.detail, agent: account.mentions[0]?.ref }, {
    brand: "Google",
    detail: "tanaka@example.com",
    agent: "sales-sam",
  });
  const channel = parseConversationConfirmation(
    composeConversationConfirmation(
      { slug: "sales-sam", name: null },
      composeChannelConnectedMessage({ platform: "slack", brand: "Slack", bot: "Sales Sam in Acme" }),
    ),
  );
  assert.equal(channel?.brand, "Slack");
  assert.equal(channel?.detail, "Sales Sam in Acme");
});

test("only a message that is nothing but the confirmation becomes a chip", () => {
  const mention = "<@a:sales-sam|Sales Sam>";
  assert.equal(parseConversationConfirmation(CONNECTED), null, "without a mention it tells no agent");
  assert.equal(parseConversationConfirmation(`${mention} thanks! ${CONNECTED}`), null, "a person's own words stay words");
  assert.equal(parseConversationConfirmation(`${mention} ${CONNECTED} and one more thing`), null);
  assert.equal(parseConversationConfirmation(`${mention} hello`), null);
  assert.equal(parseConversationConfirmation(""), null);
  assert.ok(parseConversationConfirmation(`  ${mention}\n${CONNECTED}  `), "surrounding space is no difference");
});

test("the same card gives the same message id in every browser, and another card another", async () => {
  const first = await stableUuid("connect:group-1:turn-1:connection:gws");
  assert.equal(first, await stableUuid("connect:group-1:turn-1:connection:gws"));
  assert.notEqual(first, await stableUuid("connect:group-1:turn-1:connection:slack"));
  assert.notEqual(first, await stableUuid("connect:group-1:turn-2:connection:gws"));
  assert.match(first, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

test("a reply card's connect requests are read leniently, and an older card has none", () => {
  assert.deepEqual(parseReplyCard({ state: "done" })?.requests, []);
  const card = parseReplyCard({
    state: "done",
    requests: [
      { kind: "connection", lane: "gws", note: "  to read the calendar  " },
      { kind: "channel", platform: "slack" },
      { kind: "connection", lane: "Not A Lane!" },
      { kind: "something-new", lane: "gws" },
      "nonsense",
      null,
    ],
  });
  assert.deepEqual(card?.requests, [
    { kind: "connection", lane: "gws", note: "to read the calendar" },
    { kind: "channel", platform: "slack", note: null },
  ]);
  const many = parseReplyCard({
    state: "done",
    requests: Array.from({ length: REPLY_REQUEST_LIMIT + 4 }, (_, index) => ({ kind: "connection", lane: `lane-${index}` })),
  });
  assert.equal(many?.requests.length, REPLY_REQUEST_LIMIT);
});
