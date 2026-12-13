import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import { __clearChannelTurnListeners, channelTurnEnded } from "./channel-turn-end.js";
import { groupContextStatusFor, resetGroupContextStatusForTests, type GroupMessageLike } from "./lark-group-thread.js";
import { createFileLineGroupLog, type LineGroupLog } from "./line-group-log.js";
import { createLineGroupThread, resetLineGroupTurnsForTests } from "./line-group-thread.js";

const GROUP = `C${"a".repeat(32)}`;
const BASE = 1_000_000;
const groupThread = { id: `line:${GROUP}`, channelId: `line:${GROUP}`, isDM: false };

function mention(id: string, at: number, text = "what time is lunch?"): GroupMessageLike {
  return {
    id,
    text,
    author: { userId: "U2", fullName: "Ren" },
    metadata: { dateSent: new Date(at) },
    attachments: [],
  };
}

describe("LINE group mentions", () => {
  let root: string;
  let log: LineGroupLog;
  const names: Record<string, string> = { U1: "Aoi", U2: "Ren" };
  const prepare = () =>
    createLineGroupThread({
      agentSlug: "lin",
      log,
      resolveName: async (_chat, userId) => names[userId] ?? null,
      now: () => BASE + 100,
    });
  const said = async (id: string, at: number, text: string, senderId: string | null = "U1") =>
    log.append(GROUP, { id, at, senderId, text });
  const left = async () => (await log.since(GROUP, null, Number.MAX_SAFE_INTEGER, "")).map((e) => e.id);

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "line-group-thread-"));
    log = createFileLineGroupLog({ rootDir: root, agentSlug: "lin", now: () => BASE + 100 });
    resetLineGroupTurnsForTests();
    resetGroupContextStatusForTests();
    __clearChannelTurnListeners();
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("leaves a 1-on-1 chat alone", async () => {
    const turn = await prepare().prepare({ id: "line:U1", channelId: "line:U1", isDM: true }, mention("m", BASE));
    assert.equal(turn, null);
  });

  it("puts what the group said above the mention, oldest first, with names", async () => {
    await said("a", BASE + 1, "lunch at noon?");
    await said("b", BASE + 2, "[photo]", null);
    await said("m", BASE + 3, "@Lin what time is lunch?", "U2");
    const message = mention("m", BASE + 3);
    const turn = await prepare().prepare(groupThread, message);
    assert.ok(turn);
    assert.equal(turn.thread, groupThread);
    await turn.finish(true);
    assert.match(message.text, /^\[Group context — 2 messages in this LINE group since your previous turn/);
    assert.match(message.text, /· Aoi: lunch at noon\?\n- .* · someone: \[photo\]\n\[End of group context\]\n\nwhat time is lunch\?$/);
    assert.deepEqual(groupContextStatusFor("m"), { kind: "included", count: 2, firstWindow: false, truncated: false });
  });

  it("says nothing was posted when the log is empty", async () => {
    const message = mention("m", BASE + 3);
    const turn = await prepare().prepare(groupThread, message);
    await turn!.finish(true);
    assert.equal(message.text, "what time is lunch?");
    assert.deepEqual(groupContextStatusFor("m"), { kind: "empty", firstWindow: false });
  });

  it("clears what a saved turn carried, and keeps what came after", async () => {
    await said("a", BASE + 1, "one");
    await said("m", BASE + 3, "@Lin hi", "U2");
    const turn = await prepare().prepare(groupThread, mention("m", BASE + 3));
    await turn!.finish(true);
    await said("c", BASE + 5, "after");
    channelTurnEnded("lin", "line", "m", true);
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.deepEqual(await left(), ["c"]);
  });

  it("keeps everything when the turn wasn't saved, so the next mention gets it again", async () => {
    await said("a", BASE + 1, "one");
    const turn = await prepare().prepare(groupThread, mention("m", BASE + 3));
    await turn!.finish(true);
    channelTurnEnded("lin", "line", "m", false);
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.deepEqual(await left(), ["a"]);
  });

  it("a mention while a turn is out gets only what came after the running one", async () => {
    const preparer = prepare();
    await said("a", BASE + 1, "one");
    await said("m1", BASE + 2, "@Lin first", "U2");
    const first = await preparer.prepare(groupThread, mention("m1", BASE + 2));
    await first!.finish(true);
    await said("b", BASE + 3, "two");
    const second = mention("m2", BASE + 4);
    const turn = await preparer.prepare(groupThread, second);
    await turn!.finish(true);
    assert.match(second.text, /1 message in this LINE group/);
    assert.match(second.text, /Aoi: two/);
    assert.doesNotMatch(second.text, /one/);
  });

  it("a failed dispatch doesn't clear the log or block the next mention", async () => {
    await said("a", BASE + 1, "one");
    const preparer = prepare();
    const turn = await preparer.prepare(groupThread, mention("m1", BASE + 2));
    await turn!.finish(false);
    channelTurnEnded("lin", "line", "m1", true); // no longer listened to
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.deepEqual(await left(), ["a"]);
    const next = mention("m2", BASE + 3);
    await (await preparer.prepare(groupThread, next))!.finish(true);
    assert.match(next.text, /Aoi: one/);
  });
});
