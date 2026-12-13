import assert from "node:assert/strict";
import { bannedWords } from "./hosting-names.js";
import { afterEach, describe, it } from "node:test";

import type { ChannelHandler, ChannelHandlers } from "@mastra/core/channels";

import { __clearChannelTurnListeners, channelTurnEnded } from "./channel-turn-end.js";
import type { TurnRetryOutcome } from "./channel-turn-retry.js";
import {
  LINE_NOT_ANSWERED_PREFIX,
  LINE_RETRY_NOTE,
  LINE_RETRY_NOTE_PARTLY_SENT,
  createLineTurnFailures,
  failureReason,
  lineNotAnsweredNote,
} from "./line-turn-failure.js";

const AGENT = "support";
const THREAD = "line:Ucustomer1";
const OVERLOADED =
  '{"type":"error","sequence_number":79,"error":{"type":"server_error","code":"server_is_overloaded","message":"Our servers are currently overloaded. Please try again later."}}';

const tick = (ms = 15) => new Promise((resolve) => setTimeout(resolve, ms));

function setup(overrides: {
  isPublic?: boolean;
  withStaff?: boolean;
  sent?: boolean;
  retry?: TurnRetryOutcome[];
  /** Whether the note could be saved. */
  saved?: boolean;
  /** The message the newest dispatch carried; the turn's own unless a test says otherwise. */
  retryMessageId?: string | null;
} = {}) {
  const calls = {
    dropped: 0,
    held: [] as string[],
    retries: [] as string[],
    notes: [] as Array<{ threadId: string; note: string }>,
  };
  const outcomes = [...(overrides.retry ?? ["started"])];
  // Every message is dispatched, and the dispatch remembers the newest.
  let newest: string | null = null;
  const failures = createLineTurnFailures({
    agentSlug: AGENT,
    adapter: {
      decodeThreadId: (threadId) => ({ chatId: threadId.replace(/^line:/, "") }),
      dropHeld: () => {
        calls.dropped += 1;
      },
      withStaff: () => overrides.withStaff === true,
      sentSince: () => overrides.sent === true,
      holdReplies: (_threadId, messageId) => {
        calls.held.push(messageId);
      },
    },
    isPublicChat: () => overrides.isPublic !== false,
    saveNote: async (threadId, note) => {
      calls.notes.push({ threadId, note });
      return overrides.saved !== false;
    },
    retry: {
      messageId: () => (overrides.retryMessageId === undefined ? newest : overrides.retryMessageId),
      run: async (_threadId, note) => {
        calls.retries.push(note);
        return outcomes.shift() ?? "unavailable";
      },
    },
    settleMs: 1,
    noEndMs: 40,
  });
  const inner: ChannelHandler = async () => {};
  const handlers = failures.wrap({ onDirectMessage: inner } as ChannelHandlers);
  const receive = async (messageId: string, text = "注文が印刷されません", isDM = true) => {
    const handler = handlers.onDirectMessage as ChannelHandler;
    newest = messageId;
    await handler(
      { id: THREAD, isDM } as never,
      { id: messageId, text, author: { userId: "Ucustomer1", fullName: "山田 太郎" } } as never,
      (async () => {}) as never,
      {} as never,
    );
  };
  const end = (messageId: string, saved = false) => channelTurnEnded(AGENT, "line", messageId, saved);
  return { failures, calls, receive, end };
}

afterEach(() => {
  __clearChannelTurnListeners();
});

describe("a failed LINE turn on a public account", () => {
  it("sends nothing, drops the held half-answer, and runs the turn again", async () => {
    const { failures, calls, receive, end } = setup();
    await receive("m1");
    assert.equal(failures.intercept(THREAD, OVERLOADED), true);
    assert.equal(calls.dropped, 1);
    end("m1");
    await tick();
    assert.deepEqual(calls.retries, [LINE_RETRY_NOTE]);
    // The second run's posts are held for one reply, like the first run's.
    assert.deepEqual(calls.held, ["m1"]);
    assert.deepEqual(calls.notes, []);
  });

  it("saves a note in the chat when the second run fails too, and sends the customer nothing", async () => {
    const { failures, calls, receive, end } = setup();
    await receive("m1");
    failures.intercept(THREAD, OVERLOADED);
    end("m1");
    await tick();
    // The second run reports under the same message, and fails the same way.
    assert.equal(failures.intercept(THREAD, OVERLOADED), true);
    end("m1");
    await tick();
    assert.equal(calls.retries.length, 1);
    assert.deepEqual(calls.notes, [
      {
        threadId: THREAD,
        note: lineNotAnsweredNote("server_is_overloaded: Our servers are currently overloaded. Please try again later."),
      },
    ]);
    assert.ok(calls.notes[0]?.note.startsWith(LINE_NOT_ANSWERED_PREFIX));
  });

  it("sends the customer nothing even when the note can't be saved", async () => {
    const { failures, calls, receive, end } = setup({ saved: false });
    await receive("m1");
    failures.intercept(THREAD, OVERLOADED);
    end("m1");
    await tick();
    assert.equal(failures.intercept(THREAD, OVERLOADED), true);
    end("m1");
    await tick();
    assert.equal(calls.notes.length, 1);
  });

  it("leaves a turn that was answered alone, and counts the next failure afresh", async () => {
    const { failures, calls, receive, end } = setup({ retry: ["started", "started"] });
    await receive("m1");
    failures.intercept(THREAD, OVERLOADED);
    end("m1");
    await tick();
    // The second run answered.
    end("m1", true);
    await tick();
    assert.equal(calls.notes.length, 0);
    // A later message fails once: it gets its own second run, not a note.
    await receive("m2");
    failures.intercept(THREAD, OVERLOADED);
    end("m2");
    await tick();
    assert.equal(calls.retries.length, 2);
    assert.equal(calls.notes.length, 0);
  });

  it("does nothing more when a newer message already has a run", async () => {
    const { failures, calls, receive, end } = setup({ retry: ["superseded"] });
    await receive("m1");
    failures.intercept(THREAD, OVERLOADED);
    end("m1");
    await tick();
    assert.equal(calls.retries.length, 1);
    assert.deepEqual(calls.held, []);
    assert.equal(calls.notes.length, 0);
  });

  it("goes straight to the note when the turn can't be run again", async () => {
    const { failures, calls, receive, end } = setup({ retry: ["unavailable"] });
    await receive("m1");
    failures.intercept(THREAD, OVERLOADED);
    end("m1");
    await tick();
    assert.equal(calls.notes.length, 1);
  });

  it("tells the second run when part of the answer had already gone out", async () => {
    const { failures, calls, receive, end } = setup({ sent: true });
    await receive("m1");
    failures.intercept(THREAD, OVERLOADED);
    end("m1");
    await tick();
    assert.deepEqual(calls.retries, [LINE_RETRY_NOTE_PARTLY_SENT]);
  });

  it("handles an error that arrives after the run's end was reported", async () => {
    const { failures, calls, receive, end } = setup();
    await receive("m1");
    end("m1");
    failures.intercept(THREAD, OVERLOADED);
    await tick();
    assert.equal(calls.retries.length, 1);
  });

  it("still retries when no end of the run is ever reported", async () => {
    const { failures, calls, receive } = setup();
    await receive("m1");
    failures.intercept(THREAD, OVERLOADED);
    await tick(10);
    assert.equal(calls.retries.length, 0);
    await tick(60);
    assert.equal(calls.retries.length, 1);
  });

  it("runs again under the message that joined the running turn", async () => {
    const { failures, calls, receive, end } = setup();
    await receive("m1", "写真を送ります");
    await receive("m2", "この画面です");
    failures.intercept(THREAD, OVERLOADED);
    end("m1");
    await tick();
    // The second run carries the newest dispatch, so its reply is held and
    // its end is reported under that message.
    assert.deepEqual(calls.held, ["m2"]);
    failures.intercept(THREAD, OVERLOADED);
    end("m2");
    await tick();
    assert.equal(calls.retries.length, 1);
    assert.equal(calls.notes.length, 1);
  });

  it("never runs a previous turn again for a message whose own dispatch failed", async () => {
    const { failures, calls, receive, end } = setup({ retryMessageId: "m0" });
    await receive("m1");
    failures.intercept(THREAD, OVERLOADED);
    end("m1");
    await tick();
    assert.equal(calls.retries.length, 0);
    assert.equal(calls.notes.length, 1);
  });
});

describe("where a failed LINE turn is left as it was", () => {
  it("lets the error post through on a private account", async () => {
    const { failures, calls, receive, end } = setup({ isPublic: false });
    await receive("m1");
    assert.equal(failures.intercept(THREAD, OVERLOADED), false);
    end("m1");
    await tick();
    assert.equal(calls.dropped, 0);
    assert.equal(calls.retries.length, 0);
  });

  it("lets a provider's refusal of the message through, with no second attempt", async () => {
    const { failures, calls, receive, end } = setup();
    await receive("m1");
    const refused =
      '{"type":"error","error":{"type":"invalid_request_error","code":"cyber_policy","message":"This request has been flagged."}}';
    assert.equal(failures.intercept(THREAD, refused), false);
    end("m1");
    await tick();
    assert.equal(calls.dropped, 0);
    assert.equal(calls.retries.length, 0);
    assert.equal(calls.notes.length, 0);
  });

  it("swallows the error of a turn that is with staff and does nothing else", async () => {
    const { failures, calls, receive, end } = setup({ withStaff: true });
    await receive("m1");
    assert.equal(failures.intercept(THREAD, OVERLOADED), true);
    end("m1");
    await tick();
    assert.equal(calls.retries.length, 0);
    assert.equal(calls.notes.length, 0);
  });
});

describe("failureReason", () => {
  it("keeps the provider's code and sentence", () => {
    assert.equal(
      failureReason(OVERLOADED),
      "server_is_overloaded: Our servers are currently overloaded. Please try again later.",
    );
  });

  it("names no model and no Agent OS internals in the note", () => {
    assert.doesNotMatch(lineNotAnsweredNote("x"), bannedWords("gpt", "codex", "openai", "mastra"));
  });

  it("falls back to the raw text, shortened", () => {
    assert.equal(
      failureReason('Agent stream finished with finishReason "other" without producing any output'),
      'Agent stream finished with finishReason "other" without producing any output',
    );
    assert.equal(failureReason("x".repeat(400)).length, 301);
  });
});
