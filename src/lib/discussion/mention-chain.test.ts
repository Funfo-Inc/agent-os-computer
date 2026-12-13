import assert from "node:assert/strict";
import test from "node:test";

import {
  canDispatchFromDepth,
  MAX_AGENT_MENTION_HOPS,
  MAX_LISTED_PEERS,
  mentionAuthor,
  mentionDepthOf,
  peerMentionLines,
} from "./mention-chain";

test("mentionDepthOf tolerates every shape metadata takes", () => {
  assert.equal(mentionDepthOf(undefined), 0);
  assert.equal(mentionDepthOf(null), 0);
  assert.equal(mentionDepthOf(1), 1);
  assert.equal(mentionDepthOf("2"), 2);
  assert.equal(mentionDepthOf(1.7), 1);
  assert.equal(mentionDepthOf(-3), 0);
  assert.equal(mentionDepthOf("banana"), 0);
  assert.equal(mentionDepthOf({}), 0);
});

test("a person's mention may wake peers; the run it wakes may not", () => {
  assert.equal(MAX_AGENT_MENTION_HOPS, 1);
  assert.equal(canDispatchFromDepth(0), true);
  assert.equal(canDispatchFromDepth(1), false);
  assert.equal(canDispatchFromDepth(5), false);
});

test("mentionAuthor is a person only when a human typed the mention", () => {
  assert.equal(mentionAuthor({}), "person");
  assert.equal(mentionAuthor({ mentionDepth: 0 }), "person");
  // A reply hand-off, and an agent's group post (which never chains, so its
  // depth stays 0), are both an agent's words.
  assert.equal(mentionAuthor({ mentionDepth: 1 }), "agent");
  assert.equal(mentionAuthor({ writtenByAgent: true }), "agent");
  assert.equal(mentionAuthor({ writtenByAgent: true, mentionDepth: 0 }), "agent");
});

test("peerMentionLines lists handles as plain @slug with the name alongside", () => {
  const lines = peerMentionLines("en", [
    { slug: "screenshot-bob", name: "スクリーンショット Bob" },
    { slug: "digest", name: "digest" },
    { slug: "pm", name: "  " },
  ]);
  assert.equal(lines.length, 2);
  assert.equal(
    lines[0],
    "Other agents in this project: @screenshot-bob (スクリーンショット Bob), @digest, @pm.",
  );
  assert.match(lines[1], /write its @slug in your reply as plain text/);
});

test("peerMentionLines is empty with nobody to bring in, and caps a long roster", () => {
  assert.deepEqual(peerMentionLines("en", []), []);
  const roster = Array.from({ length: MAX_LISTED_PEERS + 5 }, (_, i) => ({
    slug: `agent-${i}`,
    name: `Agent ${i}`,
  }));
  const [listed] = peerMentionLines("en", roster);
  assert.equal((listed.match(/@agent-/g) ?? []).length, MAX_LISTED_PEERS);
});

test("peerMentionLines is localized", () => {
  const [ja] = peerMentionLines("ja", [{ slug: "digest", name: "Digest" }]);
  assert.match(ja, /@digest \(Digest\)/);
  assert.notEqual(ja, peerMentionLines("en", [{ slug: "digest", name: "Digest" }])[0]);
});
