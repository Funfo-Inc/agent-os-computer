import assert from "node:assert/strict";
import { test } from "node:test";

import {
  channelBotLabel,
  composeChannelConnectedMessage,
  parseChannelConnectedMessage,
} from "@/lib/connections/channel-connected-message";
import { parseConnectionConnectedMessage } from "@/lib/connections/connection-connected-message";

/**
 * One string, two readers: the agent takes the composed turn at face value
 * (platform + bot + "continue"), the web bubble parses it back into a chip.
 * If compose and parse drift, the channel card's confirmation renders as raw
 * bracket text.
 */

test("compose → parse round-trips with and without a bot", () => {
  const withBot = composeChannelConnectedMessage({
    platform: "slack",
    brand: "Slack",
    bot: "Mei · Acme",
  });
  assert.equal(
    withBot,
    "[Channel connected: Slack (slack) — Mei · Acme. The messaging channel is live — continue.]",
  );
  assert.deepEqual(parseChannelConnectedMessage(withBot), {
    platform: "slack",
    brand: "Slack",
    bot: "Mei · Acme",
  });

  const bare = composeChannelConnectedMessage({ platform: "lark", brand: "Lark", bot: null });
  assert.equal(bare, "[Channel connected: Lark (lark). The messaging channel is live — continue.]");
  assert.deepEqual(parseChannelConnectedMessage(bare), {
    platform: "lark",
    brand: "Lark",
    bot: null,
  });
});

test("a bot name containing the separator survives the round trip", () => {
  const message = composeChannelConnectedMessage({
    platform: "slack",
    brand: "Slack",
    bot: "Ops — night shift",
  });
  assert.equal(parseChannelConnectedMessage(message)?.bot, "Ops — night shift");
});

test("ordinary text and the account-connection turn are not channel confirmations", () => {
  assert.equal(parseChannelConnectedMessage("connect me to slack"), null);
  assert.equal(
    parseChannelConnectedMessage(
      "[Connected: Lark (lark). The account connection is ready — continue.]",
    ),
    null,
  );
  // …and the reverse: the connection parser leaves channel turns alone.
  assert.equal(
    parseConnectionConnectedMessage(
      composeChannelConnectedMessage({ platform: "lark", brand: "Lark", bot: null }),
    ),
    null,
  );
});

test("channelBotLabel names the bot and where it lives", () => {
  assert.equal(
    channelBotLabel({ platform: "slack", displayName: "Mei", teamName: "Acme" }),
    "Mei · Acme",
  );
  assert.equal(
    channelBotLabel({ platform: "lark", displayName: "Mei", domain: "feishu" }),
    "Mei · Feishu",
  );
  assert.equal(channelBotLabel({ platform: "lark", displayName: "Mei", domain: null }), "Mei");
  assert.equal(channelBotLabel({ platform: "slack", displayName: null, teamName: null }), null);
});

test("a phone line is named by its number, and round-trips like the bots", () => {
  const bot = channelBotLabel({
    platform: "voice",
    displayName: "Front desk line",
    externalAppId: "+81501234567",
  });
  assert.equal(bot, "+81501234567");
  const message = composeChannelConnectedMessage({ platform: "voice", brand: "Phone", bot });
  assert.deepEqual(parseChannelConnectedMessage(message), {
    platform: "voice",
    brand: "Phone",
    bot: "+81501234567",
  });
});

test("a channels-only Slack setup survives the round trip", () => {
  const message = composeChannelConnectedMessage({
    platform: "slack",
    brand: "Slack",
    bot: "Mei Bot · Acme",
    channelsOnly: true,
  });
  assert.match(message, /channels only — no direct messages/);
  assert.deepEqual(parseChannelConnectedMessage(message), {
    platform: "slack",
    brand: "Slack",
    bot: "Mei Bot · Acme",
    channelsOnly: true,
  });
  // The ordinary form is unchanged.
  assert.deepEqual(
    parseChannelConnectedMessage(composeChannelConnectedMessage({ platform: "slack", brand: "Slack", bot: "Mei Bot" })),
    { platform: "slack", brand: "Slack", bot: "Mei Bot" },
  );
});
