import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, beforeEach, test } from "node:test";

import { agentLarkConfigHome } from "./config.js";
import { larkBotDocRefusal, larkBotRefusalNote, noteLarkBotRefusal } from "./lark-doc-refusal.js";
import { runAfterCommand } from "./sandbox-exec-limit.js";

const root = mkdtempSync(join(tmpdir(), "agent-os-lark-refusal-"));
after(() => rmSync(root, { recursive: true, force: true }));

// The sheet refusal one agent got on 2026-12-08, as lark-cli printed it.
const SHEET_DENY = `{
  "ok": false,
  "identity": "bot",
  "error": {
    "type": "api",
    "subtype": "server_error",
    "code": 40403,
    "message": "tool \\"set_cell_range\\" failed: [40403] [code=601124003] no permission, user: 7683728900346072599, ssid: 7641850009645796888, action: Edit, code: DENY",
    "log_id": "20261208171020F81A588A1438C22C84E5"
  }
}
Exit code: 1`;

const envelope = (identity: string, error: Record<string, unknown>) =>
  JSON.stringify({ ok: false, identity, error }, null, 2);

function setUpAgent(
  slug: string,
  appId: string,
  name: string | null,
  users: Array<{ userOpenId: string; userName: string }> = [],
): void {
  const home = agentLarkConfigHome(root, slug);
  mkdirSync(home, { recursive: true });
  writeFileSync(join(home, "config.json"), JSON.stringify({ apps: [{ appId, brand: "lark", users }] }));
  if (name) writeFileSync(join(home, "app-name.json"), JSON.stringify({ appId, name }));
}

beforeEach(() => {
  rmSync(join(root, "agents"), { recursive: true, force: true });
});

test("a sheet's Edit DENY for the bot is a refusal, with its action", () => {
  assert.deepEqual(larkBotDocRefusal(SHEET_DENY), { action: "Edit" });
});

test("Base, doc and Drive refusals for the bot are refusals", () => {
  assert.deepEqual(larkBotDocRefusal(envelope("bot", { type: "api", code: 91403, message: "Forbidden" })), {
    action: null,
  });
  assert.deepEqual(
    larkBotDocRefusal(
      envelope("bot", { type: "api", code: 3380004, message: "No permission to operate on this document" }),
    ),
    { action: null },
  );
  assert.deepEqual(
    larkBotDocRefusal(
      envelope("bot", {
        type: "authorization",
        subtype: "permission_denied",
        code: 1061004,
        message: "bot lacks permission for the requested resource",
      }),
    ),
    { action: null },
  );
});

test("a script's Python dict counts too", () => {
  assert.deepEqual(
    larkBotDocRefusal("{'ok': False, 'identity': 'bot', 'error': {'code': 91403, 'message': 'Forbidden'}}"),
    { action: null },
  );
});

test("a personal sign-in's refusal, a missing scope and a success are not the bot's document refusal", () => {
  assert.equal(larkBotDocRefusal(SHEET_DENY.replace('"identity": "bot"', '"identity": "user"')), null);
  assert.equal(
    larkBotDocRefusal(
      envelope("bot", {
        type: "authorization",
        subtype: "app_scope_not_applied",
        code: 99991672,
        message: "access denied: app cli_x has not applied for the required scope(s): sheets:spreadsheet:read",
      }),
    ),
    null,
  );
  assert.equal(larkBotDocRefusal(JSON.stringify({ ok: true, identity: "bot", data: { revision: 6392 } })), null);
});

test("a refusal after a bot success in the same output is found; a user refusal after a bot success is not", () => {
  const success = JSON.stringify({ ok: true, identity: "bot", data: { code: 0 } }, null, 2);
  assert.deepEqual(larkBotDocRefusal(`${success}\n${SHEET_DENY}`), { action: "Edit" });
  assert.equal(larkBotDocRefusal(`${success}\n${SHEET_DENY.replace('"identity": "bot"', '"identity": "user"')}`), null);
});

test("the note names the app, the agent whose app has the same name, and the sign-in with its condition", () => {
  setUpAgent("lark-leo", "cli_leo", "Molly's Lark CLI", [{ userOpenId: "ou_molly", userName: "Molly" }]);
  setUpAgent("google-ads-max", "cli_max", "Molly's Lark CLI");
  setUpAgent("other-bot", "cli_other", "Wei's Lark Agent");
  setUpAgent("shares-leo-app", "cli_leo", "Molly's Lark CLI");
  const names: Record<string, string> = { "google-ads-max": "Google Ads Max" };
  const note = noteLarkBotRefusal(root, "lark-leo", { stdout: "", stderr: SHEET_DENY }, {
    agentName: (slug) => names[slug] ?? null,
  });
  assert.ok(note);
  assert.match(note, /^\[Agent OS\] Lark refused this document to the bot/);
  assert.match(note, /"Molly's Lark CLI" \(cli_leo\), has not been given edit access/);
  assert.match(note, /Share settings, not by an admin or by Lark support/);
  assert.match(note, /Google Ads Max on this agent computer works through a different Lark app with the same name/);
  assert.match(note, /protected range/);
  assert.match(note, /Only when Molly is the person asking, you may offer to make this change as them \(`--as user`/);
  // The agent that shares Leo's own app and the one with another name aren't named.
  assert.doesNotMatch(note, /shares-leo-app|Wei's Lark Agent|other-bot/);
});

test("without a kept name the note gives the app id and names no other agent", () => {
  setUpAgent("lark-leo", "cli_leo", null);
  setUpAgent("google-ads-max", "cli_max", null);
  const note = noteLarkBotRefusal(root, "lark-leo", {
    stdout: envelope("bot", { type: "api", code: 91403, message: "Forbidden" }),
  });
  assert.ok(note);
  assert.match(note, /works through, cli_leo, has not been given access to it/);
  assert.doesNotMatch(note, /same name|protected range|personal Lark sign-in/);
});

test("an agent with no single lark-cli app, or output with no refusal, gets no note", () => {
  assert.equal(noteLarkBotRefusal(root, "lark-leo", { stderr: SHEET_DENY }), null);
  setUpAgent("lark-leo", "cli_leo", "Molly's Lark CLI");
  assert.equal(noteLarkBotRefusal(root, "lark-leo", { stdout: "ok", stderr: "" }), null);
});

test("a same-name agent with no known display name is 'Another agent'", () => {
  assert.match(
    larkBotRefusalNote({
      app: { appId: "cli_leo", name: "Molly's Lark CLI" },
      action: null,
      sameName: ["Another agent"],
      signedIn: null,
    }),
    /Another agent on this agent computer works through a different Lark app/,
  );
  assert.match(
    larkBotRefusalNote({
      app: { appId: "cli_leo", name: "Molly's Lark CLI" },
      action: null,
      sameName: ["Max", "Ana"],
      signedIn: null,
    }),
    /Max, Ana on this agent computer work through different Lark apps with the same name/,
  );
});

test("the after-command hook sees the command's result", () => {
  const result = { success: false, exitCode: 1, stdout: "", stderr: SHEET_DENY, executionTimeMs: 5 };
  const seen: string[] = [];
  const out = runAfterCommand(
    {
      afterCommand: (given) => {
        seen.push(given.stderr ?? "");
        return larkBotDocRefusal(given.stderr ?? "") ? "[Agent OS] refused" : null;
      },
    },
    result,
  );
  assert.deepEqual(seen, [SHEET_DENY]);
  assert.equal(out.stderr, `${SHEET_DENY}\n[Agent OS] refused\n`);
});
