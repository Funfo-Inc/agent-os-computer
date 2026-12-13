import assert from "node:assert/strict";
import { test } from "node:test";

import { dedupeConversationMessages } from "@/components/chat/message-transforms";
import { commitRunFoldRegion, createRunFold } from "./run-fold";
import { composeHydratedTranscript } from "./transcript-compose";
import type { ChatMessage } from "@/components/shell/types";

/**
 * Rejoining a thread mid-run, end to end across the three modules that have
 * to agree: hydration's compose, the fold's region splice, and the transcript
 * dedupe. Each is unit-tested alone; the bugs this file guards against were
 * all in the seams between them — a committed partial surviving next to the
 * fold's copy, the live turn landing below a follow-up, tool cards being
 * pulled out of their interleaved position by a dedupe collapsing into a
 * hydrated duplicate.
 */

function ev(seq: number, frame: Record<string, unknown>): string {
  return `event: run-event\ndata: ${JSON.stringify({ seq })}\n\ndata: ${JSON.stringify(frame)}\n\n`;
}
const textDelta = (s: number, t: string) =>
  ev(s, { type: "text-delta", payload: { text: t } });
const toolStart = (s: number, id: string, name: string) =>
  ev(s, { type: "tool-call", payload: { toolCallId: id, toolName: name, args: {} } });
const toolResult = (s: number, id: string) =>
  ev(s, { type: "tool-result", payload: { toolCallId: id, result: { ok: true } } });

function shape(rows: ChatMessage[]): string[] {
  return rows.map((row) =>
    row.toolCall
      ? `tool:${row.toolCall.name}:${row.toolCall.status}`
      : `${row.role}:${row.body}`,
  );
}

/** The client's rejoin sequence, as the components actually run it. */
function rejoin(input: {
  committed: ChatMessage[];
  anchorId: string | null;
  runId: string;
  events: string[];
}): ChatMessage[] {
  const agentMsgId = `agent_reconnect_${input.runId}`;
  // 1. The attach path appends the turn's placeholder — the live turn always
  //    renders last.
  const placeholder: ChatMessage = {
    id: agentMsgId,
    author: "A",
    role: "agent",
    time: "10:03",
    body: "",
    status: "streaming",
    runId: input.runId,
  };
  const liveRegion = [...input.committed, placeholder].filter(
    (row: ChatMessage) => row.runId === input.runId,
  );

  // 2. Hydration composes committed + live region.
  const composed = composeHydratedTranscript({
    committed: input.committed,
    liveRegion,
    localTail: [],
    activeTurnAnchorId: input.anchorId,
    hasActiveRun: true,
  });

  // 3. The fold paints the turn into its region; dedupe runs on every commit.
  const fold = createRunFold({
    agentMsgId,
    agentName: "A",
    now: () => "10:00",
    runId: input.runId,
  });
  for (const event of input.events) fold.applyChunk(event);
  fold.finalize();
  return dedupeConversationMessages(
    commitRunFoldRegion(composed, agentMsgId, fold.rows()),
  );
}

const RUN_EVENTS = [
  textDelta(1, "Reading the file"),
  toolStart(2, "tc-1", "read_file"),
  toolResult(3, "tc-1"),
  textDelta(4, " — done."),
];

function user(id: string, body: string, time = "10:00"): ChatMessage {
  return { id, author: "You", role: "human", time, body };
}

test("a follow-up sent mid-run stays above the still-streaming turn", () => {
  // Mastra committed a PARTIAL copy of run1's turn (prose + a still-running
  // tool card) before the user sent the follow-up, so the partial sits ABOVE
  // u2 in storage order while the fold's complete copy is painted on rejoin.
  const committed: ChatMessage[] = [
    user("u1", "refactor this"),
    {
      id: "m-a:text:0",
      author: "A",
      role: "agent",
      time: "10:00",
      body: "Reading the file",
      status: "complete",
    },
    {
      id: "m-a:tool:tc-1",
      author: "A",
      role: "agent",
      time: "10:00",
      body: "",
      status: "complete",
      toolCall: { toolCallId: "tc-1", name: "read_file", status: "running" },
    },
    user("u2", "also add tests", "10:02"),
  ];

  const final = rejoin({ committed, anchorId: "u1", runId: "run1", events: RUN_EVENTS });

  assert.deepEqual(shape(final), [
    "human:refactor this",
    "human:also add tests",
    "agent:Reading the file",
    "tool:read_file:ok",
    "agent: — done.",
  ]);
  // The committed partial is gone, not merely reordered.
  assert.equal(
    final.some((row) => row.id === "m-a:text:0" || row.id === "m-a:tool:tc-1"),
    false,
  );
  // Exactly one card per tool call, still between the prose it ran between.
  const toolIds = final.filter((r) => r.toolCall).map((r) => r.toolCall!.toolCallId);
  assert.deepEqual(toolIds, ["tc-1"]);
});

test("the ordinary rejoin (no follow-up) is unchanged", () => {
  const committed: ChatMessage[] = [
    user("u1", "refactor this"),
    {
      id: "m-a:text:0",
      author: "A",
      role: "agent",
      time: "10:00",
      body: "Reading the file",
      status: "complete",
    },
  ];
  const final = rejoin({ committed, anchorId: "u1", runId: "run1", events: RUN_EVENTS });
  assert.deepEqual(shape(final), [
    "human:refactor this",
    "agent:Reading the file",
    "tool:read_file:ok",
    "agent: — done.",
  ]);
});

test("an earlier completed turn survives a rejoin to a later run", () => {
  const committed: ChatMessage[] = [
    user("u1", "first question"),
    {
      id: "m-a:text:0",
      author: "A",
      role: "agent",
      time: "10:00",
      body: "first answer",
      status: "complete",
    },
    user("u2", "refactor this", "10:02"),
    {
      id: "m-b:text:0",
      author: "A",
      role: "agent",
      time: "10:02",
      body: "Reading",
      status: "complete",
    },
  ];
  const final = rejoin({ committed, anchorId: "u2", runId: "run2", events: RUN_EVENTS });
  assert.deepEqual(shape(final), [
    "human:first question",
    "agent:first answer",
    "human:refactor this",
    "agent:Reading the file",
    "tool:read_file:ok",
    "agent: — done.",
  ]);
});

test("no anchor means nothing is dropped and the turn appends", () => {
  // A run with no correlated user message — a scheduled task, or a chat run
  // whose message Mastra has not committed yet. Guessing which committed rows
  // are "its" turn risks deleting a completed one, so we drop nothing.
  const committed: ChatMessage[] = [
    user("u1", "hello"),
    {
      id: "m-a:text:0",
      author: "A",
      role: "agent",
      time: "10:00",
      body: "hi",
      status: "complete",
    },
  ];
  const final = rejoin({ committed, anchorId: null, runId: "run9", events: RUN_EVENTS });
  // Nothing is dropped without an anchor: the completed reply survives and the
  // live turn appends after it.
  assert.deepEqual(shape(final), [
    "human:hello",
    "agent:hi",
    "agent:Reading the file",
    "tool:read_file:ok",
    "agent: — done.",
  ]);
});

test("a ticket run shows its kickoff message while memory is still empty", () => {
  // Mastra flushes a turn's user + assistant rows when the run ENDS, so for the
  // whole of a long ticket run the thread's committed transcript is empty. The
  // server hands over the dispatcher's kickoff text until the real row lands;
  // without it the user watches an agent work with no sign of what it was
  // asked. Observed live on 2026-08-20 (thread 81285053).
  const kickoff: ChatMessage = {
    id: "kickoff_task-run-1",
    author: "You",
    role: "human",
    time: "23:00",
    body: "スケジューラーによって自動でチケット実行が開始されました。",
  };
  const out = composeHydratedTranscript({
    committed: [],
    liveRegion: [
      {
        id: "agent_reconnect_task-run-1",
        author: "A",
        role: "agent",
        time: "23:00",
        body: "自動実行された日次ルーチンとして",
        status: "streaming",
        runId: "task-run-1",
      },
    ],
    localTail: [kickoff],
    // A ticket run answers no chat message, so it never has an anchor.
    activeTurnAnchorId: null,
    hasActiveRun: true,
  });
  assert.deepEqual(out.map((m) => m.id), [
    "kickoff_task-run-1",
    "agent_reconnect_task-run-1",
  ]);
});

test("the kickoff placeholder gives way to the committed row", () => {
  // Once memory carries the real user message the server stops sending
  // `kickoff`, so the transcript must not end up with both.
  const committed: ChatMessage[] = [
    {
      id: "mem-user-1",
      author: "You",
      role: "human",
      time: "23:00",
      body: "スケジューラーによって自動でチケット実行が開始されました。",
    },
    {
      id: "mem-assistant-1:text:0",
      author: "A",
      role: "agent",
      time: "23:05",
      body: "done",
      status: "complete",
    },
  ];
  const out = composeHydratedTranscript({
    committed,
    liveRegion: [],
    localTail: [],
    activeTurnAnchorId: null,
    hasActiveRun: false,
  });
  assert.deepEqual(out.map((m) => m.id), ["mem-user-1", "mem-assistant-1:text:0"]);
});
