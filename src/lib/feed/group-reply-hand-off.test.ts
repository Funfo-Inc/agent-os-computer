import assert from "node:assert/strict";
import { test } from "node:test";

import {
  groupHandOffLines,
  groupReplyBody,
  groupReplyCandidates,
  groupReplyMayHandOff,
} from "./group-reply-hand-off";

const person = { author_id: "11111111-1111-4111-8111-111111111111", agent_id: null };
const agent = { author_id: null, agent_id: "22222222-2222-4222-8222-222222222222" };

const manager = { slug: "agent-manager-0e2c4c7c", name: "エージェントマネージャー" };
const projects = { slug: "project-manager-0e2c4c7c", name: "プロジェクトマネージャー" };
const browser = { slug: "browser-0e2c4c7c", name: "Browser Ben" };

test("only a turn a person started may hand off", () => {
  assert.equal(groupReplyMayHandOff([person]), true);
  assert.equal(groupReplyMayHandOff([person, person]), true);
  // An agent's group_post, or another agent's hand-off, started the turn.
  assert.equal(groupReplyMayHandOff([agent]), false);
  // An agent's message joined a turn a person started: still the end of the line.
  assert.equal(groupReplyMayHandOff([person, agent]), false);
  // Nothing to vouch for the turn (its messages are gone).
  assert.equal(groupReplyMayHandOff([]), false);
});

test("a reply names the group's agents by slug, by name or by token, never itself", () => {
  const peers = [manager, projects, browser];
  assert.deepEqual(
    groupReplyCandidates("Done. @project-manager-0e2c4c7c please check the file.", manager.slug, peers),
    [projects],
  );
  assert.deepEqual(groupReplyCandidates("@プロジェクトマネージャー, please open it.", manager.slug, peers), [projects]);
  assert.deepEqual(
    groupReplyCandidates(`<@a:${browser.slug}|Browser Ben> then @${projects.slug}`, manager.slug, peers),
    [browser, projects],
  );
  // Its own name wakes nobody.
  assert.deepEqual(groupReplyCandidates(`@${manager.slug} will do it.`, manager.slug, peers), []);
  // An agent that is not in the group is not a peer, whatever the reply says.
  assert.deepEqual(groupReplyCandidates("@browser-0e2c4c7c please look.", manager.slug, [manager, projects]), []);
  assert.deepEqual(groupReplyCandidates("<@a:browser-0e2c4c7c|Browser Ben> please.", manager.slug, [manager, projects]), []);
});

test("only the mentions that start a run are stored as mentions", () => {
  const body = "@プロジェクトマネージャー please check. @Browser Ben may know too.";
  assert.equal(
    groupReplyBody(body, [projects]),
    `<@a:${projects.slug}|プロジェクトマネージャー> please check. @Browser Ben may know too.`,
  );
  assert.equal(groupReplyBody(body, []), body);
});

test("an agent that can bring others in is told who and how, in every locale", () => {
  const en = groupHandOffLines("en", [projects, browser]);
  assert.equal(en.length, 2);
  assert.match(en[0]!, /@project-manager-0e2c4c7c \(プロジェクトマネージャー\), @browser-0e2c4c7c \(Browser Ben\)/);
  assert.match(en[1]!, /write its @slug in your reply/);
  assert.match(en[1]!, /neither is an agent mentioned by the one you bring in/);
  for (const locale of ["ja", "zh-CN"] as const) {
    const lines = groupHandOffLines(locale, [projects]);
    assert.equal(lines.length, 2);
    assert.match(lines[0]!, /@project-manager-0e2c4c7c/);
    assert.match(lines[1]!, /@slug/);
    assert.notEqual(lines[1], en[1], `${locale} has its own text`);
  }
});

test("an agent whose mentions wake nobody is told so, in every locale", () => {
  const alone = groupHandOffLines("en", []);
  assert.equal(alone.length, 1);
  assert.match(alone[0]!, /No other agent is in this group/);
  const inert = groupHandOffLines("en", null);
  assert.equal(inert.length, 1);
  assert.match(inert[0]!, /is not woken and will not answer/);
  for (const locale of ["ja", "zh-CN"] as const) {
    assert.notEqual(groupHandOffLines(locale, [])[0], alone[0], `${locale}: nobody else in the group`);
    assert.notEqual(groupHandOffLines(locale, null)[0], inert[0], `${locale}: end of the line`);
  }
});
