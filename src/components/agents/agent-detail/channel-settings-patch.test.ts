import assert from "node:assert/strict";
import { test } from "node:test";

import { withChannelSettings } from "./channel-settings-patch";
import type { ChannelConnection } from "./use-agent-channels";

function connection(platform: string, extra: Partial<ChannelConnection> = {}): ChannelConnection {
  return {
    platform,
    status: "active",
    displayName: null,
    externalAppId: null,
    updatedAt: null,
    ...extra,
  };
}

test("a saved setting is written into the cached listing, so a reopened dialog shows it", () => {
  const listing = {
    channels: [connection("line", { dmPolicy: "open", visitorCommands: false }), connection("slack")],
    teamsWebhookUrl: null,
  };

  const next = withChannelSettings(listing, "line", { visitorCommands: true });

  assert.equal(next?.channels[0]?.visitorCommands, true);
  assert.equal(next?.channels[0]?.dmPolicy, "open");
  // The other platform's entry and the rest of the listing are untouched.
  assert.equal(next?.channels[1], listing.channels[1]);
  assert.equal(next?.teamsWebhookUrl, null);
  // The cached object itself is not changed in place.
  assert.equal(listing.channels[0]?.visitorCommands, false);
});

test("going back to linked members only stores commands off with it", () => {
  const listing = { channels: [connection("imessage", { dmPolicy: "open", visitorCommands: true })] };

  const next = withChannelSettings(listing, "imessage", { dmPolicy: "paired", visitorCommands: false });

  assert.equal(next?.channels[0]?.dmPolicy, "paired");
  assert.equal(next?.channels[0]?.visitorCommands, false);
});

test("nothing to write: no listing yet, or the platform isn't in it", () => {
  assert.equal(withChannelSettings(undefined, "line", { visitorCommands: true }), undefined);

  const listing = { channels: [connection("slack")] };
  assert.equal(withChannelSettings(listing, "line", { visitorCommands: true }), listing);
});

test("the Slack switch is written into the cached listing too", () => {
  const listing = { channels: [connection("slack", { channelMessages: true }), connection("line", { groups: true })] };

  const next = withChannelSettings(listing, "slack", { channelMessages: false });

  assert.equal(next?.channels[0]?.channelMessages, false);
  assert.equal(next?.channels[1], listing.channels[1]);
  assert.equal(listing.channels[0]?.channelMessages, true);
});
