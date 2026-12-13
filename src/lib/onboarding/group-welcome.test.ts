import assert from "node:assert/strict";
import { bannedWords } from "../naming/hosting-names";
import { test } from "node:test";
import type { Locale } from "../i18n/locales";
import { parseMentions } from "../projects/mentions";
import { database, initial } from "./__fixtures__/database";
import {
  ensureGroupWelcome,
  ensureProjectManagerHello,
  GROUP_HELLO_KEY,
  GROUP_WELCOME_KEY,
  groupHelloBody,
  groupWelcomeBody,
  LEGACY_GROUP_WELCOME_COPY,
  legacyGroupWelcomeBodies,
  upgradeManagedGroupWelcome,
  welcomeGreetingName,
} from "./group-welcome";

const LOCALES = ["en", "ja", "zh-CN"] as const;
const managers = {
  agentManagerSlug: "agent-manager-1a2b3c4d",
  projectManagerSlug: "project-manager-1a2b3c4d",
};
const others = {
  agentManagerSlug: "assistant-9f8e7d6c",
  projectManagerSlug: "project-manager-9f8e7d6c",
};

function fixture(locale: Locale = "en") {
  const state = {
    ...initial(),
    locale,
    setup_state: "pending" as const,
    project_id: null,
    table_id: null,
    office_agent_slug: null,
  };
  const db = database(state);
  const input = {
    tenantId: state.tenant_id,
    channelId: state.channel_id!,
    agentId: "agent-manager-id",
    projectManagerAgentId: "project-manager-id",
    locale,
    managers,
    memberName: "Wei",
  };
  const admin = db.admin as unknown as Parameters<typeof ensureGroupWelcome>[0];
  const byKey = (key: string) =>
    db.tables.feed_messages.find((message) => message.onboarding_key === key);
  return {
    db,
    input,
    welcome: () => byKey(GROUP_WELCOME_KEY)!,
    hello: () => byKey(GROUP_HELLO_KEY),
    ensure: () => ensureGroupWelcome(admin, input),
    ensureHello: () => ensureProjectManagerHello(admin, input),
    upgrade: () => upgradeManagedGroupWelcome(admin, input),
  };
}

const later = (iso: string, ms = 1000) => new Date(Date.parse(iso) + ms).toISOString();

test("repeated and overlapping seeds post one welcome and one hello without advancing the tour", async () => {
  const f = fixture();
  const before = f.db.row();
  await Promise.all([f.ensure(), f.ensure(), f.ensure()]);
  await f.ensure();

  assert.equal(f.db.tables.feed_messages.length, 2);
  const welcome = f.welcome();
  const hello = f.hello()!;
  for (const message of [welcome, hello]) {
    assert.equal(message.author_id, null);
    assert.equal(message.parent_id, null);
    assert.equal(message.tenant_id, f.input.tenantId);
    assert.equal(message.channel_id, f.input.channelId);
    assert.deepEqual(message.resource_refs, []);
  }
  assert.equal(welcome.agent_id, f.input.agentId);
  assert.equal(hello.agent_id, f.input.projectManagerAgentId);
  // The hello reads as the reply: one second after the welcome, however late.
  assert.equal(hello.created_at, later(String(welcome.created_at)));
  assert.equal(f.db.tables.feed_channels[0]!.last_message_at, hello.created_at);
  assert.deepEqual(f.db.row(), before);
  assert.equal(f.db.tables.background_agent_runs.length, 0);
  assert.equal(f.db.tables.drive_objects.length, 0);
});

test("retry preserves an edited welcome and its original time while repairing an interrupted activity update", async () => {
  const f = fixture();
  await f.ensure();
  const originalTime = "2026-09-24T00:00:00.000Z";
  Object.assign(f.welcome(), { body: "My edited introduction", created_at: originalTime });
  f.hello()!.created_at = later(originalTime);
  f.db.tables.feed_channels[0]!.last_message_at = null;

  await f.ensure();

  assert.equal(f.db.tables.feed_messages.length, 2);
  assert.equal(f.welcome().body, "My edited introduction");
  assert.equal(f.welcome().created_at, originalTime);
  assert.equal(f.db.tables.feed_channels[0]!.last_message_at, later(originalTime));
});

test("welcome activity never rewinds a newer conversation timestamp", async () => {
  const originalTime = "2026-09-24T00:00:00.000Z";
  const helloTime = later(originalTime);
  for (const previous of [
    null,
    "2026-09-23T00:00:00.000Z",
    helloTime,
    "2026-09-25T00:00:00.000Z",
  ]) {
    const f = fixture();
    await f.ensure();
    f.welcome().created_at = originalTime;
    f.hello()!.created_at = helloTime;
    f.db.tables.feed_channels[0]!.last_message_at = previous;

    await f.ensure();

    assert.equal(
      f.db.tables.feed_channels[0]!.last_message_at,
      previous && previous > helloTime ? previous : helloTime,
    );
  }
});

test("the hello joins a group that has moved on without reordering it, and never twice", async () => {
  const f = fixture("ja");
  const welcomeTime = "2026-09-25T00:00:00.000Z";
  const activity = "2026-09-27T09:00:00.000Z";
  f.db.tables.feed_messages.push({
    id: "old-welcome",
    tenant_id: f.input.tenantId,
    channel_id: f.input.channelId,
    agent_id: f.input.agentId,
    author_id: null,
    parent_id: null,
    onboarding_key: GROUP_WELCOME_KEY,
    body: "My edited introduction",
    resource_refs: [],
    created_at: welcomeTime,
  });
  f.db.tables.feed_channels[0]!.last_message_at = activity;

  assert.equal(await f.ensureHello(), true);
  assert.equal(await f.ensureHello(), false);

  assert.equal(f.db.tables.feed_messages.length, 2);
  assert.equal(f.hello()!.created_at, later(welcomeTime));
  assert.equal(f.hello()!.body, groupHelloBody("ja", managers));
  assert.equal(f.welcome().body, "My edited introduction", "an edited welcome still gets its reply");
  assert.equal(f.db.tables.feed_channels[0]!.last_message_at, activity);
});

test("a group without the welcome gets no hello", async () => {
  const f = fixture();
  assert.equal(await f.ensureHello(), false);
  assert.equal(f.db.tables.feed_messages.length, 0);
  assert.equal(f.db.tables.feed_channels[0]!.last_message_at ?? null, null);
});

test("an existing full-tour welcome suppresses the extra introduction", async () => {
  const f = fixture();
  const fullWelcome = {
    id: "full-welcome",
    tenant_id: f.input.tenantId,
    channel_id: f.input.channelId,
    agent_id: f.input.agentId,
    onboarding_key: "welcome-v1",
    body: "The real budget project is ready.",
    resource_refs: [{ version: 1, kind: "table", projectId: "budget" }],
  };
  f.db.tables.feed_messages.push(fullWelcome);
  const before = structuredClone(f.db.tables.feed_messages);
  f.db.tables.feed_channels[0]!.last_message_at = "2026-09-25T00:00:00.000Z";

  await f.ensure();

  assert.deepEqual(f.db.tables.feed_messages, before);
  assert.equal(
    f.db.tables.feed_channels[0]!.last_message_at,
    "2026-09-25T00:00:00.000Z",
  );
});

test("the introduction leaves the full-tour welcome key available for its real resource cards", async () => {
  const f = fixture();
  await f.ensure();
  assert.notEqual(GROUP_WELCOME_KEY, "welcome-v1");
  assert.notEqual(GROUP_HELLO_KEY, "welcome-v1");
  const refs = [{ version: 1, kind: "table", projectId: "budget" }];
  await f.db.admin.from("feed_messages").upsert(
    {
      tenant_id: f.input.tenantId,
      channel_id: f.input.channelId,
      agent_id: f.input.agentId,
      onboarding_key: "welcome-v1",
      body: "The real budget project is ready.",
      resource_refs: refs,
    },
    { onConflict: "channel_id,onboarding_key" },
  );
  await f.ensure();

  assert.equal(f.db.tables.feed_messages.length, 3);
  assert.deepEqual(
    f.db.tables.feed_messages.find((message) => message.onboarding_key === "welcome-v1")?.resource_refs,
    refs,
  );
});

test("both managers say hello like teammates in all three locales, with real mentions and no promises", async () => {
  for (const locale of LOCALES) {
    const f = fixture(locale);
    await f.ensure();
    const welcome = String(f.welcome().body);
    const hello = String(f.hello()!.body);
    assert.equal(welcome, groupWelcomeBody(locale, managers, "Wei"));
    assert.equal(hello, groupHelloBody(locale, managers));
    // Each points at the other manager with the chip the member will type;
    // the Project Manager also shows its own chip as the way to reach it.
    assert.deepEqual(
      parseMentions(welcome).map((mention) => mention.ref),
      [managers.projectManagerSlug],
    );
    assert.deepEqual(
      parseMentions(hello).map((mention) => mention.ref),
      [managers.projectManagerSlug, managers.agentManagerSlug],
    );
    assert.ok(welcome.startsWith(locale === "en" ? "Hi Wei," : "Wei"), "greets the member by name");
    for (const body of [welcome, hello]) {
      assert.ok(!body.includes("{{"));
      // Short conversational paragraphs, not a spec sheet.
      assert.ok(!body.split("\n").some((line) => line.startsWith("- ")));
      assert.doesNotMatch(body, /automatic|自動|自动|Microsoft|担当します|ご案内します/);
      assert.doesNotMatch(body, bannedWords("Mastra", "✨"));
      // No prescribed phrase to send.
      assert.doesNotMatch(body, /Let’s start|「はじめる」|「开始」/);
    }
    assert.equal(welcome.split("\n\n").length, 3);
    assert.equal(hello.split("\n\n").length, 2);
    assert.match(welcome, /Excel/);
    // Ends by asking about the member's work, which leaves every door open.
    assert.match(welcome.split("\n\n").at(-1)!, /work do you do\?$|お仕事.*聞かせてください！$|工作呢？$/);
    assert.deepEqual(f.welcome().resource_refs, []);
    assert.deepEqual(f.hello()!.resource_refs, []);
  }
});

test("the greeting uses a safe display name or none at all", () => {
  assert.equal(welcomeGreetingName("  川原  "), "川原");
  assert.equal(welcomeGreetingName("**Wei**"), "Wei");
  for (const unsafe of [undefined, "", "   ", "wei@example.com", "<@a:agent-manager-1a2b3c4d|x>", "a".repeat(41)]) {
    assert.equal(welcomeGreetingName(unsafe), null, String(unsafe));
  }
  for (const locale of LOCALES) {
    const nameless = groupWelcomeBody(locale, managers);
    assert.equal(nameless, groupWelcomeBody(locale, managers, "wei@example.com"));
    assert.ok(!nameless.includes("Wei"));
    assert.notEqual(nameless, groupWelcomeBody(locale, managers, "Wei"));
  }
  assert.ok(groupWelcomeBody("en", managers).startsWith("Hi, I’m your Agent Manager."));
  assert.ok(groupWelcomeBody("ja", managers).startsWith("はじめまして！"));
  assert.ok(groupWelcomeBody("zh-CN", managers).startsWith("你好！"));
});

test("each welcome names that member's managers and refuses a slug that would not parse", () => {
  for (const locale of LOCALES) {
    for (const body of [groupWelcomeBody, groupHelloBody]) {
      const mine = body(locale, managers);
      const theirs = body(locale, others);
      assert.notEqual(mine, theirs);
      assert.ok(theirs.includes("<@a:project-manager-9f8e7d6c|"));
      assert.ok(!theirs.includes(managers.projectManagerSlug));
    }
  }
  for (const bad of ["", "has space", "pipe|slug", "a".repeat(64)]) {
    assert.throws(
      () => groupWelcomeBody("en", { ...managers, projectManagerSlug: bad }),
      /group_welcome_invalid_manager_slug/,
    );
  }
});

test("every former managed body stays recognizable and differs from the current one", () => {
  for (const locale of LOCALES) {
    const legacy = legacyGroupWelcomeBodies(locale, managers);
    assert.equal(legacy.length, 3, "the long original, the Excel-first version, and the @-mention version");
    assert.equal(new Set(legacy).size, legacy.length);
    // The @-mention version named this member's own managers.
    assert.deepEqual(
      parseMentions(legacy[2]!).map((mention) => mention.ref),
      [managers.agentManagerSlug, managers.projectManagerSlug],
    );
    for (const body of legacy) {
      assert.ok(body.trim().length > 0);
      assert.notEqual(body, groupWelcomeBody(locale, managers));
      assert.notEqual(body, groupWelcomeBody(locale, managers, "Wei"));
    }
  }
});

test("normal seeding never silently replaces a former managed welcome", async () => {
  for (const legacy of legacyGroupWelcomeBodies("en", managers)) {
    const f = fixture();
    await f.ensure();
    f.welcome().body = legacy;
    await f.ensure();
    assert.equal(f.welcome().body, legacy);
  }
});

test("explicit concurrent upgrades replace only an exact former body and preserve chronology", async () => {
  for (const locale of LOCALES) {
    for (const legacy of legacyGroupWelcomeBodies(locale, managers)) {
      const f = fixture(locale);
      await f.ensure();
      const message = f.welcome();
      message.body = legacy;
      message.created_at = "2026-09-25T00:00:00.000Z";
      f.db.tables.feed_channels[0]!.last_message_at = "2026-09-26T00:00:00.000Z";
      const before = structuredClone(message);
      const channelBefore = structuredClone(f.db.tables.feed_channels);

      const changed = await Promise.all([f.upgrade(), f.upgrade()]);

      assert.deepEqual(changed.sort(), [false, true]);
      assert.deepEqual(message, { ...before, body: groupWelcomeBody(locale, managers, "Wei") });
      assert.deepEqual(f.db.tables.feed_channels, channelBefore);
      assert.equal(await f.upgrade(), false);
    }
  }
});

test("explicit upgrades preserve authored edits and reject unrelated messages", async () => {
  const [original, excelFirst, mentions] = legacyGroupWelcomeBodies("en", managers);
  const changes = [
    { body: `${original}\nMy note` },
    { body: `${excelFirst} ` },
    { body: `${mentions}\n\nThanks!` },
    { body: LEGACY_GROUP_WELCOME_COPY.ja[0] },
    // A former version, but for somebody else's managers: not ours to touch.
    { body: legacyGroupWelcomeBodies("en", others)[2] },
    { body: groupWelcomeBody("en", others) },
    { agent_id: "someone-else" },
    { author_id: "human-author" },
    { parent_id: "thread-root" },
    { onboarding_key: "welcome-v1" },
    { channel_id: "another-group" },
    { tenant_id: "another-agent-computer" },
  ];
  for (const change of changes) {
    const f = fixture();
    await f.ensure();
    Object.assign(f.welcome(), { body: original, ...change });
    const before = structuredClone(f.db.tables);

    assert.equal(await f.upgrade(), false);
    assert.deepEqual(f.db.tables, before);
  }
});
