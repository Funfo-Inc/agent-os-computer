import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import { activeLinePause, pauseLineChat } from "../line-pause.js";
import { linePauseSurface, linePauseTool, offersLinePause } from "./line-pause.js";

let root: string;
let savedRoot: string | undefined;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "line-pause-tool-"));
  savedRoot = process.env.MASTRA_ROOT;
  process.env.MASTRA_ROOT = root;
});

afterEach(() => {
  if (savedRoot === undefined) delete process.env.MASTRA_ROOT;
  else process.env.MASTRA_ROOT = savedRoot;
  rmSync(root, { recursive: true, force: true });
});

function contextReader(values: Record<string, unknown>) {
  return { get: (key: string) => values[key] };
}

const lineChat = (userId = "U1", userName = "Tanaka") =>
  contextReader({
    channel: { platform: "line", threadId: `line:${userId}`, messageId: "m1", isDM: true, userId, userName },
  });
const lineGroup = () =>
  contextReader({
    channel: { platform: "line", threadId: "line:Cgroup", messageId: "m1", isDM: false, userId: "U1", userName: "Tanaka" },
  });
const larkChat = () =>
  contextReader({ channel: { platform: "lark", threadId: "lark:oc_1", isDM: true, userId: "ou_1" } });
const webChat = () => contextReader({ session_id: "s1", user_id: "member-1" });
const taskRun = () => contextReader({ session_id: "s1", user_id: "member-1", trigger_kind: "schedule" });

async function run(input: unknown, requestContext: unknown, agentSlug = "support") {
  const execute = linePauseTool.execute as unknown as (i: unknown, c: unknown) => Promise<{
    ok: boolean;
    pause: { key: string; name: string | null } | null;
    pauses: { key: string }[];
    note: string;
  }>;
  return execute(input, { agent: { agentId: agentSlug }, requestContext });
}

describe("where line_pause works", () => {
  it("tells a LINE chat from the web app and from everything else", () => {
    assert.equal(linePauseSurface(lineChat()), "line");
    assert.equal(linePauseSurface(webChat()), "web");
    assert.equal(linePauseSurface(larkChat()), "other");
    assert.equal(linePauseSurface(taskRun()), "other");
  });
});

describe("which turns are offered line_pause", () => {
  it("every LINE chat, a visitor's included, whatever the agent lists", () => {
    assert.equal(offersLinePause(lineChat(), true), true);
  });

  it("the web app only for an agent with LINE connected", () => {
    assert.equal(offersLinePause(webChat(), true), true);
    assert.equal(offersLinePause(webChat(), false), false);
  });

  it("never a LINE group, another channel, a task or a delegated run", () => {
    assert.equal(offersLinePause(lineGroup(), true), false);
    assert.equal(offersLinePause(larkChat(), true), false);
    assert.equal(offersLinePause(taskRun(), true), false);
  });
});

describe("pause", () => {
  it("pauses the LINE chat it is called in, and only that one", async () => {
    const result = await run({ action: "pause" }, lineChat("U1"));
    assert.equal(result.ok, true);
    assert.equal(result.pause?.name, "Tanaka");
    assert.ok(activeLinePause(root, "support", "U1"));
    assert.equal(activeLinePause(root, "support", "U2"), null);
    assert.ok(!JSON.stringify(result).includes("U1"), "the LINE user id never reaches the model");
  });

  it("refuses outside a LINE chat", async () => {
    await assert.rejects(run({ action: "pause" }, webChat()), /only pause from inside the customer's own LINE chat/);
    await assert.rejects(run({ action: "pause" }, larkChat()), /only pause/);
    await assert.rejects(run({ action: "pause" }, taskRun()), /only pause/);
  });
});

describe("taking the chat back in LINE", () => {
  it("ends this chat's hand-over only, whatever key is passed", async () => {
    pauseLineChat(root, { agentSlug: "support", lineUserId: "U1", name: "Tanaka", by: "agent" });
    const other = pauseLineChat(root, { agentSlug: "support", lineUserId: "U2", name: "Sato", by: "agent" });
    const result = await run({ action: "resume", key: other.key }, lineChat("U1"));
    assert.equal(result.ok, true);
    assert.equal(activeLinePause(root, "support", "U1"), null);
    assert.ok(activeLinePause(root, "support", "U2"), "a customer can't end someone else's hand-over");
  });

  it("says so when the chat wasn't with staff", async () => {
    const result = await run({ action: "resume" }, lineChat("U1"));
    assert.equal(result.pause, null);
    assert.match(result.note, /wasn't with staff/);
  });
});

describe("the hand-over result", () => {
  it("points the agent at each later turn, and leaves no end time in the conversation", async () => {
    const result = await run({ action: "pause" }, lineChat("U1"));
    assert.match(result.note, /Each later turn's instructions say whether the chat is still with staff/);
    assert.ok(result.pause);
    assert.equal("until" in result.pause, false, "an end time here goes stale in the agent's history");
    assert.equal("key" in result.pause, false, "the key is for the web app");
    assert.equal(result.pause.name, "Tanaka");
  });

  it("leaves no end time when the agent takes the chat back either", async () => {
    pauseLineChat(root, { agentSlug: "support", lineUserId: "U1", name: "Tanaka", by: "agent" });
    const result = await run({ action: "resume" }, lineChat("U1"));
    assert.ok(result.pause);
    assert.equal("until" in result.pause, false);
  });

  it("still shows a member the key and the end, in the web app", async () => {
    pauseLineChat(root, { agentSlug: "support", lineUserId: "U1", name: "Tanaka", by: "agent" });
    const listed = await run({ action: "list" }, webChat());
    assert.ok(listed.pauses[0]?.key);
    assert.ok((listed.pauses[0] as { until?: string }).until);
  });
});

describe("list and resume by key", () => {
  it("list is for the web app only, never a LINE chat or another channel", async () => {
    await assert.rejects(run({ action: "list" }, lineChat()), /for team members in the web app/);
    await assert.rejects(run({ action: "list" }, larkChat()), /for team members in the web app/);
    await assert.rejects(run({ action: "resume", key: "x" }, larkChat()), /for team members in the web app/);
  });

  it("lists who is paused and resumes one early", async () => {
    pauseLineChat(root, { agentSlug: "support", lineUserId: "U1", name: "Tanaka", by: "agent" });
    pauseLineChat(root, { agentSlug: "support", lineUserId: "U2", name: "Sato", by: "agent" });
    const listed = await run({ action: "list" }, webChat());
    assert.equal(listed.pauses.length, 2);
    const tanaka = listed.pauses.find((entry) => (entry as { name?: string }).name === "Tanaka");
    assert.ok(tanaka);

    const resumed = await run({ action: "resume", key: tanaka.key }, webChat());
    assert.equal(resumed.ok, true);
    assert.equal(activeLinePause(root, "support", "U1"), null);
    assert.ok(activeLinePause(root, "support", "U2"));
  });

  it("only sees this agent's pauses", async () => {
    pauseLineChat(root, { agentSlug: "sales", lineUserId: "U1", name: null, by: "agent" });
    const listed = await run({ action: "list" }, webChat(), "support");
    assert.equal(listed.pauses.length, 0);
  });

  it("says so when the key is unknown", async () => {
    const result = await run({ action: "resume", key: "nope" }, webChat());
    assert.equal(result.ok, false);
    await assert.rejects(run({ action: "resume" }, webChat()), /needs the key/);
  });
});
