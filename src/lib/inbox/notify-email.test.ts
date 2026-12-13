import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

// `notify` is server-only. Stub the guard the same way the repo's probe
// scripts do so the module is importable under `node --test`.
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

// Email is configured here (unlike `notify.test.ts`, which is why this is its
// own file: `serverEnv()` caches per process), so a row that should be mailed
// reaches the stubbed Resend call below.
for (const [key, value] of Object.entries({
  RUNTIME_GATEWAY_SECRET: "test-secret",
  NEXT_PUBLIC_SUPABASE_URL: "https://test.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "test-service-role-key",
  R2_ACCOUNT_ID: "test",
  R2_ACCESS_KEY_ID: "test",
  R2_SECRET_ACCESS_KEY: "test",
  R2_BUCKET: "test",
  OPENAI_API_KEY: "test",
})) {
  process.env[key] ||= value;
}
process.env.RESEND_API_KEY = "re_test";
process.env.RESEND_FROM_EMAIL = "Agent OS <notifications@example.com>";

// Type-only: importing the value here would run the module before the stub.
import type { createInboxNotifications as CreateInboxNotifications } from "./notify";

type Admin = Parameters<typeof CreateInboxNotifications>[0];

/** A Supabase admin that answers the lookups the email fan-out makes. */
function fakeAdmin(lookups: { users: string[] }): Admin {
  const rows = (data: unknown[]) => ({
    select: () => ({ in: async () => ({ data, error: null }) }),
  });
  return {
    from: (table: string) => {
      if (table === "inbox_notifications") return { insert: async () => ({ error: null }) };
      if (table === "tenants") return rows([{ id: "t-1", slug: "acme", name: "Acme" }]);
      return rows([]);
    },
    auth: {
      admin: {
        getUserById: async (userId: string) => {
          lookups.users.push(userId);
          return {
            data: { user: { email: `${userId}@example.com`, user_metadata: { locale: "en" } } },
          };
        },
      },
    },
  } as unknown as Admin;
}

/** Record the mails handed to Resend instead of sending them. */
function stubResend(t: { after: (fn: () => void) => void }): { subject: string; to: string }[] {
  const sent: { subject: string; to: string }[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: unknown, init?: { body?: unknown }) => {
    assert.equal(String(input), "https://api.resend.com/emails");
    const body = JSON.parse(String(init?.body)) as { subject: string; to: string };
    sent.push({ subject: body.subject, to: body.to });
    return new Response("{}", { status: 200 });
  }) as typeof fetch;
  t.after(() => {
    globalThis.fetch = realFetch;
  });
  return sent;
}

/** The fan-out runs after the insert returns; give it time to finish. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

test("a Project chat notification is not emailed", async (t) => {
  const { createInboxNotifications } = await import("./notify");
  const sent = stubResend(t);
  const lookups = { users: [] as string[] };

  const { error } = await createInboxNotifications(fakeAdmin(lookups), [
    {
      tenant_id: "t-1",
      user_id: "u-1",
      kind: "project_comment_created",
      payload: { projectName: "Launch", agentName: "Cody", answered: true, preview: "Done." },
    },
    {
      tenant_id: "t-1",
      user_id: "u-2",
      kind: "project_comment_created",
      payload: { projectName: "Launch", agentName: "Cody", mentioned: true, preview: "Done." },
    },
  ]);
  await settle();

  assert.equal(error, null);
  assert.deepEqual(sent, []);
  // Nothing to send, so nobody's address is looked up either.
  assert.deepEqual(lookups.users, []);
});

test("an agent's question is not emailed", async (t) => {
  const { createInboxNotifications } = await import("./notify");
  const sent = stubResend(t);
  const lookups = { users: [] as string[] };

  const { error } = await createInboxNotifications(fakeAdmin(lookups), {
    tenant_id: "t-1",
    user_id: "u-1",
    kind: "agent_question",
    payload: { questionId: "q-1", agentName: "Cody", preview: "Which account should I use?" },
  });
  await settle();

  assert.equal(error, null);
  assert.deepEqual(sent, []);
  assert.deepEqual(lookups.users, []);
});

test("in a mixed batch only the other kinds are emailed", async (t) => {
  const { createInboxNotifications } = await import("./notify");
  const sent = stubResend(t);

  const { error } = await createInboxNotifications(fakeAdmin({ users: [] }), [
    {
      tenant_id: "t-1",
      user_id: "u-1",
      kind: "project_comment_created",
      payload: { projectName: "Launch", agentName: "Cody", answered: true, preview: "Done." },
    },
    {
      tenant_id: "t-1",
      user_id: "u-1",
      kind: "agent_question",
      payload: { questionId: "q-1", agentName: "Cody", preview: "Which account should I use?" },
    },
    {
      tenant_id: "t-1",
      user_id: "u-2",
      kind: "feed_message_created",
      payload: { channelName: "launch", agentName: "Cody", mentioned: true, preview: "Done." },
    },
  ]);
  await settle();

  assert.equal(error, null);
  assert.deepEqual(sent, [{ subject: "Cody mentioned you in #launch", to: "u-2@example.com" }]);
});

/** `fakeAdmin`, plus an answer for the count the daily ceiling reads. */
function fakeAdminCounting(emailedToday: number): Admin {
  const base = fakeAdmin({ users: [] }) as unknown as { from: (table: string) => unknown; auth: unknown };
  const counted = { count: emailedToday, error: null };
  const chain: Record<string, unknown> = {
    eq: () => chain,
    gt: () => chain,
    not: () => chain,
    then: (resolve: (value: unknown) => unknown) => Promise.resolve(counted).then(resolve),
  };
  return {
    auth: base.auth,
    from: (table: string) =>
      table === "inbox_notifications"
        ? { insert: async () => ({ error: null }), select: () => chain }
        : base.from(table),
  } as unknown as Admin;
}

test("past the day's ceiling the inbox row is written and the mail is skipped", async (t) => {
  const { createInboxNotifications } = await import("./notify");
  const { NOTIFICATION_EMAILS_PER_DAY } = await import("../platform-ceilings");
  const sent = stubResend(t);
  const row = {
    tenant_id: "t-1",
    user_id: "u-2",
    kind: "feed_message_created",
    payload: { channelName: "general", authorName: "Cody", preview: "Report is ready." },
  };

  // Under the ceiling: mailed as before.
  const under = await createInboxNotifications(fakeAdminCounting(NOTIFICATION_EMAILS_PER_DAY), [row]);
  assert.equal(under.error, null);
  await settle();
  assert.equal(sent.length, 1);

  // Over it: the insert still succeeds, nothing is mailed.
  sent.length = 0;
  const over = await createInboxNotifications(fakeAdminCounting(NOTIFICATION_EMAILS_PER_DAY + 1), [row]);
  assert.equal(over.error, null);
  await settle();
  assert.deepEqual(sent, []);
});
