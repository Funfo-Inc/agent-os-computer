import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import {
  channelMessageArrivalAt,
  channelMessageMentionedAgent,
  noteChannelMention,
  noteChannelMessageArrival,
  resetChannelMessageArrivalsForTests,
} from "./channel-arrivals.js";

describe("channel message arrivals", () => {
  beforeEach(() => resetChannelMessageArrivalsForTests());

  it("remembers which messages mentioned the agent, per platform, up to the cap", () => {
    noteChannelMention("lark", "om_1");
    assert.equal(channelMessageMentionedAgent("lark", "om_1"), true);
    assert.equal(channelMessageMentionedAgent("slack", "om_1"), false, "keyed by platform too");
    assert.equal(channelMessageMentionedAgent("lark", "om_2"), false);
    assert.equal(channelMessageMentionedAgent("lark", null), false);

    for (let i = 0; i < 1001; i += 1) noteChannelMention("lark", `om_x${i}`);
    assert.equal(channelMessageMentionedAgent("lark", "om_1"), false, "the oldest aged out");
    assert.equal(channelMessageMentionedAgent("lark", "om_x1000"), true);
  });

  it("hands back the noted arrival for the same platform and message", () => {
    noteChannelMessageArrival("lark", "om_1", 1_700_000_000_000);
    assert.equal(channelMessageArrivalAt("lark", "om_1"), 1_700_000_000_000);
    assert.equal(channelMessageArrivalAt("line", "om_1"), null, "keyed by platform too");
    assert.equal(channelMessageArrivalAt("lark", "om_2"), null);
    assert.equal(channelMessageArrivalAt("lark", null), null);
  });

  it("defaults to now", () => {
    const before = Date.now();
    noteChannelMessageArrival("slack", "1756180000.123456");
    const at = channelMessageArrivalAt("slack", "1756180000.123456");
    assert.ok(at !== null && at >= before && at <= Date.now());
  });

  it("forgets the oldest entries past the cap, never the newest", () => {
    for (let i = 0; i < 1001; i += 1) noteChannelMessageArrival("lark", `om_${i}`, i);
    assert.equal(channelMessageArrivalAt("lark", "om_0"), null, "the first one aged out");
    assert.equal(channelMessageArrivalAt("lark", "om_1"), 1);
    assert.equal(channelMessageArrivalAt("lark", "om_1000"), 1000);
  });

  it("moves a redelivered message to the newest end", () => {
    noteChannelMessageArrival("lark", "om_a", 1);
    noteChannelMessageArrival("lark", "om_b", 2);
    noteChannelMessageArrival("lark", "om_a", 3);
    for (let i = 0; i < 999; i += 1) noteChannelMessageArrival("lark", `om_fill_${i}`, 10 + i);
    assert.equal(channelMessageArrivalAt("lark", "om_b"), null, "om_b was the oldest");
    assert.equal(channelMessageArrivalAt("lark", "om_a"), 3);
  });
});
