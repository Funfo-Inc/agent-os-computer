import assert from "node:assert/strict";
import { test } from "node:test";

import { hasPublicExposure, publicExposure } from "./public-exposure";

test("an agent with nothing connected has nothing to warn about", () => {
  const exposure = publicExposure({ toolNames: ["exa_web_search", "group_post"], mcpClientIds: [] });
  assert.deepEqual(exposure, { accounts: [], toolServers: false, browser: false });
  assert.equal(hasPublicExposure(exposure), false);
  assert.equal(hasPublicExposure(publicExposure({})), false);
});

test("the accounts a stranger's message reaches are named, in the lanes' order", () => {
  const exposure = publicExposure({ toolNames: ["facebook_post", "gws_gmail_search", "gbp_list_reviews"] });
  assert.deepEqual(exposure.accounts, ["Google Business Profile", "Google Workspace", "Facebook"]);
  assert.equal(hasPublicExposure(exposure), true);
});

test("a specialist whose tools have not arrived yet is read from its template", () => {
  assert.deepEqual(publicExposure({ toolNames: [], templateId: "reviews" }).accounts, ["Google Business Profile"]);
});

test("what a visitor cannot use is left out", () => {
  // Command-line sign-ins need a command line; Slack and funfo POS act only
  // for a member; LINE is the channel itself; Exa is a search key.
  const exposure = publicExposure({
    toolNames: [
      "github_pull_token",
      "lark_auth_setup",
      "claude_code_pull_token",
      "sf_pull_auth",
      "aws_pull_auth",
      "supabase_pull_auth",
      "vercel_pull_auth",
      "slack_search",
      "funfo_pos_sales",
      "line_push",
      "exa_get_contents",
    ],
  });
  assert.deepEqual(exposure.accounts, []);
  assert.equal(hasPublicExposure(exposure), false);
});

test("tool servers and the browser count too", () => {
  assert.equal(publicExposure({ toolNames: [], mcpClientIds: ["freee"] }).toolServers, true);
  const browser = publicExposure({ toolNames: ["browser_goto", "browser_fill_secret"] });
  assert.equal(browser.browser, true);
  // The saved-password lane is not an account a visitor reaches; the browser is.
  assert.deepEqual(browser.accounts, []);
  assert.equal(hasPublicExposure(browser), true);
});
