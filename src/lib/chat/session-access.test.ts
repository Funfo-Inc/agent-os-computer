import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

import type { SupabaseClient } from "@supabase/supabase-js";

// `session-access` is marked `server-only`, which throws on import under
// `node --test`. Stub the guard the way the repo's other server-module tests
// do, then pull the module in dynamically below.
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

// Type-only: importing the values here would run the module before the stub.
import type {
  getSessionAccess as GetSessionAccess,
  SESSION_ACCESS_DENIED_ERROR as AccessDeniedError,
} from "@/lib/chat/session-access";
import type { Database } from "@/lib/supabase/types";

async function loadSessionAccess(): Promise<{
  getSessionAccess: typeof GetSessionAccess;
  SESSION_ACCESS_DENIED_ERROR: typeof AccessDeniedError;
}> {
  return await import("@/lib/chat/session-access");
}

/**
 * The 403-vs-404 split this asserts is load-bearing for the chat UI, not a
 * cosmetic status choice. Every thread id is a client-minted UUIDv4, so a
 * `?thread=<id>` the caller has no session for is either (a) a thread they
 * were never granted, or (b) a brand-new thread that no one has sent into
 * yet — and the client has no way to tell them apart except by this status.
 * When both answered 404, a pasted link to someone else's thread rendered as
 * a writable draft and every send failed against the API.
 */

type Row = Record<string, unknown> | null;

const AGENT = { id: "agent-1", slug: "gws" };

function fakeAdmin(opts: {
  session?: Row;
  share?: Row;
  sessionError?: string;
  shareError?: string;
  /** Extra tables the surface-session branch reads, by name. */
  rows?: Record<string, Row>;
}) {
  const tables: string[] = [];
  const chainFor = (result: { data: Row; error: { message: string } | null }) => {
    const chain = {
      eq: () => chain,
      in: () => chain,
      order: () => chain,
      limit: () => chain,
      maybeSingle: async () => result,
    };
    return chain;
  };
  const admin = {
    from(table: string) {
      tables.push(table);
      const result =
        table === "chat_sessions"
          ? {
              data: opts.session ?? null,
              error: opts.sessionError ? { message: opts.sessionError } : null,
            }
          : table === "chat_session_shares"
            ? {
                data: opts.share ?? null,
                error: opts.shareError ? { message: opts.shareError } : null,
              }
            : { data: opts.rows?.[table] ?? null, error: null };
      return { select: () => chainFor(result) };
    },
  };
  return {
    admin: admin as unknown as SupabaseClient<Database>,
    tables,
  };
}

const INPUT = { sessionId: "session-1", tenantId: "tenant-1", userId: "me" } as const;

function ownedSession(userId: string | null) {
  return {
    id: "session-1",
    tenant_id: "tenant-1",
    user_id: userId,
    agent_id: AGENT.id,
    title: "Q3 numbers",
    channel_platform: null,
    channel_resource_id: null,
    agents: AGENT,
  };
}

test("the session creator is the owner and routes to their own memory resource", async () => {
  const { getSessionAccess } = await loadSessionAccess();
  const { admin, tables } = fakeAdmin({ session: ownedSession("me") });
  const result = await getSessionAccess(admin, INPUT);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.access.role, "owner");
  assert.equal(result.access.ownerUserId, "me");
  assert.equal(result.access.memoryResourceId, "me");
  // Owners short-circuit before the shares lookup.
  assert.deepEqual(tables, ["chat_sessions"]);
});

test("a member the thread was shared with reads it as a viewer of the OWNER's memory", async () => {
  const { getSessionAccess } = await loadSessionAccess();
  const { admin } = fakeAdmin({
    session: ownedSession("someone-else"),
    share: { user_id: "me" },
  });
  const result = await getSessionAccess(admin, INPUT);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.access.role, "viewer");
  assert.equal(result.access.ownerUserId, "someone-else");
  // A viewer's turns must land in the owner's Mastra thread, not a fork.
  assert.equal(result.access.memoryResourceId, "someone-else");
});

test("a thread in this agent computer that was never shared with the caller is 403, not 404", async () => {
  const { getSessionAccess, SESSION_ACCESS_DENIED_ERROR } = await loadSessionAccess();
  const { admin } = fakeAdmin({ session: ownedSession("someone-else"), share: null });
  const result = await getSessionAccess(admin, INPUT);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.status, 403);
  assert.equal(result.error, SESSION_ACCESS_DENIED_ERROR);
});

test("a session id with no row — absent, or another tenant's — stays 404", async () => {
  const { getSessionAccess } = await loadSessionAccess();
  // The query is tenant-scoped, so a session belonging to a different
  // workspace comes back as no row: existence must not leak across tenants.
  const { admin } = fakeAdmin({ session: null });
  const result = await getSessionAccess(admin, INPUT);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.status, 404);
  assert.equal(result.error, "session not found");
});

test("an ownerless session with no background run behind it is 404 — nothing to resolve", async () => {
  const { getSessionAccess } = await loadSessionAccess();
  const { admin } = fakeAdmin({ session: ownedSession(null) });
  const result = await getSessionAccess(admin, INPUT);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.status, 404);
});

/**
 * A background run's thread has no owner on purpose — it belongs to the feed
 * group / project / task the agent was mentioned in, not to a person. Before
 * this branch existed the transcript was unreadable by EVERYONE, the person
 * who started the run included.
 */
const ARTIFACT_RUN = {
  trigger_kind: "project_artifact",
  metadata: {
    agent_slug: AGENT.slug,
    project_artifact: {
      project_id: "project-1",
      anchor_kind: "page",
      anchor_ref: "notes/plan.md",
    },
  },
};

test("a discussion run's thread is readable by a member of the project it started from", async () => {
  const { getSessionAccess } = await loadSessionAccess();
  const { admin } = fakeAdmin({
    session: ownedSession(null),
    rows: {
      background_agent_runs: ARTIFACT_RUN,
      project_members: { role: "contributor" },
    },
  });
  const result = await getSessionAccess(admin, INPUT);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.access.role, "viewer");
  assert.equal(result.access.ownerUserId, null);
  assert.equal(result.access.runSurface, "project_artifact");
  // The anchor's resource, NOT a user id: a transcript read under the wrong
  // resource comes back empty with no error at all.
  assert.equal(
    result.access.memoryResourceId,
    "project_artifact:project-1:page:notes/plan.md",
  );
});

test("someone outside the project reads that same thread as 404, not as an empty transcript", async () => {
  const { getSessionAccess } = await loadSessionAccess();
  const { admin } = fakeAdmin({
    session: ownedSession(null),
    rows: { background_agent_runs: ARTIFACT_RUN, project_members: null },
  });
  const result = await getSessionAccess(admin, INPUT);
  assert.equal(result.ok, false);
  if (result.ok) return;
  // 404, not 403: a private project's discussion must not confirm it exists.
  assert.equal(result.status, 404);
});

test("a feed run in a public group is readable by any member of the agent computer", async () => {
  const { getSessionAccess } = await loadSessionAccess();
  const { admin, tables } = fakeAdmin({
    session: ownedSession(null),
    rows: {
      background_agent_runs: {
        trigger_kind: "feed_channel",
        metadata: { feed_channel: { channel_id: "channel-1" } },
      },
      feed_channels: { id: "channel-1", visibility: "public" },
    },
  });
  const result = await getSessionAccess(admin, INPUT);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.access.memoryResourceId, "feed_channel:channel-1");
  // A public group's audience is the workspace — no membership row is read.
  assert.equal(tables.includes("feed_channel_members"), false);
});

test("a members-only feed group's run stays 404 for a non-member", async () => {
  const { getSessionAccess } = await loadSessionAccess();
  const { admin } = fakeAdmin({
    session: ownedSession(null),
    rows: {
      background_agent_runs: {
        trigger_kind: "feed_channel",
        metadata: { feed_channel: { channel_id: "channel-1" } },
      },
      feed_channels: { id: "channel-1", visibility: "members" },
      feed_channel_members: null,
    },
  });
  const result = await getSessionAccess(admin, INPUT);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.status, 404);
});

function channelSession(agent: Record<string, unknown>) {
  return {
    ...ownedSession(null),
    channel_platform: "lark",
    channel_resource_id: "lark:ou_123",
    agents: agent,
  };
}

test("a PUBLIC agent's channel mirror is workspace-visible and keyed by the channel resource", async () => {
  const { getSessionAccess } = await loadSessionAccess();
  const { admin, tables } = fakeAdmin({
    session: channelSession({ ...AGENT, run_visibility: "public", owner_user_id: "someone" }),
  });
  const result = await getSessionAccess(admin, INPUT);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.access.role, "viewer");
  assert.equal(result.access.channelPlatform, "lark");
  assert.equal(result.access.memoryResourceId, "lark:ou_123");
  // Public short-circuits: neither the share list nor the grant list is read.
  assert.deepEqual(tables, ["chat_sessions"]);
});

test("a PRIVATE agent's channel mirror is refused to a member with no grant", async () => {
  // The regression this locks: a channel mirror has no `user_id` to compare
  // the caller against, and answering "workspace-visible" on that basis alone
  // opened every private agent's LINE/Lark DMs to every member.
  const { getSessionAccess, SESSION_ACCESS_DENIED_ERROR } = await loadSessionAccess();
  const { admin, tables } = fakeAdmin({
    session: channelSession({ ...AGENT, run_visibility: "private", owner_user_id: "someone-else" }),
    rows: { agent_members: null },
  });
  const result = await getSessionAccess(admin, INPUT);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.status, 403);
  assert.equal(result.error, SESSION_ACCESS_DENIED_ERROR);
  assert.ok(tables.includes("agent_members"), "the explicit grant list must be consulted");
});

test("a PRIVATE agent's channel mirror is readable by its owner", async () => {
  const { getSessionAccess } = await loadSessionAccess();
  const { admin, tables } = fakeAdmin({
    session: channelSession({ ...AGENT, run_visibility: "private", owner_user_id: "me" }),
  });
  const result = await getSessionAccess(admin, INPUT);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.access.memoryResourceId, "lark:ou_123");
  // Owner short-circuits before the grant lookup.
  assert.deepEqual(tables, ["chat_sessions"]);
});

test("a PRIVATE agent's channel mirror is readable by an explicit agent_members grantee", async () => {
  const { getSessionAccess } = await loadSessionAccess();
  const { admin } = fakeAdmin({
    session: channelSession({ ...AGENT, run_visibility: "private", owner_user_id: "someone-else" }),
    rows: { agent_members: { user_id: "me" } },
  });
  const result = await getSessionAccess(admin, INPUT);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.access.role, "viewer");
  assert.equal(result.access.memoryResourceId, "lark:ou_123");
});

test("an ADMINS-tier agent's channel mirror follows the caller's agent computer role", async () => {
  const { getSessionAccess } = await loadSessionAccess();
  const session = channelSession({
    ...AGENT,
    run_visibility: "admins",
    owner_user_id: "someone-else",
  });

  const asMember = await getSessionAccess(
    fakeAdmin({ session, rows: { agent_members: null } }).admin,
    INPUT,
  );
  assert.equal(asMember.ok, false, "an ordinary member must not read it");

  const asAdmin = await getSessionAccess(
    fakeAdmin({ session, rows: { agent_members: null } }).admin,
    { ...INPUT, tenantRole: "admin" },
  );
  assert.equal(asAdmin.ok, true, "an agent computer admin may");
});

// --- "Share chat history": the agent's owner as a read-only reader ---------

const SWITCH_ON_AT = "2026-11-11T09:00:00.000Z";

/** Someone else's chat with an agent the caller ("me") owns. */
function memberChat(over: {
  createdAt?: string;
  sharedAt?: string | null;
  agentOwner?: string | null;
} = {}) {
  return {
    ...ownedSession("someone-else"),
    created_at: over.createdAt ?? "2026-11-11T10:00:00.000Z",
    agents: {
      ...AGENT,
      run_visibility: "public",
      owner_user_id: over.agentOwner === undefined ? "me" : over.agentOwner,
      chat_history_shared_at: over.sharedAt === undefined ? SWITCH_ON_AT : over.sharedAt,
    },
  };
}

test("the agent's owner reads a chat started after Share chat history went on, read-only", async () => {
  const { getSessionAccess } = await loadSessionAccess();
  const { admin } = fakeAdmin({ session: memberChat(), share: null });
  const result = await getSessionAccess(admin, { ...INPUT, allowOwnerHistory: true });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.access.role, "reader");
  // The transcript lives under the person who chatted, not under the reader.
  assert.equal(result.access.ownerUserId, "someone-else");
  assert.equal(result.access.memoryResourceId, "someone-else");
});

test("a path that did not ask for owner history never gets a reader", async () => {
  const { getSessionAccess, SESSION_ACCESS_DENIED_ERROR } = await loadSessionAccess();
  // The same covered chat, asked the way every write path asks (sending a
  // turn, answering an approval, renaming): the owner is refused like anyone.
  for (const input of [INPUT, { ...INPUT, allowOwnerHistory: false as const }]) {
    const { admin } = fakeAdmin({ session: memberChat(), share: null });
    const result = await getSessionAccess(admin, input);
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.status, 403);
    assert.equal(result.error, SESSION_ACCESS_DENIED_ERROR);
  }
});

test("Share chat history is never retroactive, and off means off", async () => {
  const { getSessionAccess } = await loadSessionAccess();
  const cases = [
    // Started a minute before the switch went on: written when nothing said
    // the owner could read it.
    memberChat({ createdAt: "2026-11-11T08:59:00.000Z" }),
    // Switch off.
    memberChat({ sharedAt: null }),
  ];
  for (const session of cases) {
    const { admin } = fakeAdmin({ session, share: null });
    const result = await getSessionAccess(admin, { ...INPUT, allowOwnerHistory: true });
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.status, 403);
  }
});

test("only the agent's owner reads under Share chat history, whatever their role", async () => {
  const { getSessionAccess } = await loadSessionAccess();
  // The caller is an agent computer owner/admin, but someone else owns the
  // agent: the admin role opens no member content.
  for (const tenantRole of ["owner", "admin", "member"] as const) {
    const { admin } = fakeAdmin({ session: memberChat({ agentOwner: "the-real-owner" }), share: null });
    const result = await getSessionAccess(admin, { ...INPUT, tenantRole, allowOwnerHistory: true });
    assert.equal(result.ok, false, `${tenantRole} must not read it`);
  }
  // An agent with no owner has nobody to read for.
  const { admin } = fakeAdmin({ session: memberChat({ agentOwner: null }), share: null });
  const ownerless = await getSessionAccess(admin, { ...INPUT, allowOwnerHistory: true });
  assert.equal(ownerless.ok, false);
});

test("a thread shared with the agent's owner keeps its viewer role", async () => {
  const { getSessionAccess } = await loadSessionAccess();
  // An explicit share is the stronger grant (a viewer may reply); the switch
  // must not downgrade it to read-only.
  const { admin } = fakeAdmin({ session: memberChat(), share: { user_id: "me" } });
  const result = await getSessionAccess(admin, { ...INPUT, allowOwnerHistory: true });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.access.role, "viewer");
});
