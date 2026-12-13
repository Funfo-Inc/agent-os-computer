import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import { CONNECTION_DROPPED_NOTICE } from "./channel-error-copy.js";
import { __clearChannelTurnListeners, channelTurnEnded } from "./channel-turn-end.js";
import { __clearChannelTurnRetries, rememberChannelDispatch } from "./channel-turn-retry.js";
import { LARK_RETRY_NOTE, __setLarkTurnRetryDefaults } from "./lark-turn-failure.js";
import { __clearReplyButtons, attachReplyButtons } from "./reply-buttons.js";
import {
  __clearLiveCards,
  closeLiveCardsOnShutdown,
  larkCardSink,
  compactSteps,
  detectCardLang,
  formatCardDuration,
  liveCardErrorCopy,
  LiveCardRenderer,
  LiveCardSession,
  liveCardsEnabled,
  noteLiveCard,
  noteLiveCardDelegation,
  delegationDetail,
  DELEGATION_REDRAW_MS,
  stepLabel,
  turnCardLang,
  type CardLang,
} from "./live-card.js";

type Sent = { op: "post" | "edit"; id: string; message: Record<string, unknown> | string };

/** Core's render context with a fake chat: every post gets a new message id. */
function fakeChat(opts: { failFirstCard?: boolean; failEdit?: boolean; refuse?: RegExp } = {}) {
  const log: Sent[] = [];
  let n = 0;
  let cards = 0;
  // Lark's gateway answers some content with a bare 403, card or text alike.
  const gateway = (message: unknown) => {
    if (opts.refuse?.test(JSON.stringify(message))) throw new Error("Request failed with status code 403");
  };
  const render = {
    platform: "lark",
    channelToolNames: new Set(["add_reaction"]),
    chatThread: {
      id: "lark:oc_group:om_1",
      post: async (message: unknown) => {
        gateway(message);
        const isCard = Boolean(message && typeof message === "object" && "larkCard" in message);
        if (isCard && (cards += 1) === 1 && opts.failFirstCard) throw new Error("card rejected");
        n += 1;
        const id = `om_${n}`;
        log.push({ op: "post", id, message: message as Sent["message"] });
        return { id };
      },
    },
    adapter: {
      editMessage: async (_threadId: string, id: string, message: unknown) => {
        gateway(message);
        if (opts.failEdit) throw new Error("edit rejected");
        log.push({ op: "edit", id, message: message as Sent["message"] });
      },
    },
  };
  return { render, log };
}

const turn = { platform: "lark", threadId: "lark:oc_group:om_1", messageId: "om_1", isDM: false, userId: "ou_alice" };
const dmTurn = { platform: "lark", threadId: "lark:oc_dm:om_1", messageId: "om_1", isDM: true, userId: "ou_alice" };

function requestContext(render?: unknown, channel: typeof turn = turn) {
  return {
    get: (key: string) => (key === "channel" ? channel : key === "__mastra_chat_channel_render" ? render : undefined),
  };
}

function session(
  chat: ReturnType<typeof fakeChat>,
  opts: { lang?: CardLang; now?: () => number; freshAfterMs?: number; channel?: typeof turn } = {},
) {
  return new LiveCardSession({
    render: chat.render,
    requestContext: requestContext(chat.render, opts.channel),
    lang: opts.lang ?? "en",
    intervalMs: 0,
    freshAfterMs: opts.freshAfterMs,
    now: opts.now,
  });
}

const text = (t: string) => ({ type: "text-delta", payload: { text: t } });
const toolCall = (id: string, toolName: string) => ({ type: "tool-call", payload: { toolCallId: id, toolName } });
const stepStart = { type: "step-start", payload: {} };
const stepFinish = (continued: boolean) => ({ type: "step-finish", payload: { stepResult: { isContinued: continued } } });

/** What a message shows, as one string: the Lark card JSON, or the plain text. */
const shown = (s: Sent | undefined) =>
  !s ? "" : typeof s.message === "string" ? s.message : s.message.larkCard ? JSON.stringify(s.message.larkCard) : String(s.message.markdown);
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

beforeEach(() => {
  __clearReplyButtons();
  __clearLiveCards();
});

describe("LiveCardSession", () => {
  it("opens on the first step, streams, and finishes as one card with its buttons", async () => {
    const chat = fakeChat();
    const card = session(chat);
    card.observe(stepStart);
    card.observe(toolCall("c1", "brave_web_search"));
    await settle();
    assert.equal(chat.log.length, 1);
    assert.equal(chat.log[0]!.op, "post");
    assert.match(shown(chat.log[0]), /🔎 Searching the web/);
    assert.match(shown(chat.log[0]), /⏳ Working on it…/);

    attachReplyButtons(requestContext(), [{ label: "Open the report", url: "https://example.com/r" }]);
    card.observe(stepFinish(true));
    card.observe(stepStart);
    card.observe(text("Here is the report you asked for."));
    card.observe(stepFinish(false));
    await card.finish({ kind: "done" });

    assert.ok(chat.log.slice(1).every((s) => s.op === "edit" && s.id === "om_1"), "one message, edited in place");
    const final = shown(chat.log.at(-1));
    assert.match(final, /Here is the report you asked for/);
    assert.match(final, /"default_url":"https:\/\/example.com\/r"/);
    assert.match(final, /✓ 1 step · \d+s/);
    assert.doesNotMatch(final, /Working on it/);
    assert.match(final, /Searching the web/, "the finished card preserves its activity");
  });

  it("in a group, a card that only shows steps names no one; the reply @-mentions the sender", async () => {
    const chat = fakeChat();
    const card = session(chat);
    card.observe(toolCall("c1", "brave_web_search"));
    await settle();
    assert.doesNotMatch(shown(chat.log[0]), /<at /, "work starting doesn't ping the sender");
    card.observe(stepFinish(true));
    card.observe(text("Here is the report you asked for."));
    card.observe(stepFinish(false));
    await card.finish({ kind: "done" });
    assert.match(shown(chat.log.at(-1)), /<at id=ou_alice><\/at>/, "the reply names the sender");
  });

  it("a group reply that opens the card names the sender on that first post", async () => {
    const chat = fakeChat();
    const card = session(chat);
    card.observe(text("Here is the report you asked for, all three checks match."));
    card.observe(stepFinish(false));
    await card.finish({ kind: "done" });
    assert.equal(chat.log[0]!.op, "post");
    assert.match(shown(chat.log[0]), /<at id=ou_alice><\/at>/);
  });

  it("a reply after a quiet stretch is the post that names the sender; the step log never does", async () => {
    let clock = 0;
    const chat = fakeChat();
    const card = session(chat, { now: () => clock, freshAfterMs: 30_000 });
    card.observe(toolCall("c1", "mastra_workspace_execute_command"));
    await settle();
    clock = 45_000;
    card.observe(stepFinish(true));
    card.observe(stepStart);
    card.observe(text("CS高円寺 10/22分、確認できました。ありがとうございます。"));
    card.observe(stepFinish(false));
    await card.finish({ kind: "done" });

    assert.ok(chat.log.filter((s) => s.id === "om_1").every((s) => !/<at /.test(shown(s))), "the step card names no one");
    const posts = chat.log.filter((s) => s.op === "post");
    assert.equal(posts.length, 2);
    assert.match(shown(posts[1]), /<at id=ou_alice><\/at>/, "the post Lark notifies on names the sender");
  });

  it("a DM reply doesn't mention anyone", async () => {
    const chat = fakeChat();
    const card = session(chat, { channel: dmTurn });
    card.observe(text("Here is the report you asked for."));
    card.observe(stepFinish(false));
    await card.finish({ kind: "done" });
    assert.equal(chat.log.length, 1);
    assert.doesNotMatch(shown(chat.log[0]), /<at /);
  });

  it("posts nothing for a turn that stays silent, even one that wrote to its memory", async () => {
    const chat = fakeChat();
    const card = session(chat);
    card.observe(toolCall("r", "add_reaction"));
    card.observe(toolCall("m", "updateWorkingMemory"));
    card.observe(stepFinish(false));
    await card.finish({ kind: "done" });
    assert.deepEqual(chat.log, []);
  });

  it("a memory write shows among the steps of a card that opens for something else", async () => {
    const chat = fakeChat();
    const card = session(chat);
    card.observe(toolCall("m", "updateWorkingMemory"));
    await settle();
    assert.deepEqual(chat.log, [], "a memory write alone doesn't open the card");
    card.observe(toolCall("c1", "brave_web_search"));
    await settle();
    assert.equal(chat.log.length, 1);
    assert.match(shown(chat.log[0]), /🧠 Updating memory/);
    card.observe(text("Here is the report you asked for."));
    card.observe(stepFinish(false));
    await card.finish({ kind: "done" });
    const final = shown(chat.log.at(-1));
    assert.match(final, /🧠 Updating memory/);
    assert.match(final, /✓ 2 steps · \d+s/);
  });

  it("a short reply is a single post with no footer", async () => {
    const chat = fakeChat();
    const card = session(chat);
    card.observe(text("Hi!"));
    await settle();
    assert.equal(chat.log.length, 0, "waits for more than a couple of words");
    card.observe(stepFinish(false));
    await card.finish({ kind: "done" });
    assert.deepEqual(
      chat.log.map((s) => s.op),
      ["post"],
    );
    assert.doesNotMatch(shown(chat.log[0]), /step|Working/);
  });

  it("throttles updates while the reply streams", async () => {
    const chat = fakeChat();
    const card = new LiveCardSession({ render: chat.render, requestContext: requestContext(), lang: "en", intervalMs: 40 });
    card.observe(text("A reply long enough to open the card right away."));
    for (let i = 0; i < 20; i += 1) card.observe(text(` more ${i}`));
    await settle();
    assert.equal(chat.log.length, 1, "first post right away, the rest held back");
    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.equal(chat.log.length, 2, "one coalesced edit after the interval");
    assert.match(shown(chat.log[1]), /more 19/);
    card.observe(stepFinish(false));
    await card.finish({ kind: "done" });
  });

  it("a reply after a long quiet stretch starts a new card, so it notifies", async () => {
    let clock = 0;
    const chat = fakeChat();
    const card = session(chat, { now: () => clock, freshAfterMs: 30_000 });
    card.observe(toolCall("c1", "mastra_workspace_execute_command"));
    await settle();
    clock = 45_000;
    card.observe(stepFinish(true));
    card.observe(stepStart);
    card.observe(text("All 3 reports are checked: two match, one is missing a receipt."));
    card.observe(stepFinish(false));
    await card.finish({ kind: "done" });

    const posts = chat.log.filter((s) => s.op === "post");
    assert.equal(posts.length, 2);
    const log = chat.log.filter((s) => s.id === "om_1").at(-1);
    assert.match(shown(log), /💻 Running a command/);
    assert.match(shown(log), /↓ Continued below/);
    const answer = chat.log.filter((s) => s.id === "om_2").at(-1);
    assert.match(shown(answer), /two match/);
    assert.match(shown(answer), /✓ 1 step · 45s/, "the footer covers the whole turn");
  });

  it("a reply too big for a card goes out as text, buttons under it", async () => {
    const chat = fakeChat();
    const card = session(chat);
    attachReplyButtons(requestContext(), [{ label: "Open", url: "https://example.com/o" }]);
    card.observe(toolCall("c1", "mastra_workspace_read_file"));
    await settle();
    card.observe(stepFinish(true));
    card.observe(text("長い報告です。".repeat(3_000)));
    card.observe(stepFinish(false));
    await card.finish({ kind: "done" });

    const last = chat.log.slice(-3);
    assert.equal(last[0]!.op, "edit", JSON.stringify(chat.log.map((s) => [s.op, s.id, shown(s).slice(0, 80)])));
    assert.match(shown(last[0]), /✓ 1 ステップ · \d+秒 · ↓ 回答は下に/, "in the reply's language");
    assert.doesNotMatch(shown(last[0]), /長い報告/);
    assert.equal(last[1]!.op, "post");
    assert.equal((last[1]!.message as { markdown: string }).markdown.length, "長い報告です。".length * 3_000);
    assert.match(shown(last[2]), /"default_url":"https:\/\/example.com\/o"/);
  });

  it("shows a run error on the card and drops the buttons", async () => {
    const chat = fakeChat();
    const card = session(chat);
    attachReplyButtons(requestContext(), [{ label: "Open", url: "https://example.com/o" }]);
    card.observe(toolCall("c1", "brave_web_search"));
    await card.finish({ kind: "error", message: liveCardErrorCopy(new Error('529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}')) });
    const final = shown(chat.log.at(-1));
    assert.match(final, /temporarily overloaded/);
    assert.match(
      liveCardErrorCopy(new Error('529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}'), "ja"),
      /一時的に混み合っていて/,
      "the error reads in the card's language",
    );
    assert.match(final, /1 step · \d+s/);
    assert.doesNotMatch(final, /open_url/);
    assert.match(final, /<at id=ou_alice><\/at>/, "an error is news for the sender");
  });

  it("a stopped turn keeps what it wrote", async () => {
    const chat = fakeChat();
    const card = session(chat);
    card.observe(text("Starting with the first of the five invoices…"));
    await card.finish({ kind: "stopped" });
    assert.match(shown(chat.log.at(-1)), /first of the five invoices/);
    assert.match(shown(chat.log.at(-1)), /⏹ Stopped · \d+s/);
  });

  it("a retired approval request finishes as an error", async () => {
    const chat = fakeChat();
    const card = session(chat);
    card.observe(toolCall("c1", "send_email"));
    card.observe({ type: "tool-call-approval", payload: { toolCallId: "c1", toolName: "send_email" } });
    card.observe(stepFinish(false));
    await card.finish({ kind: "done" });
    const final = shown(chat.log.at(-1));
    assert.match(final, /retired approval pause/);
    assert.doesNotMatch(final, /Waiting for approval/);
    assert.match(final, /✉️ Sending an email/);
    assert.match(final, /<at id=ou_alice><\/at>/, "an error needs the sender");
  });

  it("a steered DM continues in a new card under the new message", async () => {
    const chat = fakeChat();
    const card = session(chat);
    card.observe(text("Looking at last month's numbers for you now."));
    await settle();
    card.observe({ type: "data-user-message", payload: {} });
    card.observe(stepStart);
    card.observe(text("Switching to this week's numbers as you asked."));
    card.observe(stepFinish(false));
    await card.finish({ kind: "done" });
    assert.match(shown(chat.log.filter((s) => s.id === "om_1").at(-1)), /↓ Continued below/);
    assert.match(shown(chat.log.filter((s) => s.id === "om_2").at(-1)), /this week's numbers/);
  });

  it("progress_update's heads-up becomes the status line", async () => {
    const chat = fakeChat();
    const card = session(chat);
    assert.equal(noteLiveCard(requestContext(), "Checking all 40 receipts — a few minutes."), true);
    await settle();
    assert.match(shown(chat.log[0]), /⏳ Checking all 40 receipts — a few minutes\./);
    await card.finish({ kind: "done" });
    assert.equal(noteLiveCard(requestContext(), "late"), false, "a finished turn has no card to note on");
  });

  it("falls back to plain messages when Lark refuses the card", async () => {
    const chat = fakeChat({ failFirstCard: true });
    const card = session(chat);
    attachReplyButtons(requestContext(), [{ label: "Open", url: "https://example.com/o" }]);
    card.observe(toolCall("c1", "brave_web_search"));
    await settle();
    assert.equal(noteLiveCard(requestContext(), "x"), false, "no card to put a heads-up on");
    card.observe(text("The answer, as plain text."));
    card.observe(stepFinish(false));
    await card.finish({ kind: "done" });
    assert.equal(chat.log.length, 2);
    assert.equal((chat.log[0]!.message as { markdown: string }).markdown, "The answer, as plain text.");
    assert.match(shown(chat.log[1]), /"default_url":"https:\/\/example.com\/o"/);
  });

  it("says so when Lark refuses the reply outright, instead of pointing at nothing", async () => {
    // The live repro: "Run sleep 45…" — the card split after the long wait,
    // then every post quoting `sleep 45` came back 403.
    let clock = 0;
    const chat = fakeChat({ refuse: /sleep 45/ });
    const card = session(chat, { now: () => clock, freshAfterMs: 30_000 });
    card.observe(toolCall("c1", "mastra_workspace_execute_command"));
    await settle();
    clock = 50_000;
    card.observe(stepFinish(true));
    card.observe(stepStart);
    card.observe(text("Done — `sleep 45` completed successfully."));
    card.observe(stepFinish(false));
    await card.finish({ kind: "done" });
    assert.deepEqual(
      chat.log.map((s) => [s.op, s.id]),
      [
        ["post", "om_1"],
        ["edit", "om_1"],
        ["edit", "om_1"],
      ],
    );
    const final = shown(chat.log.at(-1));
    assert.match(final, /couldn't be delivered: Lark refused its content/);
    assert.match(final, /💻 Running a command/);
    assert.doesNotMatch(final, /Continued below/);
  });

  it("with no card to mark, the notice is a message of its own", async () => {
    const chat = fakeChat({ refuse: /sleep 45/ });
    const card = session(chat, { lang: "ja" });
    card.observe(text("完了しました — `sleep 45` は正常に終わりました。"));
    card.observe(stepFinish(false));
    await card.finish({ kind: "done" });
    assert.deepEqual(
      chat.log.map((s) => s.message),
      ["⚠️ この返信は配信できませんでした（Lark が内容を受け付けませんでした）。"],
    );
  });

  it("an edit Lark refuses still leaves the reply in the chat", async () => {
    const chat = fakeChat({ failEdit: true });
    const card = session(chat);
    card.observe(toolCall("c1", "brave_web_search"));
    await settle();
    card.observe(text("The answer is 42, from the census table."));
    card.observe(stepFinish(false));
    await card.finish({ kind: "done" });
    assert.equal(chat.log.length, 2);
    assert.equal((chat.log[1]!.message as { markdown: string }).markdown, "The answer is 42, from the census table.");
  });

  it("speaks the sender's language", async () => {
    const chat = fakeChat();
    const card = session(chat, { lang: "ja" });
    card.observe(toolCall("c1", "brave_web_search"));
    await settle();
    assert.match(shown(chat.log[0]), /🔎 ウェブを検索/);
    assert.match(shown(chat.log[0]), /作業中…/);
    card.observe(text("確認しました。問題ありません。"));
    card.observe(stepFinish(false));
    await card.finish({ kind: "done" });
    assert.match(shown(chat.log.at(-1)), /✓ 1 ステップ · \d+秒/);
  });
});

describe("closeLiveCardsOnShutdown", () => {
  it("ends an open card with what happened, and it stops taking updates", async () => {
    const chat = fakeChat();
    const s = session(chat, { lang: "ja" });
    s.observe(toolCall("t1", "mastra_workspace_execute_command"));
    await settle();

    assert.equal(await closeLiveCardsOnShutdown(), 1);
    const last = shown(chat.log.at(-1));
    assert.match(last, /エージェントコンピューターの再起動/);
    assert.match(last, /@ を付けて/);
    assert.equal(last.includes("作業中"), false);

    const edits = chat.log.length;
    s.observe(text("too late"));
    await settle();
    assert.equal(chat.log.length, edits);
    assert.equal(await closeLiveCardsOnShutdown(), 0, "a closed card isn't closed twice");
  });

  it("doesn't ask for an @-mention in a DM", async () => {
    const chat = fakeChat();
    session(chat, { channel: { ...turn, isDM: true } }).observe(toolCall("t1", "mastra_workspace_execute_command"));
    await settle();
    await closeLiveCardsOnShutdown();
    const last = shown(chat.log.at(-1));
    assert.match(last, /agent computer restarted/);
    assert.equal(last.includes("@-mention"), false);
  });

  it("starts a new card when the old one has sat quiet, so the person is pinged", async () => {
    let now = 1_000;
    const chat = fakeChat();
    const s = session(chat, { now: () => now, freshAfterMs: 30_000 });
    s.observe(toolCall("t1", "mastra_workspace_execute_command"));
    await settle();
    const posts = () => chat.log.filter((sent) => sent.op === "post").length;
    const before = posts();
    now += 60_000;
    await closeLiveCardsOnShutdown();
    assert.equal(posts(), before + 1);
  });

  it("tells a turn that hasn't shown anything yet too", async () => {
    const chat = fakeChat();
    session(chat);
    await closeLiveCardsOnShutdown();
    assert.match(shown(chat.log.at(-1)), /agent computer restarted/);
  });

  it("leaves other platforms' cards to their own recovery", async () => {
    const chat = fakeChat();
    new LiveCardSession({
      render: chat.render,
      requestContext: requestContext(chat.render),
      lang: "en",
      sink: { ...larkCardSink, closesOnShutdown: false },
      intervalMs: 0,
    });
    assert.equal(await closeLiveCardsOnShutdown(), 0);
    assert.equal(chat.log.length, 0);
  });

  it("doesn't hold the shutdown when Lark doesn't answer", async () => {
    const chat = fakeChat();
    chat.render.chatThread.post = () => new Promise(() => undefined);
    session(chat);
    const started = Date.now();
    assert.equal(await closeLiveCardsOnShutdown(20), 1);
    assert.ok(Date.now() - started < 1_000);
  });

  it("has nothing to do with no card open", async () => {
    assert.equal(await closeLiveCardsOnShutdown(), 0);
  });
});

describe("LiveCardRenderer", () => {
  const coreSpy = () => {
    const seen: string[] = [];
    return {
      seen,
      core: {
        id: "chat-channel-render",
        processOutputStream: async (args: { part: { type: string } }) => {
          seen.push(args.part.type);
          return args.part;
        },
      },
    };
  };

  it("keeps the reply text away from core on Lark, and turns an error into a quiet abort", async () => {
    const chat = fakeChat();
    const { seen, core } = coreSpy();
    const renderer = new LiveCardRenderer(core);
    assert.equal(renderer.id, "chat-channel-render");
    const state = {};
    const rc = requestContext(chat.render);
    for (const part of [
      { type: "start" },
      { type: "text-start" },
      text("Working through the files you sent over."),
      { type: "text-end" },
      { type: "error", payload: { error: new Error("socket hang up") } },
    ]) {
      await renderer.processOutputStream({ part, state, requestContext: rc });
    }
    assert.deepEqual(seen, ["start", "abort"]);
    // A run nobody dispatched through the channel isn't run again: the card ends with the error.
    assert.ok(shown(chat.log.at(-1)).includes(CONNECTION_DROPPED_NOTICE.en.slice(2)));
    assert.doesNotMatch(shown(chat.log.at(-1)), /socket hang up/);
  });

  describe("a Lark turn whose run fails", () => {
    /** A dispatched Lark turn: its request context is the one the run streams with. */
    const dispatched = (chat: ReturnType<typeof fakeChat>, action = "wake") => {
      const store = new Map<string, unknown>([
        ["channel", turn],
        ["__mastra_chat_channel_render", chat.render],
      ]);
      const rc = {
        get: (key: string) => store.get(key),
        set: (key: string, value: unknown) => void store.set(key, value),
        delete: (key: string) => store.delete(key),
      };
      const notes: string[] = [];
      const agent = {
        id: "bot",
        sendSignal: (signal: { contents: string }) => {
          notes.push(signal.contents);
          return {
            accepted: Promise.resolve(
              action === "wake" ? { action, output: { consumeStream: async () => undefined } } : { action },
            ),
          };
        },
      };
      rememberChannelDispatch(agent, { requestContext: rc, memory: { thread: "t1", resource: "r1" } });
      return { rc, notes };
    };
    const dropped = { type: "error", payload: { error: new TypeError("terminated") } };
    const wait = () => new Promise((resolve) => setTimeout(resolve, 20));

    beforeEach(() => {
      __clearChannelTurnRetries();
      __clearChannelTurnListeners();
      __setLarkTurnRetryDefaults({ settleMs: 0, noEndMs: 5_000 });
    });

    it("says it is trying again on a card already in the chat, without the half reply or the error", async () => {
      const chat = fakeChat();
      const { rc, notes } = dispatched(chat);
      const renderer = new LiveCardRenderer(coreSpy().core);
      const state = {};
      for (const part of [
        { type: "start" },
        toolCall("c1", "exa_web_search"),
        text("Here is what I found so far about the three suppliers"),
        dropped,
      ]) {
        await renderer.processOutputStream({ part, state, requestContext: rc });
      }
      const last = chat.log.at(-1);
      assert.equal(last?.op, "edit", "the card in the chat is rewritten, not a new one posted");
      assert.match(shown(last), /Trying again/);
      assert.match(shown(last), /Searching the web/, "the steps stay as the log of what ran");
      assert.doesNotMatch(shown(last), /three suppliers/, "the half reply goes: the second run answers in full");
      assert.doesNotMatch(shown(last), /❌|dropped|terminated/);
      assert.doesNotMatch(shown(last), /ou_alice/, "nobody is pinged for a retry");

      // The failed run ends, and the turn is run again.
      channelTurnEnded("bot", "lark", "om_1", false);
      await wait();
      assert.deepEqual(notes, [LARK_RETRY_NOTE]);

      // The second run streams with the same request context and draws its own card.
      const posts = chat.log.filter((entry) => entry.op === "post").length;
      const second = {};
      for (const part of [{ type: "start" }, text("All three suppliers can deliver by Friday."), stepFinish(false)]) {
        await renderer.processOutputStream({ part, state: second, requestContext: rc });
      }
      assert.equal(chat.log.filter((entry) => entry.op === "post").length, posts + 1);
      assert.match(shown(chat.log.at(-1)), /deliver by Friday/);
      assert.match(shown(chat.log.at(-1)), /ou_alice/, "the answer names the sender, as any reply in a group does");

      // A second failure is shown: a run is retried once.
      const third = {};
      await renderer.processOutputStream({ part: { type: "start" }, state: third, requestContext: rc });
      await renderer.processOutputStream({ part: dropped, state: third, requestContext: rc });
      assert.ok(shown(chat.log.at(-1)).includes(CONNECTION_DROPPED_NOTICE.en.slice(2)));
    });

    it("stays silent when nothing had been shown yet", async () => {
      const chat = fakeChat();
      const { rc, notes } = dispatched(chat);
      const renderer = new LiveCardRenderer(coreSpy().core);
      const state = {};
      // The connection went while the model was still thinking, or a few words in.
      for (const part of [{ type: "start" }, text("Let me"), dropped]) {
        await renderer.processOutputStream({ part, state, requestContext: rc });
      }
      assert.deepEqual(chat.log, []);
      channelTurnEnded("bot", "lark", "om_1", false);
      await wait();
      assert.deepEqual(notes, [LARK_RETRY_NOTE]);
      assert.deepEqual(chat.log, []);
    });

    it("posts the error after all when no second run could be started", async () => {
      const chat = fakeChat();
      const { rc } = dispatched(chat, "blocked");
      const renderer = new LiveCardRenderer(coreSpy().core);
      const state = {};
      for (const part of [{ type: "start" }, dropped]) {
        await renderer.processOutputStream({ part, state, requestContext: rc });
      }
      assert.equal(chat.log.length, 0);
      channelTurnEnded("bot", "lark", "om_1", false);
      await wait();
      assert.deepEqual(chat.log.map((entry) => entry.message), [CONNECTION_DROPPED_NOTICE.en]);
    });

    it("shows a refusal as before, and leaves a stopped turn alone", async () => {
      const chat = fakeChat();
      const { rc, notes } = dispatched(chat);
      const renderer = new LiveCardRenderer(coreSpy().core);
      const state = {};
      await renderer.processOutputStream({ part: { type: "start" }, state, requestContext: rc });
      await renderer.processOutputStream({
        part: { type: "error", payload: { error: new Error("This request was flagged for cyber_policy") } },
        state,
        requestContext: rc,
      });
      assert.match(shown(chat.log.at(-1)), /can't help with that request/);

      const stopped = fakeChat();
      const other = dispatched(stopped);
      const stoppedState = {};
      for (const part of [{ type: "start" }, toolCall("c1", "exa_web_search"), { type: "abort" }]) {
        await renderer.processOutputStream({ part, state: stoppedState, requestContext: other.rc });
      }
      assert.match(shown(stopped.log.at(-1)), /Stopped/);
      channelTurnEnded("bot", "lark", "om_1", false);
      await wait();
      assert.deepEqual([...notes, ...other.notes], []);
    });
  });

  it("draws the card in the language the run knows, else the conversation's", async () => {
    const chat = fakeChat();
    const { core } = coreSpy();
    const renderer = new LiveCardRenderer(core);
    const known = { get: (key: string) => (key === "locale" ? "ja" : requestContext(chat.render).get(key)) };
    const messageList = { getLatestUserContent: () => "Please check the invoices" };
    const state = {};
    await renderer.processOutputStream({ part: { type: "start" }, state, requestContext: known, messageList });
    await renderer.processOutputStream({
      part: { type: "error", payload: { error: new Error("Overloaded") } },
      state,
      requestContext: known,
      messageList,
    });
    assert.match(shown(chat.log.at(-1)), /一時的に混み合っていて/, "known locale wins over the message's English");

    const guessed = fakeChat();
    const guess = new LiveCardRenderer(coreSpy().core);
    const guessState = {};
    const rc = requestContext(guessed.render);
    await guess.processOutputStream({ part: { type: "start" }, state: guessState, requestContext: rc, messageList });
    await guess.processOutputStream({
      part: { type: "error", payload: { error: new Error("Overloaded") } },
      state: guessState,
      requestContext: rc,
      messageList,
    });
    assert.match(shown(guessed.log.at(-1)), /temporarily overloaded/);
  });

  it("leaves every other platform, and the kill switch, to core", async () => {
    for (const [platform, env] of [
      ["slack", undefined],
      ["lark", "off"],
    ] as const) {
      const previous = process.env.LARK_LIVE_CARD;
      if (env) process.env.LARK_LIVE_CARD = env;
      try {
        const chat = fakeChat();
        const { seen, core } = coreSpy();
        const renderer = new LiveCardRenderer(core);
        const rc = requestContext({ ...chat.render, platform });
        const state = {};
        await renderer.processOutputStream({ part: text("hello there, general kenobi"), state, requestContext: rc });
        await renderer.processOutputStream({ part: stepFinish(false), state, requestContext: rc });
        assert.deepEqual(seen, ["text-delta", "step-finish"], platform);
        assert.deepEqual(chat.log, []);
      } finally {
        if (previous === undefined) delete process.env.LARK_LIVE_CARD;
        else process.env.LARK_LIVE_CARD = previous;
      }
    }
  });
});

describe("helpers", () => {
  it("labels steps without arguments, hides card bookkeeping", () => {
    assert.equal(stepLabel("browser_goto", "en"), "🧭 Using the browser");
    assert.equal(stepLabel("mastra_workspace_write_file", "zh"), "✏️ 编辑文件");
    assert.equal(stepLabel("freee_list_deals", "en"), "⚙️ Freee List Deals");
    assert.equal(stepLabel("mastra_workspace_versions", "en"), "📄 Reading files");
    assert.equal(stepLabel("reply_buttons", "en"), null);
    assert.equal(stepLabel("updateWorkingMemory", "en"), "🧠 Updating memory");
    assert.equal(stepLabel("updateWorkingMemory", "ja"), "🧠 メモリを更新");
  });

  it("folds repeats and keeps the latest steps", () => {
    const steps = ["a", "a", "a", "b", "c", "d", "e", "f", "g"].map((label) => ({ label }));
    assert.deepEqual(compactSteps(steps, "en"), ["+1 more", "b", "c", "d", "e", "f", "g"]);
    assert.deepEqual(compactSteps([{ label: "a" }, { label: "a" }, { label: "b", error: true }], "en"), ["a ×2", "b ⚠️"]);
  });

  it("detects the language and formats durations", () => {
    assert.equal(detectCardLang("請求書を確認して"), "ja");
    assert.equal(detectCardLang("帮我查一下发票"), "zh");
    assert.equal(detectCardLang("check the invoices"), "en");
    assert.equal(detectCardLang("123 ✓"), null);
    assert.equal(detectCardLang("修正不要"), null, "kanji alone is Japanese and Chinese alike");
    assert.equal(detectCardLang("这个修正不要"), "zh", "a simplified-only character gives Chinese away");
    assert.equal(formatCardDuration(38_000, "en"), "38s");
    assert.equal(formatCardDuration(130_000, "en"), "2m 10s");
    assert.equal(formatCardDuration(130_000, "ja"), "2分10秒");
    assert.equal(formatCardDuration(3_780_000, "zh"), "1小时3分");
  });

  it("reads a kanji-only message in the conversation's language", () => {
    const turn = (latest: string | null, history: unknown[] = [], system: unknown[] = []) => ({
      getLatestUserContent: () => latest,
      get: { all: { db: () => history } },
      getAllSystemMessages: () => system,
    });
    const v2 = (role: string, text: string) => ({ role, content: { format: 2, parts: [{ type: "text", text }] } });
    const jaReply = v2("assistant", "新宿区役所通り横店 10/21分は、まだ登録していません。");

    assert.equal(turnCardLang(turn("修正不要", [jaReply, v2("user", "修正不要")])), "ja", "the store's own group speaks Japanese");
    assert.equal(turnCardLang(turn("好的", [v2("user", "帮我查一下发票")])), "zh");
    assert.equal(
      turnCardLang(turn("修正不要", [], [{ role: "system", content: "Agent computer context …" }, { role: "system", content: "あなたは入金確認エージェントです。" }])),
      "ja",
      "no history: the agent's own instructions",
    );
    assert.equal(turnCardLang(turn("修正不要", [], [{ role: "system", content: "You are a helpful agent." }])), "zh", "nothing to go on: kanji reads as Chinese");
    assert.equal(turnCardLang(turn("check the invoices", [jaReply])), "en", "a message that says its language wins");
    assert.equal(turnCardLang(turn(null)), "en");
    assert.equal(turnCardLang(undefined), "en");
    assert.equal(
      turnCardLang({ getLatestUserContent: () => "修正不要", get: { all: { db: () => { throw new Error("boom"); } } } }),
      "zh",
      "a message list that throws falls through",
    );
  });

  it("kill switch", () => {
    assert.equal(liveCardsEnabled({}), true);
    assert.equal(liveCardsEnabled({ LARK_LIVE_CARD: "off" }), false);
    assert.equal(liveCardsEnabled({ LARK_LIVE_CARD: "0" }), false);
    assert.equal(liveCardsEnabled({ LARK_LIVE_CARD: "on" }), true);
  });
});

it("a completed shared card persists tool results, errors and redaction", async () => {
  const { agentosCardSink } = await import("./agentos-card.js");
  const chat = fakeChat();
  const card = new LiveCardSession({ render: chat.render, requestContext: requestContext(chat.render), lang: "en", intervalMs: 0, sink: agentosCardSink });
  card.observe({ type: "tool-call", payload: { toolCallId: "one", toolName: "project_read", args: { page: "Plan.md", token: "private" } } });
  card.observe({ type: "tool-result", payload: { toolCallId: "one", result: { title: "Plan" } } });
  card.observe({ type: "tool-call", payload: { toolCallId: "two", toolName: "project_read", args: { page: "Missing.md" } } });
  card.observe({ type: "tool-error", payload: { toolCallId: "two", error: "Page not found" } });
  card.observe(text("Read Plan; Missing could not be found."));
  await card.finish({ kind: "done" });
  const message = chat.log.at(-1)!.message as { agentosCard: { state: string; activity: Array<{ status: string; input: string; result: string }> } };
  assert.equal(message.agentosCard.state, "done");
  assert.deepEqual(message.agentosCard.activity.map(a => a.status), ["done", "failed"]);
  assert.match(message.agentosCard.activity[0]!.result, /Plan/);
  assert.doesNotMatch(message.agentosCard.activity[0]!.input, /private/);
  assert.match(message.agentosCard.activity[1]!.result, /Page not found/);
});

it("a shared card shows a memory write but never what was written", async () => {
  const { agentosCardSink } = await import("./agentos-card.js");
  const chat = fakeChat();
  const card = new LiveCardSession({ render: chat.render, requestContext: requestContext(chat.render), lang: "ja", intervalMs: 0, sink: agentosCardSink });
  card.observe({ type: "tool-call", payload: { toolCallId: "m", toolName: "updateWorkingMemory", args: { memory: "# Notes\n- Prefers private-note" } } });
  card.observe({ type: "tool-result", payload: { toolCallId: "m", result: { success: true, memory: "private-note" } } });
  card.observe(text("下書きとして保存しました。公開はしていません。"));
  await card.finish({ kind: "done" });
  const message = chat.log.at(-1)!.message as { agentosCard: { steps: string[]; activity: Array<{ label: string; status: string; input?: string; result?: string }> } };
  assert.deepEqual(message.agentosCard.steps, ["🧠 メモリを更新"]);
  assert.deepEqual(message.agentosCard.activity, [{ id: "m", tool: "updateWorkingMemory", label: "🧠 メモリを更新", status: "done" }]);
  assert.doesNotMatch(JSON.stringify(chat.log), /private-note/);
});

describe("a teammate's progress on its agent_run step", () => {
  type AgentOsPost = { agentosCard: { activity?: Array<{ id: string; status: string; detail?: string }> } };
  const lastActivity = (chat: ReturnType<typeof fakeChat>) => (chat.log.at(-1)!.message as unknown as AgentOsPost).agentosCard.activity ?? [];

  async function teammateCard(lang: CardLang = "ja") {
    const { agentosCardSink } = await import("./agentos-card.js");
    const chat = fakeChat();
    let now = 1_000;
    let touched = 0;
    const sink = { ...agentosCardSink, touched: () => void (touched += 1) };
    const rc = requestContext(chat.render);
    const card = new LiveCardSession({ render: chat.render, requestContext: rc, lang, intervalMs: 0, sink, now: () => now });
    card.observe({ type: "tool-call", payload: { toolCallId: "run", toolName: "agent_run", args: { slug: "pm" } } });
    await settle();
    return {
      chat,
      card,
      rc,
      touched: () => touched,
      advance: (ms: number) => void (now += ms),
    };
  }

  it("shows on the working step, counts as the turn doing something, and redraws at most every 10 s", async () => {
    const { chat, rc, touched, advance } = await teammateCard();
    const before = touched();
    assert.equal(noteLiveCardDelegation(rc, "run", { queued: false, tool: "table_row_add", steps: 412 }), true);
    await settle();
    assert.equal(lastActivity(chat)[0]!.detail, "テーブルを操作 · 412 ステップ");
    const writes = chat.log.length;

    // A report inside the interval: the watchdog hears it, the card waits.
    assert.equal(noteLiveCardDelegation(rc, "run", { queued: false, tool: "table_row_add", steps: 413 }), true);
    await settle();
    assert.equal(chat.log.length, writes);
    assert.equal(touched(), before + 2);

    advance(DELEGATION_REDRAW_MS);
    noteLiveCardDelegation(rc, "run", { queued: false, tool: "table_query", steps: 420 });
    await settle();
    assert.equal(lastActivity(chat)[0]!.detail, "テーブルを操作 · 420 ステップ");
  });

  it("drops the line once the step ends, and ignores a step it doesn't have", async () => {
    const { chat, card, rc } = await teammateCard("en");
    noteLiveCardDelegation(rc, "run", { queued: true, tool: null, steps: 0 });
    await settle();
    assert.equal(lastActivity(chat)[0]!.detail, "Waiting for a free slot");
    card.observe({ type: "tool-result", payload: { toolCallId: "run", result: { status: "succeeded" } } });
    await settle();
    assert.equal(lastActivity(chat)[0]!.status, "done");
    assert.equal("detail" in lastActivity(chat)[0]!, false);
    assert.equal(noteLiveCardDelegation(rc, "run", { queued: false, tool: "web_search", steps: 3 }), false);
    assert.equal(noteLiveCardDelegation(rc, "other", { queued: false, tool: "web_search", steps: 3 }), false);
  });

  it("is a no-op on a Lark card, which draws no step lines", async () => {
    const chat = fakeChat();
    const rc = requestContext(chat.render);
    const card = new LiveCardSession({ render: chat.render, requestContext: rc, lang: "en", intervalMs: 0 });
    card.observe({ type: "tool-call", payload: { toolCallId: "run", toolName: "agent_run" } });
    await settle();
    const writes = chat.log.length;
    assert.equal(noteLiveCardDelegation(rc, "run", { queued: false, tool: "web_search", steps: 3 }), true);
    await settle();
    assert.equal(chat.log.length, writes);
  });

  it("words the line in the card's language", () => {
    assert.equal(delegationDetail({ queued: false, tool: null, steps: 0 }, "en"), "Starting");
    assert.equal(delegationDetail({ queued: false, tool: null, steps: 3 }, "en"), "3 steps");
    assert.equal(delegationDetail({ queued: false, tool: "progress_update", steps: 1 }, "en"), "1 step");
    assert.equal(delegationDetail({ queued: false, tool: "mastra_workspace_execute_command", steps: 7 }, "zh"), "运行命令 · 7 个步骤");
    assert.equal(delegationDetail({ queued: true, tool: "web_search", steps: 9 }, "ja"), "空きを待っています");
  });
});
