import assert from "node:assert/strict";
import { test } from "node:test";

import { dictionaries } from "@/lib/i18n/dictionary";

import { laneChipCanDisconnect, needsLayout, splitChipEntries, stackMarks } from "./connection-chip-groups";
import { CONNECTION_LANES } from "./lanes";

test("connected entries and ones that need action split apart, order kept", () => {
  const { connected, needing } = splitChipEntries([
    { id: "gws", state: "done" as const },
    { id: "lark", state: "pending" as const },
    { id: "gbp", state: "error" as const },
    { id: "github", state: "done" as const },
  ]);
  assert.deepEqual(connected.map((e) => e.id), ["gws", "github"]);
  assert.deepEqual(needing.map((e) => e.id), ["lark", "gbp"]);
});

test("one missing connection stays its own chip; two or more fold into a group", () => {
  const can = { canManage: true };
  const cannot = { canManage: false };
  assert.equal(needsLayout([]), "none");
  assert.equal(needsLayout([can]), "chip");
  assert.equal(needsLayout([can, can]), "group");
  assert.equal(needsLayout([can, cannot, can]), "group");
  // Nothing the viewer can connect: one "ask the owner" note, not a group
  // whose label promises an action.
  assert.equal(needsLayout([cannot]), "blocked");
  assert.equal(needsLayout([cannot, cannot]), "blocked");
});

test("a pill stacks up to three logos, never a lone +1", () => {
  assert.deepEqual(stackMarks(["a"]), { shown: ["a"], extra: 0 });
  assert.deepEqual(stackMarks(["a", "b", "c"]), { shown: ["a", "b", "c"], extra: 0 });
  // Four fit: a "+1" would take the same room as the fourth logo.
  assert.deepEqual(stackMarks(["a", "b", "c", "d"]), { shown: ["a", "b", "c", "d"], extra: 0 });
  assert.deepEqual(stackMarks(["a", "b", "c", "d", "e"]), { shown: ["a", "b", "c"], extra: 2 });
});

test("the group pills' copy is translated in every locale", () => {
  for (const key of [
    "Connect {n} accounts",
    "Needs connecting",
    "Connected accounts",
    "{n} connected",
    "Disconnect {brand}",
    "Disconnect {brand}?",
    "This agent will stop using {account}. You can connect it again later.",
    "This agent will stop using its {brand} connection. You can connect it again later.",
    "Everyone who uses this agent loses this connection.",
    "What this agent got from the account is deleted from its chats too.",
    "Couldn't disconnect: {error}",
  ]) {
    assert.ok(dictionaries.ja[key], `no ja for "${key}"`);
    assert.ok(dictionaries["zh-CN"][key], `no zh-CN for "${key}"`);
  }
});

test("a connected row offers Disconnect only to someone who manages it", () => {
  assert.equal(laneChipCanDisconnect("tiktok", { canManage: true }), true);
  assert.equal(laneChipCanDisconnect("gws", { canManage: true, source: "agent" }), true);
  // A legacy per-member Google row: the lane's DELETE removes it too.
  assert.equal(laneChipCanDisconnect("gws", { canManage: true, source: "member" }), true);
  // Not the viewer's to manage, or the status hasn't loaded.
  assert.equal(laneChipCanDisconnect("tiktok", { canManage: false }), false);
  assert.equal(laneChipCanDisconnect("tiktok", null), false);
});

test("an agent on the agent computer's shared key has nothing of its own to disconnect", () => {
  assert.equal(laneChipCanDisconnect("exa", { canManage: true, source: "workspace" }), false);
  assert.equal(laneChipCanDisconnect("exa", { canManage: true, source: "agent" }), true);
});

test("LINE and Lark keep Disconnect on their own card", () => {
  // LINE's connection is the agent's LINE channel; Lark's removes one layer of two.
  assert.equal(laneChipCanDisconnect("line", { canManage: true }), false);
  assert.equal(laneChipCanDisconnect("lark", { canManage: true }), false);
});

test("the lanes whose disconnect deletes data are the ones that record a deletion job", () => {
  // tiktok-oauth.ts and youtube-data-deletion.ts record a `connection` job on
  // disconnect (docs/data-deletion.md); the confirmation must say so for them only.
  const deleting = CONNECTION_LANES.filter((lane) => lane.disconnectDeletesData).map((lane) => lane.id);
  assert.deepEqual(deleting.sort(), ["tiktok", "youtube"]);
});
