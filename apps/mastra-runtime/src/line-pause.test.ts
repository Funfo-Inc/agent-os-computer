import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import type { ChannelHandlers } from "@mastra/core/channels";

import {
  LINE_NOT_WITH_STAFF_NOTE,
  LINE_PAUSE_QUIET_MS,
  LINE_UNSENT_NOTE,
  activeLinePause,
  endLinePause,
  extendLinePause,
  lineHandoverNote,
  listLinePauses,
  noteUnsentLineReply,
  pauseLineChat,
  resumeLinePause,
  unsentLineReplyNoter,
  withLineHandoverGate,
} from "./line-pause.js";

let root: string;
const T0 = Date.parse("2026-11-17T03:00:00Z");
const HOUR = 60 * 60 * 1000;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "line-pause-"));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const pause = (lineUserId = "U1", now = T0, agentSlug = "support") =>
  pauseLineChat(root, { agentSlug, lineUserId, name: "Tanaka", by: "agent" }, now);

describe("the pause file", () => {
  it("lasts three hours", () => {
    assert.equal(LINE_PAUSE_QUIET_MS, 3 * HOUR);
    pause();
    assert.ok(activeLinePause(root, "support", "U1", T0 + 3 * HOUR - 1));
    assert.equal(activeLinePause(root, "support", "U1", T0 + 3 * HOUR), null);
  });

  it("quiets only that customer, on that agent", () => {
    pause();
    assert.equal(activeLinePause(root, "support", "U2", T0 + 1), null);
    assert.equal(activeLinePause(root, "sales", "U1", T0 + 1), null);
  });

  it("starts the three hours over when the customer writes again", () => {
    pause();
    extendLinePause(root, "support", "U1", T0 + 2 * HOUR);
    assert.ok(activeLinePause(root, "support", "U1", T0 + 4 * HOUR));
    assert.equal(activeLinePause(root, "support", "U1", T0 + 5 * HOUR), null);
  });

  it("does not bring an ended pause back when the customer writes after it", () => {
    pause();
    assert.equal(extendLinePause(root, "support", "U1", T0 + 4 * HOUR), null);
    assert.equal(activeLinePause(root, "support", "U1", T0 + 4 * HOUR), null);
  });

  it("keeps the key and start of a pause that is paused again", () => {
    const first = pause();
    const again = pause("U1", T0 + HOUR);
    assert.equal(again.key, first.key);
    assert.equal(again.pausedAt, first.pausedAt);
    assert.equal(again.until, new Date(T0 + HOUR + 3 * HOUR).toISOString());
  });

  it("lists running pauses by key and never shows the LINE user id", () => {
    pause("U1", T0);
    pause("U2", T0 + 1000);
    const listed = listLinePauses(root, "support", T0 + 2000);
    assert.equal(listed.length, 2);
    assert.ok(!JSON.stringify(listed).includes("U1"));
    assert.equal(listed[0]?.pausedAt, new Date(T0 + 1000).toISOString());
  });

  it("resumes one customer by key and leaves the others paused", () => {
    const first = pause("U1");
    pause("U2");
    assert.equal(resumeLinePause(root, "support", first.key, T0 + 1)?.key, first.key);
    assert.equal(activeLinePause(root, "support", "U1", T0 + 2), null);
    assert.ok(activeLinePause(root, "support", "U2", T0 + 2));
    assert.equal(resumeLinePause(root, "support", first.key, T0 + 3), null);
  });

  it("drops ended pauses from the file when it next writes", () => {
    pause("U1", T0);
    pause("U2", T0 + 4 * HOUR);
    const stored = JSON.parse(readFileSync(join(root, ".funfo", "line-pauses.json"), "utf8"));
    assert.deepEqual(Object.keys(stored.support), ["U2"]);
  });

  it("is readable by its owner only", () => {
    pause();
    assert.equal(statSync(join(root, ".funfo", "line-pauses.json")).mode & 0o777, 0o600);
  });

  it("reads a broken file as nobody paused, so the account never goes silent", () => {
    mkdirSync(join(root, ".funfo"), { recursive: true });
    writeFileSync(join(root, ".funfo", "line-pauses.json"), "{not json");
    assert.equal(activeLinePause(root, "support", "U1", T0), null);
    writeFileSync(
      join(root, ".funfo", "line-pauses.json"),
      JSON.stringify({ support: { U1: { key: "k", until: "soon" } } }),
    );
    assert.equal(activeLinePause(root, "support", "U1", T0), null);
  });
});

describe("taking a chat back", () => {
  it("ends that customer's hand-over and no one else's", () => {
    pause("U1");
    pause("U2");
    assert.ok(endLinePause(root, "support", "U1", T0 + 1));
    assert.equal(activeLinePause(root, "support", "U1", T0 + 2), null);
    assert.ok(activeLinePause(root, "support", "U2", T0 + 2));
    assert.equal(endLinePause(root, "support", "U1", T0 + 3), null);
  });
});

describe("the hand-over note in the agent's instructions", () => {
  it("says the chat is with staff, nothing is sent, and when to take it back", () => {
    const note = lineHandoverNote(pause());
    assert.match(note, /with your team's staff since 2026-11-17T03:00:00.000Z/);
    assert.match(note, /Nothing you write in this turn reaches the customer/);
    assert.match(note, /`line_pause` with `resume` FIRST/);
    assert.match(note, /can't see their side/);
  });
});

describe("the note when the chat is not with staff", () => {
  it("says replies are sent and an earlier hand-over is history", () => {
    assert.match(LINE_NOT_WITH_STAFF_NOTE, /not handed to your team's staff, so what you write is sent/);
    assert.match(LINE_NOT_WITH_STAFF_NOTE, /Any earlier hand-over in this conversation has ended/);
    assert.match(LINE_NOT_WITH_STAFF_NOTE, /`line_pause` results above that say otherwise are history/);
  });
});

type Saved = { threadId: string; resourceId: string; role: string; content: { content: string } };

function fakeStorage(thread: { id: string; resourceId: string } | null) {
  const saved: Saved[] = [];
  const filters: unknown[] = [];
  const storage = {
    async getStore() {
      return {
        async listThreads(input: { filter: unknown }) {
          filters.push(input.filter);
          return { threads: thread ? [{ ...thread, metadata: {} }] : [] };
        },
        async saveMessages(input: { messages: Saved[] }) {
          saved.push(...input.messages);
          return { messages: input.messages };
        },
      };
    },
  };
  return { storage: storage as never, saved, filters };
}

describe("a reply that was not sent", () => {
  it("is noted in the customer's conversation", async () => {
    const { storage, saved, filters } = fakeStorage({ id: "thread-1", resourceId: "res-1" });
    const ok = await noteUnsentLineReply({ storage, agentSlug: "support", externalThreadId: "line:U1", now: T0 });
    assert.equal(ok, true);
    assert.equal(saved.length, 1);
    assert.equal(saved[0]?.threadId, "thread-1");
    assert.equal(saved[0]?.resourceId, "res-1");
    assert.equal(saved[0]?.role, "assistant");
    assert.equal(saved[0]?.content.content, LINE_UNSENT_NOTE);
    assert.deepEqual(filters[0], {
      metadata: { channel_platform: "line", channel_externalThreadId: "line:U1", channel_ownerId: "support" },
    });
  });

  it("has nowhere to go without a conversation", async () => {
    const { storage, saved } = fakeStorage(null);
    assert.equal(await noteUnsentLineReply({ storage, agentSlug: "support", externalThreadId: "line:U1" }), false);
    assert.equal(saved.length, 0);
  });

  it("makes one note for several posts of a turn", async () => {
    const { storage, saved } = fakeStorage({ id: "thread-1", resourceId: "res-1" });
    const note = unsentLineReplyNoter({ storage, agentSlug: "support", delayMs: 20 });
    note({ lineUserId: "U1", threadId: "line:U1" });
    note({ lineUserId: "U1", threadId: "line:U1" });
    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.equal(saved.length, 1);
  });
});

describe("the hand-over gate", () => {
  function gateFor(now: number) {
    const ran: string[] = [];
    const turns: Array<{ threadId: string; quiet: boolean }> = [];
    const inner: ChannelHandlers = {
      onDirectMessage: async (_thread, message) => {
        ran.push(message.author?.userId ?? "?");
      },
      onMention: false,
    };
    const gated = withLineHandoverGate(inner, {
      agentSlug: "support",
      root,
      adapter: { beginTurn: (threadId, quiet) => turns.push({ threadId, quiet }) },
      now: () => now,
    });
    const send = (userId: string) =>
      (gated.onDirectMessage as (...args: unknown[]) => Promise<void>)(
        { id: `line:${userId}` },
        { id: `m-${userId}`, text: "hello", author: { userId } },
        async () => {
          ran.push("default");
        },
        {},
      );
    return { gated, send, ran, turns };
  }

  it("lets every message reach the agent, a customer with staff included", async () => {
    pause("U1", T0);
    const { send, ran } = gateFor(T0 + HOUR);
    await send("U1");
    await send("U2");
    assert.deepEqual(ran, ["U1", "U2"]);
  });

  it("starts a quiet turn only for a customer with staff", async () => {
    pause("U1", T0);
    const { send, turns } = gateFor(T0 + HOUR);
    await send("U1");
    await send("U2");
    assert.deepEqual(turns, [
      { threadId: "line:U1", quiet: true },
      { threadId: "line:U2", quiet: false },
    ]);
  });

  it("starts the three hours over on each message from them", async () => {
    pause("U1", T0);
    const { send } = gateFor(T0 + 2 * HOUR);
    await send("U1");
    assert.ok(activeLinePause(root, "support", "U1", T0 + 4 * HOUR));
  });

  it("answers normally once the hand-over has ended", async () => {
    pause("U1", T0);
    const { send, turns } = gateFor(T0 + 3 * HOUR);
    await send("U1");
    assert.deepEqual(turns, [{ threadId: "line:U1", quiet: false }]);
  });

  it("keeps a disabled handler disabled", () => {
    const { gated } = gateFor(T0);
    assert.equal(gated.onMention, false);
  });

  it("leaves a LINE group alone, and doesn't touch the sender's hand-over from it", async () => {
    pause("U1", T0);
    const { gated, ran, turns } = gateFor(T0 + 2 * HOUR);
    await (gated.onDirectMessage as (...args: unknown[]) => Promise<void>)(
      { id: "line:Cgroup", isDM: false },
      { id: "m-group", text: "@bot hi", author: { userId: "U1" } },
      async () => {},
      {},
    );
    assert.deepEqual(ran, ["U1"]);
    assert.deepEqual(turns, []);
    assert.equal(activeLinePause(root, "support", "U1", T0 + 3 * HOUR), null, "the 3 hours did not start over");
  });
});
