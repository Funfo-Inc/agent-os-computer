import assert from "node:assert/strict";
import { test } from "node:test";

import { lineChannelStatusFromRow } from "./line-channel-status";

// The LINE card (the `line` lane) reads the same `channel_connections` row the
// Channels tab writes, so these are the shapes the register route stores.

test("a connected channel names its Official Account and who may chat", () => {
  assert.deepEqual(
    lineChannelStatusFromRow({
      status: "active",
      external_app_id: "@038rxjgm",
      metadata: {
        displayName: "Agent OS",
        dmPolicy: "open",
        webhookUrl: "https://example.test/hook",
        connectedBy: "someone@example.test",
      },
      updated_at: "2026-11-18T10:00:00Z",
    }),
    {
      status: "active",
      displayName: "Agent OS",
      basicId: "@038rxjgm",
      dmPolicy: "open",
      updatedAt: "2026-11-18T10:00:00Z",
      error: null,
    },
  );
});

test("no row, or a disconnected one, reads as not connected and shows no account", () => {
  assert.equal(lineChannelStatusFromRow(null).status, "disconnected");
  const disabled = lineChannelStatusFromRow({
    status: "disabled",
    external_app_id: "@038rxjgm",
    metadata: { displayName: "Agent OS", dmPolicy: "paired" },
    updated_at: null,
  });
  assert.equal(disabled.status, "disconnected");
  assert.equal(disabled.displayName, null);
  assert.equal(disabled.basicId, null);
});

test("a bot user id is never shown as the handle people add", () => {
  // The register route stores the bot's user id when LINE gave no basic ID.
  const status = lineChannelStatusFromRow({
    status: "active",
    external_app_id: "U0123456789abcdef0123456789abcdef",
    metadata: { displayName: "Shop" },
    updated_at: null,
  });
  assert.equal(status.basicId, null);
  assert.equal(status.displayName, "Shop");
  assert.equal(status.dmPolicy, null);
});

test("an errored channel carries its last error so the card can say what broke", () => {
  const status = lineChannelStatusFromRow({
    status: "error",
    external_app_id: "@038rxjgm",
    metadata: { displayName: "Agent OS", lastError: "LINE rejected the access token" },
    updated_at: null,
  });
  assert.equal(status.status, "error");
  assert.equal(status.error, "LINE rejected the access token");
});
