import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

import type { FeedAccess } from "@/lib/api/feed";
import type { FeedChannelRow } from "@/lib/supabase/types";

import type {
  FeedChannelMemberRole,
  FeedChannelView,
} from "./access";

// `access` is marked `server-only`, which throws on import under
// `node --test`. Stub the guard the way the repo's other server-module tests
// do (see session-access.test.ts), then pull the module in dynamically.
const require = createRequire(import.meta.url);
const serverOnlyPath = require.resolve("server-only");
require.cache[serverOnlyPath] = {
  id: serverOnlyPath,
  filename: serverOnlyPath,
  loaded: true,
  exports: {},
  children: [],
  paths: [],
} as unknown as NodeModule;

// Type-only: importing the values statically would run the module before the
// stub above.
async function loadAccess(): Promise<typeof import("./access")> {
  return await import("./access");
}

function access(overrides: Partial<FeedAccess> = {}): FeedAccess {
  return {
    tenantId: "tenant-1",
    tenantSlug: "acme",
    userId: "user-1",
    userEmail: "user@example.com",
    role: "member",
    isAdmin: false,
    ...overrides,
  };
}

function channel(overrides: Partial<FeedChannelRow> = {}): FeedChannelRow {
  return {
    id: "channel-1",
    tenant_id: "tenant-1",
    slug: "leadership",
    name: "leadership",
    purpose: null,
    is_default: false,
    visibility: "members",
    agent_engine: "legacy",
    onboarding_owner_user_id: null,
    last_message_at: null,
    created_by: "creator-1",
    archived_at: null,
    created_at: "2026-08-18T00:00:00Z",
    updated_at: "2026-08-18T00:00:00Z",
    ...overrides,
  };
}

function view(
  channelOverrides: Partial<FeedChannelRow>,
  memberRole: FeedChannelMemberRole | null,
): FeedChannelView {
  return { channel: channel(channelOverrides), memberRole };
}

test("isMembersChannel keys off visibility alone", async () => {
  const { isMembersChannel } = await loadAccess();
  assert.equal(isMembersChannel(channel({ visibility: "members" })), true);
  assert.equal(isMembersChannel(channel({ visibility: "public" })), false);
});

test("manage: creator, agent computer admin, or channel manager — never a plain member", async () => {
  const { canManageFeedChannel } = await loadAccess();
  const admin = access({ role: "admin", isAdmin: true });
  const creator = access({ userId: "creator-1" });
  const manager = access();
  const member = access();

  assert.ok(canManageFeedChannel(admin, view({}, null)), "agent computer admin manages any channel");
  assert.ok(canManageFeedChannel(creator, view({}, "member")), "the creator manages their channel");
  assert.ok(canManageFeedChannel(manager, view({}, "manager")), "a channel manager manages it");
  assert.ok(!canManageFeedChannel(member, view({}, "member")), "a plain member does not");
  assert.ok(
    !canManageFeedChannel(member, view({ visibility: "public" }, null)),
    "a plain member does not manage a public channel either",
  );
});

test("@everyone: owners/admins everywhere; members-channel managers; nobody else", async () => {
  const { canBroadcastInChannel } = await loadAccess();
  const admin = access({ role: "owner", isAdmin: true });
  const manager = access();
  const member = access();

  assert.ok(canBroadcastInChannel(admin, view({ visibility: "public" }, null)));
  assert.ok(canBroadcastInChannel(admin, view({}, "member")), "admin membership role is irrelevant");
  assert.ok(
    canBroadcastInChannel(manager, view({}, "manager")),
    "a members channel's manager addresses its audience",
  );
  assert.ok(!canBroadcastInChannel(member, view({}, "member")), "a plain member cannot");
  assert.ok(
    !canBroadcastInChannel(member, view({ visibility: "public" }, null)),
    "in a public channel non-admins never broadcast — as shipped in phase 1",
  );
});

/** A stand-in for the admin client: every query on `feed_channel_members` answers these rows. */
function membersAdmin(userIds: string[]) {
  const query = {
    select: () => query,
    eq: () => query,
    then: (resolve: (value: { data: { user_id: string }[]; error: null }) => unknown) =>
      resolve({ data: userIds.map((user_id) => ({ user_id })), error: null }),
  };
  return { from: () => query } as unknown as Parameters<
    Awaited<ReturnType<typeof loadAccess>>["personMayAskGroupAgents"]
  >[0];
}

// Being in the group is what lets a person wake its agents: no run access of
// their own is asked for, and nobody outside the group gets in on one.
test("the people of a group may ask its agents; nobody else, and nobody unnamed", async () => {
  const { personMayAskGroupAgents } = await loadAccess();
  const members = membersAdmin(["alice", "bob"]);
  assert.equal(await personMayAskGroupAgents(members, channel({ visibility: "members" }), "bob"), true);
  assert.equal(await personMayAskGroupAgents(members, channel({ visibility: "members" }), "carol"), false);
  assert.equal(await personMayAskGroupAgents(members, channel({ visibility: "members" }), null), false);
  // A public group's people are the whole agent computer.
  assert.equal(await personMayAskGroupAgents(membersAdmin([]), channel({ visibility: "public" }), "carol"), true);
  assert.equal(await personMayAskGroupAgents(membersAdmin([]), channel({ visibility: "public" }), null), false);
  // A personal welcome group answers its one person only.
  const welcome = channel({ visibility: "members", onboarding_owner_user_id: "alice" });
  assert.equal(await personMayAskGroupAgents(members, welcome, "alice"), true);
  assert.equal(await personMayAskGroupAgents(members, welcome, "bob"), false);
});
