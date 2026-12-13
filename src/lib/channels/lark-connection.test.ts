import assert from "node:assert/strict";
import { test } from "node:test";

import { larkCanReconnect, larkHasCurrentBot, larkMetadataWithoutError } from "./lark-connection";

const bot = "cli_existing";

test("an errored connection with a bot offers Reconnect", () => {
  assert.equal(larkCanReconnect({ status: "error", externalAppId: bot }), true);
});

test("a failed first scan has no bot to reconnect, so it keeps Connect", () => {
  assert.equal(larkCanReconnect({ status: "error", externalAppId: null }), false);
});

test("only an errored connection offers Reconnect", () => {
  for (const status of ["active", "pending", "disabled", undefined]) {
    assert.equal(larkCanReconnect({ status, externalAppId: bot }), false, String(status));
  }
});

test("connecting never replaces an active or errored bot", () => {
  assert.equal(larkHasCurrentBot({ status: "active", externalAppId: bot }), true);
  assert.equal(larkHasCurrentBot({ status: "error", externalAppId: bot }), true);
});

test("after Disconnect, or with no bot yet, connecting starts a new scan", () => {
  assert.equal(larkHasCurrentBot({ status: "disabled", externalAppId: bot }), false);
  assert.equal(larkHasCurrentBot({ status: "pending", externalAppId: null }), false);
  assert.equal(larkHasCurrentBot({ status: "error", externalAppId: null }), false);
  assert.equal(larkHasCurrentBot({}), false);
});

test("a healed connection drops lastError and keeps the bot's identity", () => {
  assert.deepEqual(
    larkMetadataWithoutError({ lastError: "HTTP 503", displayName: "SFA", appId: bot }),
    { displayName: "SFA", appId: bot },
  );
});

test("metadata that isn't an object heals to empty", () => {
  assert.deepEqual(larkMetadataWithoutError(null), {});
  assert.deepEqual(larkMetadataWithoutError("nope"), {});
  assert.deepEqual(larkMetadataWithoutError(["nope"]), {});
});
