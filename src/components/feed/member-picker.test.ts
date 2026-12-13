import assert from "node:assert/strict";
import { test } from "node:test";

import type { FeedMentionables } from "@/components/shell/types";

import { feedAgentCandidates, feedMemberCandidates, matchesMemberQuery, personalGroupAgentCandidates } from "./member-picker";

function directory(overrides: Partial<FeedMentionables> = {}): FeedMentionables {
  return {
    people: [
      {
        userId: "user-1",
        name: "Wei",
        email: "wei@example.com",
        avatarUrl: null,
        role: "owner",
      },
      { userId: "user-2", name: null, email: "ken@example.com", avatarUrl: null, role: "member" },
    ],
    agents: [
      { agentId: "a1", slug: "planner", name: "Project Manager", description: "Runs boards", role: "worker" },
    ],
    ...overrides,
  };
}

// People and agents are separate choices: adding a person never adds their agents.
test("only people are offered — agents are never candidates", async () => {
  const candidates = feedMemberCandidates(directory(), new Set());
  assert.deepEqual(
    candidates.map((candidate) => candidate.key),
    ["u:user-1", "u:user-2"],
  );
});

test("a person with no name falls back to their email", async () => {
  const candidates = feedMemberCandidates(directory(), new Set());
  assert.equal(candidates[0]?.label, "Wei");
  assert.equal(candidates[0]?.hint, "wei@example.com");
  // No name — the email becomes the label, so it must not also be the hint.
  assert.equal(candidates[1]?.label, "ken@example.com");
  assert.equal(candidates[1]?.hint, null);
});

test("whoever is already on the roster is not offered again", async () => {
  const candidates = feedMemberCandidates(directory(), new Set(["u:user-1"]));
  assert.deepEqual(
    candidates.map((candidate) => candidate.key),
    ["u:user-2"],
  );
});

test("search matches the name or the hint, case-insensitively", async () => {
  const [wei, ken] = feedMemberCandidates(directory(), new Set());
  assert.equal(matchesMemberQuery(wei!, "WEI"), true);
  // Matched on the hint (email), not the label.
  assert.equal(matchesMemberQuery(wei!, "example.com"), true);
  assert.equal(matchesMemberQuery(ken!, "wei"), false);
});

// A blank box must show the whole directory rather than nothing — the picker
// opens empty and the list is what tells you who exists.
test("an empty or whitespace query matches everyone", async () => {
  const candidates = feedMemberCandidates(directory(), new Set());
  assert.equal(candidates.every((candidate) => matchesMemberQuery(candidate, "")), true);
  assert.equal(candidates.every((candidate) => matchesMemberQuery(candidate, "   ")), true);
});

test("members-only groups can choose private agents for the server's audience check", () => {
  const base = directory().agents[0];
  const agents: NonNullable<FeedMentionables["groupAgents"]> = [
    { ...base, slug: "private", runVisibility: "private", ownerUserId: "user-1", runUserIds: ["user-2"] },
    { ...base, slug: "public", runVisibility: "public" },
  ];
  assert.deepEqual(feedAgentCandidates(agents, new Set(), "members").map((agent) => agent.key), ["a:private", "a:public"]);
  assert.deepEqual(feedAgentCandidates(agents, new Set(), "public").map((agent) => agent.key), ["a:public"]);
  assert.deepEqual(feedAgentCandidates(agents, new Set(["a:private"]), "members").map((agent) => agent.key), ["a:public"]);
});

test("a creator-only group offers public, owned, and explicitly shared private agents", () => {
  const base = directory().agents[0];
  const mentionables = directory({
    callerUserId: "user-1",
    groupAgents: [
      { ...base, slug: "public", runVisibility: "public" },
      { ...base, slug: "owned", runVisibility: "private", ownerUserId: "user-1" },
      { ...base, slug: "shared", runVisibility: "private", ownerUserId: "user-2", runUserIds: ["user-1"] },
      // Being an agent-computer admin is not an audience grant for groups.
      { ...base, slug: "unshared", runVisibility: "private", ownerUserId: "user-2" },
      { ...base, slug: "admins", runVisibility: "admins", ownerUserId: "user-1" },
      { ...base, slug: "ownerless", runVisibility: "private", ownerUserId: null, runUserIds: ["user-1"] },
    ],
  });
  assert.deepEqual(personalGroupAgentCandidates(mentionables, new Set()).map((agent) => agent.key), [
    "a:public", "a:owned", "a:shared",
  ]);
  assert.deepEqual(personalGroupAgentCandidates(mentionables, new Set(["a:owned"])).map((agent) => agent.key), [
    "a:public", "a:shared",
  ]);
});

test("a creator-only group waits for the caller and uses only the group agent directory", () => {
  assert.deepEqual(personalGroupAgentCandidates(directory(), new Set()), []);
  assert.deepEqual(personalGroupAgentCandidates(directory({ callerUserId: "user-1" }), new Set()), []);
  // Pre-metadata group directories only contained public agents.
  const legacy = directory({ callerUserId: "user-1", groupAgents: directory().agents });
  assert.deepEqual(personalGroupAgentCandidates(legacy, new Set()).map((agent) => agent.key), ["a:planner"]);
});
