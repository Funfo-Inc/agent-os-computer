import assert from "node:assert/strict";
import { test } from "node:test";

import {
  GROUP_POST_GRANT_IDS,
  GROUP_READ_GRANT_IDS,
  agentReachesGroup,
  agentMayBeAddedBy,
  agentMayJoinGroup,
  holdsGrant,
  type AgentGroupAccessInput,
} from "./agent-groups";

const PUBLIC = { id: "g-public", visibility: "public" };
const PRIVATE = { id: "g-private", visibility: "members" };

function input(overrides: Partial<AgentGroupAccessInput> = {}): AgentGroupAccessInput {
  return {
    agentIsPublic: true,
    agentGroupIds: new Set(),
    manualGrant: false,
    actingUserGroupIds: new Set(),
    ...overrides,
  };
}

test("groups are human-only: an agent nobody added reaches none of them", () => {
  assert.equal(agentReachesGroup(PUBLIC, input()), false);
  assert.equal(agentReachesGroup(PRIVATE, input()), false);
});

test("being added to a public group is the grant", () => {
  assert.equal(agentReachesGroup(PUBLIC, input({ agentGroupIds: new Set([PUBLIC.id]) })), true);
});

test("a manual tool grant still reaches every public group, but no members-only one", () => {
  const granted = input({ manualGrant: true, actingUserGroupIds: new Set([PRIVATE.id]) });
  assert.equal(agentReachesGroup(PUBLIC, granted), true);
  assert.equal(agentReachesGroup(PRIVATE, granted), false);
});

// A private agent's membership counts only where the caller verified it
// (`privateGroupIds`): a row for one added before it was made private, or by
// a path that skipped the check, is inert.
test("a non-public agent's memberships never count", () => {
  const privateAgent = input({
    agentIsPublic: false,
    agentGroupIds: new Set([PUBLIC.id, PRIVATE.id]),
    actingUserGroupIds: new Set([PRIVATE.id]),
  });
  assert.equal(agentReachesGroup(PUBLIC, privateAgent), false);
  assert.equal(agentReachesGroup(PRIVATE, privateAgent), false);
});

// Anyone in the agent computer can talk to a public agent, so in a
// members-only group the person behind the call has to be in the group too.
test("a members-only group needs the acting person in the group as well", () => {
  const added = { agentGroupIds: new Set([PRIVATE.id]) };
  assert.equal(agentReachesGroup(PRIVATE, input(added)), false, "no person behind the call");
  assert.equal(
    agentReachesGroup(PRIVATE, input({ ...added, actingUserGroupIds: new Set(["elsewhere"]) })),
    false,
    "a person who is not in this group",
  );
  assert.equal(
    agentReachesGroup(PRIVATE, input({ ...added, actingUserGroupIds: new Set([PRIVATE.id]) })),
    true,
  );
});

test("an unknown visibility reads as restrictive, not public", () => {
  const odd = { id: "g-odd", visibility: "invite" };
  assert.equal(agentReachesGroup(odd, input({ manualGrant: true })), false);
});

test("manual grants match both the renamed and the pre-rename tool ids", () => {
  assert.equal(holdsGrant(["feed_read"], GROUP_READ_GRANT_IDS), true);
  assert.equal(holdsGrant(["group_read"], GROUP_READ_GRANT_IDS), true);
  assert.equal(holdsGrant(["feed_post"], GROUP_POST_GRANT_IDS), true);
  assert.equal(holdsGrant(["group_read"], GROUP_POST_GRANT_IDS), false);
  assert.equal(holdsGrant(null, GROUP_POST_GRANT_IDS), false);
});

const PRIVATE_AGENT = { status: "active", run_visibility: "private", owner_user_id: "alice" };

test("a private agent can join its owner's personal group without a redundant grant", () => {
  const agent = PRIVATE_AGENT;
  assert.equal(agentMayJoinGroup({ visibility: "members", humanUserIds: ["alice"], agent }), true);
  assert.equal(agentMayJoinGroup({ visibility: "public", humanUserIds: ["alice"], agent }), false);
  assert.equal(agentMayJoinGroup({ visibility: "members", humanUserIds: [], agent }), false);
});

// The owner put it in the group: being in the group is the grant, so nobody
// there needs run access of their own.
test("a private agent counts in a members-only group while its owner is in it", () => {
  const audience = { visibility: "members", humanUserIds: ["alice", "bob", "carol"], agent: PRIVATE_AGENT };
  assert.equal(agentMayJoinGroup(audience), true, "nobody else holds a grant");
  assert.equal(agentMayJoinGroup({ ...audience, runUserIds: ["bob"] }), true);
  assert.equal(agentMayJoinGroup({ ...audience, visibility: "public" }), false, "a public group still needs a public agent");
  assert.equal(agentMayJoinGroup({ ...audience, agent: { ...PRIVATE_AGENT, status: "deleted" } }), false);
  assert.equal(agentMayJoinGroup({ ...audience, agent: { ...PRIVATE_AGENT, owner_user_id: null } }), false);
  assert.equal(
    agentMayJoinGroup({ ...audience, agent: { ...PRIVATE_AGENT, run_visibility: "admins" } }),
    false,
    "an admins-only agent is not a private agent",
  );
});

// Nothing removes a person's row from a group when they leave the agent
// computer, so a stale row must not keep their private agent answering.
test("an owner who left the agent computer no longer counts as in the group", () => {
  const audience = { visibility: "members", humanUserIds: ["alice", "bob"], agent: PRIVATE_AGENT };
  assert.equal(agentMayJoinGroup({ ...audience, ownerIsMember: true }), true);
  assert.equal(agentMayJoinGroup({ ...audience, ownerIsMember: false }), false);
  assert.equal(
    agentMayBeAddedBy({ ...audience, ownerIsMember: false, addedByUserId: "bob" }),
    false,
    "and nobody else may add it in their place",
  );
});

test("without its owner in the group, every human needs run access, and revocation fails closed", () => {
  const audience = { visibility: "members", humanUserIds: ["bob", "carol"], agent: PRIVATE_AGENT };
  assert.equal(agentMayJoinGroup(audience), false, "the owner left: the row stops counting");
  assert.equal(agentMayJoinGroup({ ...audience, runUserIds: ["bob"] }), false);
  assert.equal(agentMayJoinGroup({ ...audience, runUserIds: ["bob", "carol"] }), true);
  assert.equal(agentMayJoinGroup({ ...audience, runUserIds: ["carol"] }), false);
  assert.equal(agentMayJoinGroup({ ...audience, agent: { ...PRIVATE_AGENT, status: "deleted" }, runUserIds: ["bob", "carol"] }), false);
  assert.equal(agentMayJoinGroup({ ...audience, agent: { ...PRIVATE_AGENT, owner_user_id: null }, runUserIds: ["bob", "carol"] }), false);
  assert.equal(agentMayJoinGroup({ ...audience, agent: { ...PRIVATE_AGENT, run_visibility: "admins" }, runUserIds: ["bob", "carol"] }), false);
});

// Adding a private agent lets everyone in the group use it there, so only
// its owner may add one the group could not already run.
test("a private agent is its owner's to add", () => {
  const audience = { visibility: "members", humanUserIds: ["alice", "bob", "carol"], agent: PRIVATE_AGENT };
  assert.equal(agentMayBeAddedBy({ ...audience, addedByUserId: "alice" }), true, "the owner adds it as it is");
  assert.equal(agentMayBeAddedBy({ ...audience, addedByUserId: "bob" }), false, "a group admin who is not the owner");
  assert.equal(agentMayBeAddedBy({ ...audience, runUserIds: ["bob"], addedByUserId: "bob" }), false, "carol could not run it");
  assert.equal(agentMayBeAddedBy({ ...audience, addedByUserId: null }), false, "nobody is adding it");
  assert.equal(
    agentMayBeAddedBy({ ...audience, runUserIds: ["bob", "carol"], addedByUserId: "bob" }),
    true,
    "everyone could already run it, so anyone may add it",
  );
});

test("the owner cannot add a private agent to a group they are not in, or to a public one", () => {
  const elsewhere = { visibility: "members", humanUserIds: ["bob", "carol"], agent: PRIVATE_AGENT, addedByUserId: "alice" };
  assert.equal(agentMayBeAddedBy(elsewhere), false);
  assert.equal(agentMayBeAddedBy({ ...elsewhere, runUserIds: ["bob", "carol"] }), true, "unless everyone there can run it");
  assert.equal(agentMayBeAddedBy({ ...elsewhere, visibility: "public", humanUserIds: [] }), false);
});

test("anyone may add an agent shared with everyone, to either kind of group", () => {
  const agent = { status: "active", run_visibility: "public", owner_user_id: "alice" };
  assert.equal(agentMayBeAddedBy({ visibility: "public", humanUserIds: [], agent, addedByUserId: "bob" }), true);
  assert.equal(agentMayBeAddedBy({ visibility: "members", humanUserIds: ["bob"], agent, addedByUserId: "bob" }), true);
  assert.equal(
    agentMayBeAddedBy({ visibility: "members", humanUserIds: ["bob"], agent: { ...agent, status: "deleted" }, addedByUserId: "bob" }),
    false,
  );
});

test("verified private membership still needs the acting human and cannot grant a public group", () => {
  const member = input({ agentIsPublic: false, agentGroupIds: new Set([PRIVATE.id, PUBLIC.id]), privateGroupIds: new Set([PRIVATE.id, PUBLIC.id]) });
  assert.equal(agentReachesGroup(PRIVATE, member), false);
  assert.equal(agentReachesGroup(PRIVATE, { ...member, actingUserGroupIds: new Set([PRIVATE.id]) }), true);
  assert.equal(agentReachesGroup(PRIVATE, { ...member, privateGroupIds: new Set(), actingUserGroupIds: new Set([PRIVATE.id]) }), false);
  assert.equal(agentReachesGroup(PUBLIC, { ...member, actingUserGroupIds: new Set([PUBLIC.id]) }), false);
});
