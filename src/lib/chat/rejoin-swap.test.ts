import assert from "node:assert/strict";
import { test } from "node:test";

import type { ChatMessage } from "@/components/shell/types";
import { pageLoadSeedRows, swapInRunCatchUp } from "./rejoin-swap";

const AGENT_MSG = "agent_reconnect_run1";

function row(id: string, body: string, extra: Partial<ChatMessage> = {}): ChatMessage {
  return { id, author: "A", role: "agent", time: "10:00", body, status: "complete", ...extra };
}
const human = (id: string, body: string): ChatMessage => ({ id, author: "You", role: "human", time: "10:00", body });

function shape(rows: ChatMessage[]): string[] {
  return rows.map((r) => `${r.role}:${r.body}`);
}

const swap = (messages: ChatMessage[], seedRows: ChatMessage[] | null) =>
  swapInRunCatchUp(messages, {
    runId: "run1",
    agentMsgId: AGENT_MSG,
    sessionId: "s1",
    agentName: "A",
    seedRows,
    time: "10:05",
  });

test("the reply as you left it gives way to the up-to-date catch-up in one step", () => {
  // What the thread still shows on coming back: the reply from before you left
  // (painted by the send path, so a different id scheme), cut mid-sentence.
  const shown = [
    human("u1", "write the report"),
    row("m_100_a_text_0", "Reading the sales sheet", { runId: "run1" }),
    row("m_100_a_tool_tc1", "", { runId: "run1", toolCall: { toolCallId: "tc1", name: "read_file", status: "running" } }),
    row("m_100_a_text_1", "Revenue was", { runId: "run1", status: "streaming" }),
  ];
  const seed = [
    row(`${AGENT_MSG}_text_0`, "Reading the sales sheet", { runId: "run1" }),
    row(`${AGENT_MSG}_tool_tc1`, "", { runId: "run1", toolCall: { toolCallId: "tc1", name: "read_file", status: "ok" } }),
    row(`${AGENT_MSG}_text_1`, "Revenue was up 12% in October.", { runId: "run1", status: "streaming" }),
  ];
  const next = swap(shown, seed);
  assert.deepEqual(shape(next), [
    "human:write the report",
    "agent:Reading the sales sheet",
    "agent:",
    "agent:Revenue was up 12% in October.",
  ]);
  assert.ok(next.every((r) => !r.id.startsWith("m_100_a")), "no leftover from before you left");
});

test("the 'thinking' placeholder shown while the run was looked up is replaced too", () => {
  const shown = [
    human("u1", "hi"),
    row("reconnect_pending_s1", "", { status: "streaming" }),
  ];
  const next = swap(shown, [row(`${AGENT_MSG}_text_0`, "Hello", { runId: "run1" })]);
  assert.deepEqual(shape(next), ["human:hi", "agent:Hello"]);
});

test("everything else in the thread is untouched, and another run's rows stay", () => {
  const shown = [
    human("u0", "earlier question"),
    row("committed-1", "earlier answer"),
    row("m_50_a_text_0", "other run", { runId: "run0" }),
    human("u1", "now"),
  ];
  const next = swap(shown, [row(`${AGENT_MSG}_text_0`, "Answer", { runId: "run1" })]);
  assert.deepEqual(shape(next), [
    "human:earlier question",
    "agent:earlier answer",
    "agent:other run",
    "human:now",
    "agent:Answer",
  ]);
});

test("without a snapshot the turn becomes a placeholder for the stream to fill", () => {
  const shown = [human("u1", "hi"), row("m_100_a_text_0", "Hel", { runId: "run1" })];
  const next = swap(shown, null);
  assert.deepEqual(shape(next), ["human:hi", "agent:"]);
  assert.equal(next.at(-1)!.id, AGENT_MSG);
  assert.equal(next.at(-1)!.status, "streaming");
});

const serverSnapshot = {
  rows: [row(`${AGENT_MSG}_text_0`, "Revenue was up", { runId: "run1", author: "", time: "", status: "streaming" })],
  cursor: { lastAppliedSeq: 40 } as never,
};

test("a page load paints the reply so far from the server's fold, in the agent's name", () => {
  const rows = pageLoadSeedRows({
    activeRun: { id: "run1", snapshot: serverSnapshot },
    localLiveRegion: [],
    agentName: "Lark",
    time: "22:15",
  });
  assert.deepEqual(shape(rows), ["agent:Revenue was up"]);
  assert.equal(rows[0].author, "Lark");
  assert.equal(rows[0].runId, "run1", "the attach's swap recognizes them by run");
});

test("a view already following the run keeps its own rows over the server's", () => {
  const rows = pageLoadSeedRows({
    activeRun: { id: "run1", snapshot: serverSnapshot },
    localLiveRegion: [row(`${AGENT_MSG}_text_0`, "Revenue was up 12%", { runId: "run1" })],
    agentName: "Lark",
    time: "22:15",
  });
  assert.deepEqual(rows, []);
});

test("no active run, or no snapshot, adds nothing", () => {
  const none = { localLiveRegion: [], agentName: "Lark", time: "22:15" };
  assert.deepEqual(pageLoadSeedRows({ ...none, activeRun: null }), []);
  assert.deepEqual(pageLoadSeedRows({ ...none, activeRun: { id: "run1" } }), []);
});
