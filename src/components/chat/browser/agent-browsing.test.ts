import assert from "node:assert/strict";
import { test } from "node:test";

import {
  AGENT_BROWSING_EVENT,
  agentBrowserTabOnScreen,
  announceAgentBrowsing,
  registerAgentBrowserTab,
  subscribeAgentBrowserTabs,
} from "./agent-browsing";

// The chat's transcript, its cards and the Browser tab beside it talk through the window.
const page = new EventTarget();
(globalThis as { window?: unknown }).window = page;

test("the Browser tab is told once for each thing announced, however often the transcript is drawn", () => {
  let shown = 0;
  const count = () => (shown += 1);
  page.addEventListener(AGENT_BROWSING_EVENT, count);
  assert.equal(announceAgentBrowsing("u1"), true);
  assert.equal(announceAgentBrowsing("u1"), false, "the same reply again");
  // The agent asking for the person's hands in that reply is said once more.
  assert.equal(announceAgentBrowsing("takeover:call-1"), true);
  assert.equal(announceAgentBrowsing("takeover:call-1"), false);
  assert.equal(shown, 2);
  page.removeEventListener(AGENT_BROWSING_EVENT, count);
});

test("a card asks whether the agent's Browser tab can be seen beside the chat", () => {
  assert.equal(agentBrowserTabOnScreen("ada"), false, "no tab for Ada at all");
  // A narrow window: Ada's Files card beside the chat is in the page, hidden.
  let wide = false;
  const leave = registerAgentBrowserTab("ada", () => wide);
  assert.equal(agentBrowserTabOnScreen("ada"), false);
  wide = true;
  assert.equal(agentBrowserTabOnScreen("ada"), true);
  assert.equal(agentBrowserTabOnScreen("cody"), false, "another agent's tab is not this one");
  leave();
  assert.equal(agentBrowserTabOnScreen("ada"), false);
});

test("a card hears when a Browser tab comes and goes, and when the window changes size", () => {
  let told = 0;
  const stop = subscribeAgentBrowserTabs(() => (told += 1));
  const leave = registerAgentBrowserTab("ben", () => true);
  page.dispatchEvent(new Event("resize"));
  leave();
  stop();
  registerAgentBrowserTab("ben", () => true)();
  page.dispatchEvent(new Event("resize"));
  assert.equal(told, 3);
});
