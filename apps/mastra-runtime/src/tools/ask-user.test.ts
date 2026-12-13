import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

import { askUserTool } from "./ask-user";

// Exercises the tool body directly (input, context) the way the agentic loop
// calls it. The control plane is stubbed via global fetch; env via process.env.

const INPUT = {
  question: "Which environment should I deploy to?",
  header: "Deploy target",
  options: [
    { label: "Staging", description: "Safe default" },
    { label: "Production" },
  ],
};

function contextWith(entries: Record<string, string>) {
  const map = new Map(Object.entries(entries));
  return { requestContext: { get: (key: string) => map.get(key) } } as never;
}

type ExecuteResult = { ok: boolean; question_id?: string; note: string };

async function run(input: unknown, context: unknown): Promise<ExecuteResult> {
  const execute = askUserTool.execute as unknown as (
    input: unknown,
    context: unknown,
  ) => Promise<ExecuteResult>;
  return execute(input, context);
}

const realFetch = globalThis.fetch;
const savedEnv: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const key of ["TENANT_ID", "FUNFO_GATEWAY_SECRET", "APP_URL"]) {
    savedEnv[key] = process.env[key];
  }
  process.env.TENANT_ID = "00000000-0000-0000-0000-00000000t3st";
  process.env.FUNFO_GATEWAY_SECRET = "test-secret";
  process.env.APP_URL = "https://agent-os.test";
});

afterEach(() => {
  globalThis.fetch = realFetch;
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

test("no session_id (channel/system run) → soft unavailable, no network", async () => {
  globalThis.fetch = (() => {
    throw new Error("must not fetch");
  }) as typeof fetch;
  const result = await run(INPUT, contextWith({ user_id: "u-1" }));
  assert.equal(result.ok, false);
  assert.match(result.note, /plain text/);
});

test("no user_id → soft unavailable", async () => {
  const result = await run(INPUT, contextWith({ session_id: "s-1" }));
  assert.equal(result.ok, false);
});

test("happy path posts the normalized payload and returns question_id", async () => {
  let captured: { url: string; body: Record<string, unknown> } | null = null;
  globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
    captured = {
      url: String(url),
      body: JSON.parse(String(init?.body)) as Record<string, unknown>,
    };
    return new Response(JSON.stringify({ ok: true, created: true }), { status: 200 });
  }) as typeof fetch;

  const result = await run(
    { ...INPUT, multi_select: true },
    contextWith({ session_id: "s-1", user_id: "u-1", agent_slug: "helper" }),
  );
  assert.equal(result.ok, true);
  assert.ok(result.question_id && result.question_id.length > 10);
  assert.match(result.note, /End your turn/);

  assert.ok(captured);
  const posted = captured as { url: string; body: Record<string, unknown> };
  assert.match(posted.url, /\/api\/runtime\/agent-questions$/);
  assert.equal(posted.body.sessionId, "s-1");
  assert.equal(posted.body.targetUserId, "u-1");
  assert.equal(posted.body.agentSlug, "helper");
  assert.equal(posted.body.questionId, result.question_id);
  const question = posted.body.question as Record<string, unknown>;
  // snake_case tool input → camelCase control-plane payload, defaults applied.
  assert.equal(question.multiSelect, true);
  assert.equal(question.allowFreeText, true);
  assert.equal((question.options as unknown[]).length, 2);
});

test("single-option confirm posts one option through unchanged", async () => {
  let captured: Record<string, unknown> | null = null;
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    captured = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }) as typeof fetch;

  const result = await run(
    { question: "Authorization done?", options: [{ label: "Done" }], allow_free_text: false },
    contextWith({ session_id: "s-1", user_id: "u-1", agent_slug: "helper" }),
  );
  assert.equal(result.ok, true);
  const question = (captured as unknown as { question: Record<string, unknown> }).question;
  assert.equal((question.options as unknown[]).length, 1);
  assert.equal(question.allowFreeText, false);
});

test("control-plane failure degrades to plain-text guidance", async () => {
  globalThis.fetch = (async () =>
    new Response("boom", { status: 500 })) as typeof fetch;
  const result = await run(INPUT, contextWith({ session_id: "s-1", user_id: "u-1" }));
  assert.equal(result.ok, false);
  assert.match(result.note, /plain text/);
});

test("a dispatched run refuses without posting, even though it HAS a session", async () => {
  // The bug this guards: a dispatch carries its own `agent-run-<uuid>` thread
  // as `session_id` plus the real `user_id`, so it passes the surface check —
  // and posts an options card into a thread with no entry point in the UI.
  globalThis.fetch = (() => {
    throw new Error("must not fetch");
  }) as typeof fetch;
  const result = await run(
    INPUT,
    contextWith({
      session_id: "agent-run-2f1c9c1e-0b7a-4d2f-9d21-3c8b6e5a1f04",
      user_id: "u-1",
      trigger_kind: "agent_dispatch",
    }),
  );
  assert.equal(result.ok, false);
  // Told where the question SHOULD go, not just that it failed.
  assert.match(result.note, /final answer/);
});

test("an ordinary chat run still posts — the dispatch guard is not a blanket off-switch", async () => {
  let posted = false;
  globalThis.fetch = (async () => {
    posted = true;
    return new Response("{}", { status: 200 });
  }) as typeof fetch;
  const result = await run(INPUT, contextWith({ session_id: "cv_1", user_id: "u-1" }));
  assert.equal(posted, true);
  assert.equal(result.ok, true);
});

test("a test run records the question and ends the turn, without posting or reporting a failure", async () => {
  // The bug this guards: a test thread has no chat to post into, so the card
  // "failed", and graded agents told buyers their card hadn't appeared.
  globalThis.fetch = (() => {
    throw new Error("must not fetch");
  }) as typeof fetch;
  for (const flag of ["eval_real_run", "assessment_mode"]) {
    const map = new Map<string, unknown>([["session_id", "eval-1"], ["user_id", "u-1"], [flag, true]]);
    const result = await run(INPUT, { requestContext: { get: (key: string) => map.get(key) } });
    assert.equal(result.ok, true, flag);
    assert.ok(result.question_id, flag);
    assert.match(result.note, /End your turn/, flag);
  }
});

// ---------------------------------------------------------------------------
// Slack: the question goes into the thread with buttons (slack-questions.ts)
// ---------------------------------------------------------------------------

function slackContext(post: ((message: unknown) => Promise<unknown>) | null, extra: Record<string, unknown> = {}) {
  const map = new Map<string, unknown>([
    ["channel", { platform: "slack", threadId: "slack:C1:1.0", messageId: "1.1", isDM: false, userId: "U_ASKED" }],
    ...(post ? [["__mastra_chat_channel_render", { platform: "slack", chatThread: { post } }] as [string, unknown]] : []),
    ...Object.entries(extra),
  ]);
  return { requestContext: { get: (key: string) => map.get(key) } } as never;
}

test("on a Slack turn the question is posted with one button per option, for the sender", async () => {
  const posted: Array<{ card: { title?: string; children: Array<Record<string, unknown>> } }> = [];
  let controlPlaneCalls = 0;
  globalThis.fetch = (async () => {
    controlPlaneCalls += 1;
    return new Response("{}", { status: 200 });
  }) as typeof fetch;
  const result = await run(INPUT, slackContext(async (message) => void posted.push(message as never)));
  assert.equal(result.ok, true);
  assert.ok(result.question_id);
  assert.match(result.note, /End your turn/i);
  assert.equal(controlPlaneCalls, 0, "a Slack question is not a web-app card");
  assert.equal(posted.length, 1);
  assert.equal(posted[0]!.card.title, "Deploy target");
  const buttons = posted[0]!.card.children[1]!.children as Array<{ label: string; value: string }>;
  assert.deepEqual(buttons.map((b) => b.label), ["Staging", "Production"]);
  assert.deepEqual(JSON.parse(buttons[0]!.value), { v: 1, u: "U_ASKED", l: "Staging" });
});

test("on a Slack turn a failed post falls back to plain text", async () => {
  const result = await run(INPUT, slackContext(async () => {
    throw new Error("invalid_blocks");
  }));
  assert.equal(result.ok, false);
  assert.match(result.note, /plain text/i);
});

test("on a Slack turn several picks are asked in plain text", async () => {
  let posts = 0;
  const result = await run({ ...INPUT, multi_select: true }, slackContext(async () => void (posts += 1)));
  assert.equal(result.ok, false);
  assert.match(result.note, /one pick/i);
  assert.equal(posts, 0);
});

test("another channel still asks in plain text", async () => {
  const map = new Map<string, unknown>([["channel", { platform: "lark", threadId: "lark:oc_1", isDM: true, userId: "ou_1" }]]);
  const result = await run(INPUT, { requestContext: { get: (key: string) => map.get(key) } });
  assert.equal(result.ok, false);
  assert.match(result.note, /plain text/i);
});

// ---------------------------------------------------------------------------
// Slack: one message with facts and pickers (slack-question-form.ts)
// ---------------------------------------------------------------------------

const FORM_INPUT = {
  question: "この内容で登録してよいですか？",
  header: "領収書の登録確認",
  options: [{ label: "この内容で登録" }, { label: "修正する" }],
  fields: [{ label: "金額（税込）", value: "¥24,530" }],
  choices: [
    { label: "プロジェクト名", options: ["③岩国包括", "④岩国オンライン"], selected: ["③岩国包括"], multiple: true },
    { label: "支払方法", options: ["自費立替", "会社の法人カード"], selected: ["自費立替"] },
  ],
};

/** A Slack turn whose adapter can post Slack's own blocks. */
function slackFormContext(post: (message: unknown) => Promise<unknown>, patched = true) {
  const adapter: Record<symbol | string, unknown> = {};
  if (patched) adapter[Symbol.for("agent-os.slackBlocks.patched")] = true;
  const map = new Map<string, unknown>([
    ["channel", { platform: "slack", threadId: "slack:C1:1.0", messageId: "1.1", isDM: false, userId: "U_ASKED" }],
    ["__mastra_chat_channel_render", { platform: "slack", adapter, chatThread: { post } }],
  ]);
  return { requestContext: { get: (key: string) => map.get(key) } } as never;
}

test("on a Slack turn, facts and pickers go out as one message of Slack blocks", async () => {
  const posted: Array<{ slackBlocks?: Array<Record<string, any>>; slackBlocksFallback?: Array<Record<string, any>> }> = [];
  const result = await run(FORM_INPUT, slackFormContext(async (message) => void posted.push(message as never)));
  assert.equal(result.ok, true);
  assert.match(result.note, /one message/i);
  assert.match(result.note, /picked on the card/i);
  assert.equal(posted.length, 1);
  // The facts two per row (Slack's layout block), and the classic form beside it in case Slack refuses that.
  const blocks = posted[0]!.slackBlocks!;
  assert.deepEqual(blocks.map((b) => b.type), ["header", "layout", "divider", "input", "input", "section", "actions"]);
  assert.equal(blocks[3]!.element.type, "multi_static_select");
  assert.equal(blocks[4]!.element.type, "radio_buttons");
  assert.deepEqual(posted[0]!.slackBlocksFallback!.map((b) => b.type), ["header", "section", "divider", "input", "input", "section", "actions"]);
});

test("on a Slack turn, pickers that contradict themselves post nothing and say what to fix", async () => {
  let posts = 0;
  const post = async () => void (posts += 1);
  const bad = (choice: Record<string, unknown>) => run({ ...FORM_INPUT, choices: [choice] }, slackFormContext(post));
  assert.match((await bad({ label: "P", options: ["a", "a"] })).note, /options must be unique/);
  assert.match((await bad({ label: "P", options: ["a", "b"], selected: ["c"] })).note, /"c" is not one of its options/);
  assert.match((await bad({ label: "P", options: ["a", "b"], selected: ["a", "b"] })).note, /multiple: true/);
  assert.equal(posts, 0);
});

test("on a Slack turn, a form is not posted where its pickers would be dropped", async () => {
  let posts = 0;
  const result = await run(FORM_INPUT, slackFormContext(async () => void (posts += 1), false));
  assert.equal(result.ok, false);
  assert.match(result.note, /plain text/i);
  assert.equal(posts, 0);
});

test("in the web app, pickers are refused and facts ride in the question", async () => {
  const web = contextWith({ session_id: "sess-1", user_id: "user-1", agent_slug: "hana" });
  const refused = await run(FORM_INPUT, web);
  assert.equal(refused.ok, false);
  assert.match(refused.note, /only work in Slack/);

  let body: { question?: { question?: string } } = {};
  globalThis.fetch = (async (_url: unknown, init?: { body?: unknown }) => {
    body = JSON.parse(String(init?.body ?? "{}"));
    return new Response("{}", { status: 200 });
  }) as typeof fetch;
  const asked = await run({ ...FORM_INPUT, choices: undefined }, web);
  assert.equal(asked.ok, true);
  assert.equal(body.question?.question, "この内容で登録してよいですか？\n\n金額（税込）: ¥24,530");
});
