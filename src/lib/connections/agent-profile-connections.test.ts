import assert from "node:assert/strict";
import { test } from "node:test";

import { dictionaries } from "@/lib/i18n/dictionary";

import {
  PROFILE_CONNECTION_LABEL,
  profileBadge,
  profileConnectOffered,
  profileConnectionDot,
  profileConnectionState,
  profileDescription,
} from "./agent-profile-connections";

test("an account reads as the chips read it once its status has answered", () => {
  assert.equal(profileConnectionState("loaded", "done"), "connected");
  assert.equal(profileConnectionState("loaded", "pending"), "not_connected");
  assert.equal(profileConnectionState("loaded", "error"), "attention");
});

test("an account that cannot be read is named as unavailable, never left out as if connected", () => {
  // The read failed: a sign-in kept on a sleeping agent computer, or no access.
  assert.equal(profileConnectionState("failed", null), "unavailable");
  // It answered, and cannot say.
  assert.equal(profileConnectionState("loaded", "unknown"), "unavailable");
  assert.equal(profileConnectionState("loaded", null), "unavailable");
  // A failed read never shows an older answer as current.
  assert.equal(profileConnectionState("failed", "done"), "unavailable");
});

test("while the status is on its way the account says so", () => {
  assert.equal(profileConnectionState("loading", null), "checking");
  assert.equal(profileConnectionState("loading", "done"), "checking");
});

test("the dot is green for connected, orange for what needs someone, and absent while nothing is known", () => {
  assert.equal(profileConnectionDot("connected"), "connected");
  assert.equal(profileConnectionDot("not_connected"), "needs");
  assert.equal(profileConnectionDot("attention"), "needs");
  assert.equal(profileConnectionDot("checking"), null);
  assert.equal(profileConnectionDot("unavailable"), null);
});

test("every line the card can show is translated", () => {
  for (const key of [...Object.values(PROFILE_CONNECTION_LABEL), "Connections"]) {
    assert.ok(key in dictionaries.ja, `ja: ${key}`);
    assert.ok(key in dictionaries["zh-CN"], `zh-CN: ${key}`);
  }
});

test("the description is the agent's own text, tidied, from the first source that has any", () => {
  assert.equal(profileDescription("  Reads Gmail.\r\n\r\n\r\n\r\nBooks meetings.  "), "Reads Gmail.\n\nBooks meetings.");
  assert.equal(profileDescription(null, "   ", "From the group's list"), "From the group's list");
  assert.equal(profileDescription(undefined, ""), null);
});

test("the badge shows the account that needs someone, with its dot, before any connected one", () => {
  assert.deepEqual(
    profileBadge([
      { key: "lane:lark", state: "connected" },
      { key: "lane:gws", state: "not_connected" },
      { key: "lane:github", state: "attention" },
    ]),
    { key: "lane:gws", tone: "needs" },
  );
});

test("with every account connected the badge is the first one's logo, with no dot", () => {
  assert.deepEqual(
    profileBadge([
      { key: "lane:gws", state: "connected" },
      { key: "lane:lark", state: "connected" },
    ]),
    { key: "lane:gws", tone: "connected" },
  );
  // One that cannot be read does not hide one that is connected.
  assert.deepEqual(
    profileBadge([
      { key: "lane:lark", state: "unavailable" },
      { key: "lane:gws", state: "connected" },
    ]),
    { key: "lane:gws", tone: "connected" },
  );
});

test("the badge waits for every account, so it never swaps logos as answers arrive", () => {
  assert.equal(
    profileBadge([
      { key: "lane:gws", state: "connected" },
      { key: "lane:lark", state: "checking" },
    ]),
    null,
  );
  assert.equal(profileBadge([{ key: "lane:gws", state: "checking" }]), null);
});

test("an account nobody could read is shown as unknown, never as connected", () => {
  assert.deepEqual(profileBadge([{ key: "lane:lark", state: "unavailable" }]), {
    key: "lane:lark",
    tone: "unknown",
  });
});

test("an agent that works with no account has no badge", () => {
  assert.equal(profileBadge([]), null);
});

// The Connect button asks the agent for its connect card in the conversation.
// It is offered only when every step after the press can happen.
test("Connect is offered for an account that needs someone, to a viewer who can finish the card, where the conversation can ask", () => {
  const ready = { asksWithCard: true, canManage: true, canAsk: true };
  assert.equal(profileConnectOffered({ state: "not_connected", ...ready }), true);
  assert.equal(profileConnectOffered({ state: "attention", ...ready }), true, "a broken connection is reconnected with the same card");
  for (const state of ["connected", "checking", "unavailable"] as const) {
    assert.equal(profileConnectOffered({ state, ...ready }), false, state);
  }
});

test("Connect is left out when the press would lead nowhere", () => {
  const needs = { state: "not_connected" as const, asksWithCard: true, canManage: true, canAsk: true };
  // A tool server has no card: the agent could only point at its Connections tab.
  assert.equal(profileConnectOffered({ ...needs, asksWithCard: false }), false);
  // Someone who can't manage the agent's connections would get a reply that says who can.
  assert.equal(profileConnectOffered({ ...needs, canManage: false }), false);
  // A project discussion or a ticket draws no connect card, and an agent outside the group can't be mentioned.
  assert.equal(profileConnectOffered({ ...needs, canAsk: false }), false);
});
