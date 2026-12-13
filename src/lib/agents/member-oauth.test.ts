import assert from "node:assert/strict";
import { test } from "node:test";

import { agentRequiresMemberOAuth, memberOAuthForTools } from "./member-oauth";

// The requirement is derived from the agent's TOOLS so it holds for every
// creation path (template seed, UI, admin-agent `agent_create`) — these tests
// pin the derivation rules.

test("gbp_* tools imply the gbp member connection", () => {
  assert.equal(memberOAuthForTools(["gbp_list_reviews"]), "gbp");
  assert.equal(memberOAuthForTools(["execute_command", "gbp_auth_setup"]), "gbp");
});

test("freee_* tools imply the freee member connection", () => {
  assert.equal(memberOAuthForTools(["freee_receipt_upload"]), "freee");
  assert.equal(agentRequiresMemberOAuth({ tool_names: ["freee_receipt_upload"] }), "freee");
  // Template fallback: the freee specialist declares requiresOAuth: "freee".
  assert.equal(
    agentRequiresMemberOAuth({ tool_names: null, template_id: "freee" }),
    "freee",
  );
});

test("generic tools shared with other integrations do NOT imply gbp", () => {
  // `show_qr` ships in the GBP roster but is also the Lark login QR tool.
  assert.equal(memberOAuthForTools(["show_qr"]), null);
  assert.equal(memberOAuthForTools(["execute_command", "read_file"]), null);
  assert.equal(memberOAuthForTools([]), null);
  assert.equal(memberOAuthForTools(null), null);
});

test("custom agent with gbp tools requires the connection without any template", () => {
  assert.equal(
    agentRequiresMemberOAuth({ tool_names: ["gbp_list_locations"], template_id: null }),
    "gbp",
  );
});

test("template requiresOAuth is the fallback when tool_names are not hydrated", () => {
  // The reviews specialist template declares requiresOAuth: "gbp" — resolved
  // through the real registry, so this fails loudly if the template is
  // renamed or drops the flag.
  assert.equal(
    agentRequiresMemberOAuth({ tool_names: null, template_id: "reviews" }),
    "gbp",
  );
});

test("agents with neither matching tools nor a template need nothing", () => {
  assert.equal(agentRequiresMemberOAuth({ tool_names: ["read_file"] }), null);
  assert.equal(agentRequiresMemberOAuth({ tool_names: null, template_id: "office" }), null);
  assert.equal(agentRequiresMemberOAuth(null), null);
});
