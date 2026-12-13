import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { beforeEach, describe, it } from "node:test";

import { createSlackAdapter } from "@chat-adapter/slack";

import { patchSlackBlocks, questionFormBlocks } from "./slack-question-form.js";
import {
  __clearSlackAnswers,
  SLACK_ANSWER_ACTION_PREFIX,
  SLACK_ANSWER_MARKER,
  answerMessageEnvelope,
  answerText,
  answeredBlocks,
  createSlackAnswerHandler,
  decodeAnswerValue,
  encodeAnswerValue,
  isSlackAnswerMessage,
  postSlackQuestion,
  signedSlackRequest,
  slackQuestionMessage,
  type SlackActionEvent,
  type SlackBlockActionsPayload,
} from "./slack-questions.js";

const SECRET = "test-signing-secret";
const RESPONSE_URL = "https://hooks.slack.com/actions/T1/123/abc";

function payload(overrides: Partial<SlackBlockActionsPayload> = {}): SlackBlockActionsPayload {
  return {
    api_app_id: "A1",
    team: { id: "T1" },
    user: { id: "U_ASKED", team_id: "T1" },
    channel: { id: "C123" },
    message: {
      ts: "1732600000.000200",
      thread_ts: "1732600000.000100",
      text: "Register this receipt?",
      blocks: [
        { type: "section", text: { type: "mrkdwn", text: "Register this receipt?" } },
        { type: "actions", elements: [{ type: "button" }] },
      ],
    },
    actions: [{ action_id: `${SLACK_ANSWER_ACTION_PREFIX}0`, action_ts: "1732600050.123456" }],
    response_url: RESPONSE_URL,
    ...overrides,
  };
}

type Call = { url: string; body: Record<string, unknown> };

function fakeFetch(calls: Call[], ok = true): typeof fetch {
  return (async (url: unknown, init?: { body?: unknown }) => {
    calls.push({ url: String(url), body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown> });
    return new Response(ok ? "ok" : "no", { status: ok ? 200 : 500 });
  }) as unknown as typeof fetch;
}

function fakeAdapter(status = 200) {
  const requests: Request[] = [];
  return {
    requests,
    adapter: {
      botUserId: "U_BOT",
      handleWebhook: async (request: Request) => {
        requests.push(request);
        return new Response("ok", { status });
      },
    },
  };
}

function press(input: { adapter: unknown; presser?: string; raw?: SlackBlockActionsPayload; label?: string; forUserId?: string | null }): SlackActionEvent {
  return {
    actionId: `${SLACK_ANSWER_ACTION_PREFIX}0`,
    value: encodeAnswerValue({ forUserId: input.forUserId === undefined ? "U_ASKED" : input.forUserId, label: input.label ?? "Register it" }),
    user: { userId: input.presser ?? "U_ASKED" },
    threadId: "slack:C123:1732600000.000100",
    raw: input.raw ?? payload(),
    adapter: input.adapter,
  };
}

describe("slack questions: the message", () => {
  it("draws one button per option and keeps the whole label in the value", () => {
    const long = "x".repeat(110);
    const { card, fallbackText } = slackQuestionMessage({
      header: "Receipt",
      question: "Register this receipt?",
      options: [{ label: "Register it", description: "Saves it to the sheet" }, { label: long }],
      forUserId: "U_ASKED",
    });
    assert.equal(card.title, "Receipt");
    const [text, actions] = card.children as [Record<string, unknown>, Record<string, unknown>];
    assert.match(String(text.content), /^Register this receipt\?\n\n• \*\*Register it\*\*: Saves it to the sheet$/);
    const buttons = actions.children as Array<{ id: string; label: string; value: string; style?: string }>;
    assert.deepEqual(buttons.map((b) => b.id), [`${SLACK_ANSWER_ACTION_PREFIX}0`, `${SLACK_ANSWER_ACTION_PREFIX}1`]);
    assert.equal(buttons[0]!.style, "primary");
    assert.equal(buttons[1]!.style, undefined);
    assert.equal([...buttons[1]!.label].length, 75);
    assert.deepEqual(decodeAnswerValue(buttons[1]!.value), { forUserId: "U_ASKED", label: long });
    assert.match(fallbackText, /\[Register it\]/);
  });

  it("reads back only its own values", () => {
    assert.deepEqual(decodeAnswerValue(encodeAnswerValue({ forUserId: null, label: "OK" })), { forUserId: null, label: "OK" });
    assert.equal(decodeAnswerValue("approve"), null);
    assert.equal(decodeAnswerValue(JSON.stringify({ v: 2, l: "OK" })), null);
    assert.equal(decodeAnswerValue(JSON.stringify({ v: 1, l: "  " })), null);
    assert.equal(decodeAnswerValue(undefined), null);
  });

  it("posts into the turn's thread, and says so when it can't", async () => {
    const posted: unknown[] = [];
    const context = (thread: unknown) => ({ get: (key: string) => (key === "__mastra_chat_channel_render" ? thread : undefined) });
    const question = { question: "Go?", options: [{ label: "Go" }], forUserId: null };
    assert.equal(await postSlackQuestion(context({ chatThread: { post: async (m: unknown) => void posted.push(m) } }), question), true);
    assert.equal(posted.length, 1);
    assert.equal(await postSlackQuestion(context(undefined), question), false);
    assert.equal(
      await postSlackQuestion(context({ chatThread: { post: async () => { throw new Error("invalid_blocks"); } } }), question),
      false,
    );
  });
});

describe("slack questions: a press becomes the person's message", () => {
  it("in a channel thread: mentions the agent, stays in the thread, escapes like typed text", () => {
    const envelope = answerMessageEnvelope({ payload: payload(), label: "A <b> & c", presserId: "U_ASKED", botUserId: "U_BOT", now: 1732600060000 });
    const event = (envelope as { event: Record<string, unknown> }).event;
    assert.equal(event.type, "message");
    assert.equal(event.channel, "C123");
    assert.equal(event.channel_type, "channel");
    assert.equal(event.user, "U_ASKED");
    assert.equal(event.thread_ts, "1732600000.000100");
    assert.equal(event.ts, "1732600050.123456");
    assert.equal(event.text, "<@U_BOT> [Answer: A &lt;b&gt; &amp; c]");
    assert.equal(event[SLACK_ANSWER_MARKER], true);
  });

  it("in a direct message: no mention, as a reply under the question", () => {
    const dm = payload({ channel: { id: "D9" }, message: { ts: "1732600000.000200", text: "Go?" } });
    const event = (answerMessageEnvelope({ payload: dm, label: "Go", presserId: "U1", botUserId: "U_BOT", now: 1732600060000 }) as { event: Record<string, unknown> }).event;
    assert.equal(event.channel_type, "im");
    assert.equal(event.text, "[Answer: Go]");
    // Never a new top-level DM message: that would open a new Slack session.
    assert.equal(event.thread_ts, "1732600000.000200");
  });

  it("a question at the top of a channel is answered in its own thread", () => {
    const top = payload({ message: { ts: "1732600000.000200", text: "Go?" } });
    const event = (answerMessageEnvelope({ payload: top, label: "Go", presserId: "U1", botUserId: null, now: 1732600060000 }) as { event: Record<string, unknown> }).event;
    assert.equal(event.thread_ts, "1732600000.000200");
    assert.equal(event.text, "[Answer: Go]");
  });

  it("needs to know where the question is", () => {
    assert.equal(answerMessageEnvelope({ payload: { user: { id: "U1" } }, label: "Go", presserId: "U1", botUserId: null, now: 1 }), null);
  });

  it("signs the request the way Slack does", async () => {
    const request = signedSlackRequest('{"a":1}', SECRET, 1732600060000);
    const timestamp = request.headers.get("x-slack-request-timestamp");
    assert.equal(timestamp, "1732600060");
    const expected = `v0=${createHmac("sha256", SECRET).update(`v0:${timestamp}:{"a":1}`).digest("hex")}`;
    assert.equal(request.headers.get("x-slack-signature"), expected);
    assert.equal(await request.text(), '{"a":1}');
  });

  it("the answered message loses its buttons and names the pick", () => {
    const blocks = answeredBlocks(payload().message?.blocks, "Register it", "U_ASKED") as Array<Record<string, unknown>>;
    assert.deepEqual(blocks.map((b) => b.type), ["section", "context"]);
    assert.deepEqual(blocks[1]!.elements, [
      { type: "plain_text", text: "✓ Register it", emoji: true },
      { type: "mrkdwn", text: "<@U_ASKED>" },
    ]);
  });

  it("marks only the message built from a press", () => {
    assert.equal(isSlackAnswerMessage({ raw: { [SLACK_ANSWER_MARKER]: true } }), true);
    assert.equal(isSlackAnswerMessage({ raw: { text: "[Answer: x]" } }), false);
    assert.equal(isSlackAnswerMessage(null), false);
  });
});

describe("slack questions: the press handler", () => {
  beforeEach(() => __clearSlackAnswers());

  it("leaves other buttons to core", async () => {
    const { adapter, requests } = fakeAdapter();
    const calls: Call[] = [];
    const handle = createSlackAnswerHandler({ signingSecret: SECRET, fetchImpl: fakeFetch(calls) });
    assert.equal(await handle({ ...press({ adapter }), actionId: "tool_approve:call_1" }), false);
    assert.equal(requests.length, 0);
    assert.equal(calls.length, 0);
  });

  it("hands the answer to the adapter, then replaces the buttons", async () => {
    const { adapter, requests } = fakeAdapter();
    const calls: Call[] = [];
    const handle = createSlackAnswerHandler({ signingSecret: SECRET, fetchImpl: fakeFetch(calls), now: () => 1732600060000 });
    assert.equal(await handle(press({ adapter })), true);
    assert.equal(requests.length, 1);
    const body = await requests[0]!.text();
    const timestamp = requests[0]!.headers.get("x-slack-request-timestamp");
    assert.equal(
      requests[0]!.headers.get("x-slack-signature"),
      `v0=${createHmac("sha256", SECRET).update(`v0:${timestamp}:${body}`).digest("hex")}`,
    );
    // The question rides along: in a channel thread the agent is not shown what it asked.
    assert.equal(
      (JSON.parse(body) as { event: { text: string } }).event.text,
      "<@U_BOT> [Answer: Register it]\nQuestion: Register this receipt?",
    );
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.url, RESPONSE_URL);
    assert.equal(calls[0]!.body.replace_original, true);
    assert.deepEqual((calls[0]!.body.blocks as Array<{ type: string }>).map((b) => b.type), ["section", "context"]);
  });

  it("takes one answer per question", async () => {
    const { adapter, requests } = fakeAdapter();
    const handle = createSlackAnswerHandler({ signingSecret: SECRET, fetchImpl: fakeFetch([]) });
    await handle(press({ adapter }));
    await handle(press({ adapter, label: "Cancel" }));
    assert.equal(requests.length, 1);
  });

  it("only the person asked can answer; anyone else gets a private note", async () => {
    const { adapter, requests } = fakeAdapter();
    const calls: Call[] = [];
    const handle = createSlackAnswerHandler({ signingSecret: SECRET, fetchImpl: fakeFetch(calls), locale: () => "ja" });
    assert.equal(await handle(press({ adapter, presser: "U_OTHER" })), true);
    assert.equal(requests.length, 0);
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.body.response_type, "ephemeral");
    assert.equal(calls[0]!.body.replace_original, false);
    assert.match(String(calls[0]!.body.text), /<@U_ASKED>/);
    // The person asked can still answer afterwards.
    await handle(press({ adapter }));
    assert.equal(requests.length, 1);
  });

  it("a question for nobody in particular takes anyone's answer", async () => {
    const { adapter, requests } = fakeAdapter();
    const handle = createSlackAnswerHandler({ signingSecret: SECRET, fetchImpl: fakeFetch([]) });
    await handle(press({ adapter, presser: "U_OTHER", forUserId: null }));
    assert.equal(requests.length, 1);
  });

  it("keeps the buttons when the answer did not reach the agent", async () => {
    const refused = fakeAdapter(401);
    const calls: Call[] = [];
    const handle = createSlackAnswerHandler({ signingSecret: SECRET, fetchImpl: fakeFetch(calls) });
    await handle(press({ adapter: refused.adapter }));
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.body.response_type, "ephemeral");
    assert.equal(calls[0]!.body.replace_original, false);
    // Not claimed: the next press is delivered.
    const ok = fakeAdapter();
    await handle(press({ adapter: ok.adapter }));
    assert.equal(ok.requests.length, 1);
  });

  it("never posts to an address that isn't Slack's", async () => {
    const { adapter } = fakeAdapter();
    const calls: Call[] = [];
    const handle = createSlackAnswerHandler({ signingSecret: SECRET, fetchImpl: fakeFetch(calls) });
    await handle(press({ adapter, raw: payload({ response_url: "https://example.com/steal" }) }));
    assert.equal(calls.length, 0);
  });
});

describe("slack questions: the real Slack adapter takes the answer as a message", () => {
  type Processed = { threadId: string; message: { text: string; isMention?: boolean; author: { userId: string }; raw: unknown } };

  async function deliver(raw: SlackBlockActionsPayload): Promise<{ status: number; processed: Processed[] }> {
    const processed: Processed[] = [];
    const tasks: Promise<unknown>[] = [];
    const calls: string[] = [];
    const state = {
      getList: async () => [],
      appendToList: async () => {},
      isSubscribed: async () => false,
      get: async () => null,
      set: async () => {},
    };
    const chat = {
      getState: () => state,
      getLogger: () => ({ debug() {}, info() {}, warn() {}, error() {}, child() { return this; } }),
      processMessage: (_adapter: unknown, threadId: string, message: unknown) => {
        const task = (async () => {
          const built = typeof message === "function" ? await (message as () => Promise<unknown>)() : message;
          processed.push({ threadId, message: built as Processed["message"] });
        })();
        tasks.push(task);
        return task;
      },
    };
    const adapter = createSlackAdapter({ botToken: "xoxb-test", signingSecret: SECRET, botUserId: "U_BOT", agentView: true });
    // No test may reach Slack: any Web API call the adapter makes is recorded
    // and refused. At `makeRequest`, which every call goes through: the
    // client's methods are bound to `apiCall` when it is built, so replacing
    // `apiCall` afterwards catches nothing.
    (adapter as unknown as { _client: { makeRequest: (url: string) => Promise<never> } })._client.makeRequest = async (url: string) => {
      calls.push(url);
      throw new Error(`unexpected Slack API call: ${url}`);
    };
    // The one network call parsing would make: who the sender is.
    (adapter as unknown as { lookupUser: () => Promise<unknown> }).lookupUser = async () => ({ displayName: "hanako", realName: "Hanako" });
    await adapter.initialize(chat as unknown as Parameters<typeof adapter.initialize>[0]);
    const envelope = answerMessageEnvelope({ payload: raw, label: "Register it", presserId: "U_ASKED", botUserId: "U_BOT", now: Date.now() });
    const response = await adapter.handleWebhook(signedSlackRequest(JSON.stringify(envelope), SECRET, Date.now()), {
      waitUntil: (task: Promise<unknown>) => void tasks.push(task),
    });
    await Promise.all(tasks);
    assert.deepEqual(calls, [], "a press must not make the adapter call Slack (session titles, statuses)");
    return { status: response.status, processed };
  }

  it("in a channel thread, as a mention from the person who pressed", async () => {
    const { status, processed } = await deliver(payload());
    assert.equal(status, 200);
    assert.equal(processed.length, 1);
    assert.equal(processed[0]!.threadId, "slack:C123:1732600000.000100");
    assert.equal(processed[0]!.message.author.userId, "U_ASKED");
    assert.equal(processed[0]!.message.isMention, true);
    assert.match(processed[0]!.message.text, /\[Answer: Register it\]$/);
    assert.equal(isSlackAnswerMessage(processed[0]!.message), true);
  });

  it("in a direct message", async () => {
    const { status, processed } = await deliver(payload({ channel: { id: "D9" }, message: { ts: "1732600000.000200", text: "Go?" } }));
    assert.equal(status, 200);
    assert.equal(processed.length, 1);
    assert.equal(processed[0]!.threadId, "slack:D9:1732600000.000200");
    assert.equal(processed[0]!.message.text, answerText("Register it"));
  });

  it("refuses the same body signed with another secret", async () => {
    const adapter = createSlackAdapter({ botToken: "xoxb-test", signingSecret: SECRET, botUserId: "U_BOT", agentView: true });
    await adapter.initialize({ getState: () => ({}), getLogger: () => ({ debug() {}, info() {}, warn() {}, error() {}, child() { return this; } }), processMessage: async () => {} } as unknown as Parameters<typeof adapter.initialize>[0]);
    const response = await adapter.handleWebhook(signedSlackRequest("{}", "another-secret", Date.now()));
    assert.equal(response.status, 401);
  });
});

describe("slack questions: a question with facts and pickers", () => {
  beforeEach(() => __clearSlackAnswers());

  const question = {
    header: "領収書の登録確認",
    question: "この内容で登録してよいですか？",
    options: [{ label: "この内容で登録" }, { label: "修正する" }],
    forUserId: "U_ASKED",
    fields: [{ label: "金額（税込）", value: "¥24,530" }],
    choices: [
      { label: "プロジェクト名", options: ["③岩国包括", "④岩国オンライン", "⑤上越市"], selected: ["③岩国包括"], multiple: true },
      { label: "支払方法", options: ["自費立替", "会社の法人カード"], selected: ["自費立替"] },
    ],
    locale: "ja" as const,
  };

  type Block = Record<string, any>;

  /** Slack's payload for a press on `message`, with these options chosen by index in each picker. */
  function formPayload(chosen: number[][]): SlackBlockActionsPayload {
    const blocks = slackQuestionMessage(question).slackBlocks as Block[];
    const values: Record<string, unknown> = {};
    let picker = 0;
    for (const block of blocks) {
      if (block.type !== "input") continue;
      const picked = (chosen[picker++] ?? []).map((index) => block.element.options[index]);
      values[block.block_id] = {
        [block.element.action_id]:
          block.element.type === "multi_static_select" ? { selected_options: picked } : { selected_option: picked[0] ?? null },
      };
    }
    return payload({ message: { ts: "1732600000.000200", thread_ts: "1732600000.000100", text: "fallback", blocks }, state: { values } });
  }

  it("is Slack's own blocks, with the asked person in every button", () => {
    const message = slackQuestionMessage(question);
    const blocks = message.slackBlocks as Block[];
    assert.deepEqual(blocks.map((b) => b.type), ["header", "layout", "divider", "input", "input", "section", "actions"]);
    assert.deepEqual(decodeAnswerValue(blocks[6]!.elements[0].value), { forUserId: "U_ASKED", label: "この内容で登録" });
    const form = {
      header: question.header,
      fields: question.fields,
      choices: question.choices,
      question: question.question,
      buttons: question.options.map((o) => ({ label: o.label, description: undefined, value: encodeAnswerValue({ forUserId: "U_ASKED", label: o.label }) })),
      locale: "ja" as const,
    };
    assert.deepEqual(blocks, questionFormBlocks(form).blocks);
    // Beside it, the same message in the classic form, for a Slack that refuses the layout block.
    const classic = message.slackBlocksFallback as Block[];
    assert.deepEqual(classic.map((b) => b.type), ["header", "section", "divider", "input", "input", "section", "actions"]);
    assert.deepEqual(classic, questionFormBlocks(form, "fields").blocks);
  });

  it("is not posted through an adapter that would drop the pickers", async () => {
    let posts = 0;
    const context = (adapter: unknown) => ({
      get: (key: string) => (key === "__mastra_chat_channel_render" ? { adapter, chatThread: { post: async () => void (posts += 1) } } : undefined),
    });
    assert.equal(await postSlackQuestion(context({ postMessage: async () => ({}) }), question), false);
    assert.equal(posts, 0);
    const real = patchSlackBlocks(createSlackAdapter({ botToken: "xoxb-test", signingSecret: SECRET, botUserId: "U_BOT" }));
    assert.equal(await postSlackQuestion(context(real), question), true);
    assert.equal(posts, 1);
  });

  it("a press carries the picks and the facts, and turns the pickers into facts", async () => {
    const { adapter, requests } = fakeAdapter();
    const calls: Call[] = [];
    const handle = createSlackAnswerHandler({ signingSecret: SECRET, fetchImpl: fakeFetch(calls), now: () => 1732600060000 });
    assert.equal(await handle(press({ adapter, label: "この内容で登録", raw: formPayload([[0, 1], [0]]) })), true);
    assert.equal(requests.length, 1);
    const text = (JSON.parse(await requests[0]!.text()) as { event: { text: string } }).event.text;
    assert.equal(
      text,
      [
        "<@U_BOT> [Answer: この内容で登録]",
        "Question: この内容で登録してよいですか？",
        "Picked on the card:",
        "- プロジェクト名:",
        "  - ③岩国包括",
        "  - ④岩国オンライン",
        "- 支払方法: 自費立替",
        "Shown on the card:",
        "- 金額（税込）: ¥24,530",
      ].join("\n"),
    );
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.body.replace_original, true);
    const answered = calls[0]!.body.blocks as Block[];
    assert.deepEqual(answered.map((b) => b.type), ["header", "layout", "section", "context"]);
    assert.deepEqual(
      answered[1]!.rows.map((row: Block) => row.items.map((item: Block) => item.block.text.text)),
      [
        ["*金額（税込）*\n¥24,530", "*プロジェクト名*\n③岩国包括\n④岩国オンライン"],
        ["*支払方法*\n自費立替"],
      ],
    );
  });

  it("an answered message Slack refuses in the layout form goes once more in the classic one", async () => {
    const { adapter, requests } = fakeAdapter();
    const calls: Call[] = [];
    const refusing = (async (url: unknown, init?: { body?: unknown }) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      calls.push({ url: String(url), body });
      const layout = (body.blocks as Block[] | undefined)?.some((block) => block.type === "layout");
      return new Response(layout ? "invalid_blocks" : "ok", { status: layout ? 400 : 200 });
    }) as unknown as typeof fetch;
    const handle = createSlackAnswerHandler({ signingSecret: SECRET, fetchImpl: refusing, now: () => 1732600060000 });
    await handle(press({ adapter, label: "この内容で登録", raw: formPayload([[0], [0]]) }));
    // The agent got the answer once; only the redraw was tried twice.
    assert.equal(requests.length, 1);
    assert.equal(calls.length, 2);
    assert.deepEqual((calls[1]!.body.blocks as Block[]).map((b) => b.type), ["header", "section", "section", "context"]);
    assert.equal(calls[1]!.body.replace_original, true);
  });

  it("a message that was posted in the classic form is answered in the classic form", async () => {
    const { adapter } = fakeAdapter();
    const calls: Call[] = [];
    const handle = createSlackAnswerHandler({ signingSecret: SECRET, fetchImpl: fakeFetch(calls), now: () => 1732600060000 });
    const pressed = formPayload([[0], [0]]);
    pressed.message!.blocks = slackQuestionMessage(question).slackBlocksFallback;
    await handle(press({ adapter, label: "この内容で登録", raw: pressed }));
    assert.equal(calls.length, 1);
    const answered = calls[0]!.body.blocks as Block[];
    assert.deepEqual(answered.map((b) => b.type), ["header", "section", "section", "context"]);
    assert.deepEqual(answered[1]!.fields.map((f: Block) => f.text), [
      "*金額（税込）*\n¥24,530",
      "*プロジェクト名*\n③岩国包括",
      "*支払方法*\n自費立替",
    ]);
  });

  it("a picker with nothing picked stops the press with a private note", async () => {
    const { adapter, requests } = fakeAdapter();
    const calls: Call[] = [];
    const handle = createSlackAnswerHandler({ signingSecret: SECRET, fetchImpl: fakeFetch(calls), locale: () => "ja" });
    await handle(press({ adapter, raw: formPayload([[], [0]]) }));
    assert.equal(requests.length, 0);
    assert.equal(calls[0]!.body.response_type, "ephemeral");
    assert.equal(calls[0]!.body.text, "先に「プロジェクト名」を選んでください。");
    // Not used up: after picking, the press goes through.
    await handle(press({ adapter, raw: formPayload([[2], [1]]) }));
    assert.equal(requests.length, 1);
  });

  it("the real adapter hands the whole answer to the agent as one message", async () => {
    const processed: Array<{ text: string; isMention?: boolean }> = [];
    const tasks: Promise<unknown>[] = [];
    const state = { getList: async () => [], appendToList: async () => {}, isSubscribed: async () => false, get: async () => null, set: async () => {} };
    const chat = {
      getState: () => state,
      getLogger: () => ({ debug() {}, info() {}, warn() {}, error() {}, child() { return this; } }),
      processMessage: (_adapter: unknown, _threadId: string, message: unknown) => {
        const task = (async () => {
          processed.push((typeof message === "function" ? await (message as () => Promise<unknown>)() : message) as never);
        })();
        tasks.push(task);
        return task;
      },
    };
    const real = createSlackAdapter({ botToken: "xoxb-test", signingSecret: SECRET, botUserId: "U_BOT", agentView: true });
    (real as unknown as { lookupUser: () => Promise<unknown> }).lookupUser = async () => ({ displayName: "hana", realName: "Hana Sato" });
    await real.initialize(chat as unknown as Parameters<typeof real.initialize>[0]);
    const handle = createSlackAnswerHandler({ signingSecret: SECRET, fetchImpl: fakeFetch([]) });
    await handle(press({ adapter: real, label: "この内容で登録", raw: formPayload([[0, 1], [1]]) }));
    await Promise.all(tasks);
    assert.equal(processed.length, 1);
    assert.equal(processed[0]!.isMention, true);
    for (const expected of ["Answer: この内容で登録", "③岩国包括", "④岩国オンライン", "会社の法人カード", "¥24,530"]) {
      assert.ok(processed[0]!.text.includes(expected), `the agent's message has "${expected}": ${processed[0]!.text}`);
    }
  });
});
