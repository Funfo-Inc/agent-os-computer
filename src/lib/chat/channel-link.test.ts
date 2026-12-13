import assert from "node:assert/strict";
import { test } from "node:test";

import { channelChatUrl } from "./channel-link";

test("Lark and legacy Feishu connections open the correct app domain", () => {
  const connection = { platform: "lark", status: "active", externalAppId: "cli_123abc" };
  assert.equal(channelChatUrl({ ...connection, domain: "lark" }), "https://applink.larksuite.com/client/bot/open?appId=cli_123abc");
  assert.equal(channelChatUrl({ ...connection, domain: "feishu" }), "https://applink.feishu.cn/client/bot/open?appId=cli_123abc");
  assert.equal(channelChatUrl(connection), "https://applink.feishu.cn/client/bot/open?appId=cli_123abc");
  assert.equal(channelChatUrl({ ...connection, domain: "https://example.com" }), null);
});

test("only active, supported channel identities get a chat link", () => {
  for (const status of ["pending", "error", "disabled", "unknown"]) {
    assert.equal(channelChatUrl({ platform: "lark", status, externalAppId: "cli_123" }), null);
  }
  for (const externalAppId of [null, "", "cli_123&appId=other", "javascript:alert(1)"]) {
    assert.equal(channelChatUrl({ platform: "lark", status: "active", externalAppId }), null);
  }
  assert.equal(channelChatUrl({ platform: "teams", status: "active", externalAppId: "123" }), null);
});

test("Slack requires an app id and LINE requires a public account id", () => {
  assert.equal(channelChatUrl({ platform: "slack", status: "active", externalAppId: "A123ABC" }), "https://slack.com/app_redirect?app=A123ABC");
  assert.equal(channelChatUrl({ platform: "slack", status: "active", externalAppId: "T123ABC" }), null);
  assert.equal(channelChatUrl({ platform: "line", status: "active", externalAppId: "@sales-agent" }), "https://line.me/R/oaMessage/%40sales-agent");
  assert.equal(channelChatUrl({ platform: "line", status: "active", externalAppId: "U123ABC" }), null);
});
