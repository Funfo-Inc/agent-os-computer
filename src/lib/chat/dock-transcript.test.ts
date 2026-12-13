import assert from "node:assert/strict";
import { test } from "node:test";

import { composeAssistantErrorBody } from "@/components/chat/message-transforms";
import { collapseTemplateBlocks, TEMPLATE_BLOCK_TAGS } from "@/components/chat/slash-command-templates";
import type { ChatMessage } from "@/components/shell/types";

import {
  chatRowsToDockMessages,
  dockBodyToChatTurn,
  DOCK_REPLY_INSTRUCTION,
  liveRunToDockMessage,
  workingDockMessage,
  type StoredChatRow,
} from "./dock-transcript";

const agent = { id: "agent-1", slug: "project-manager", name: "Project Manager" };
const at = "2026-10-13T10:00:00.000Z";

function user(id: string, content: string, extra: Partial<StoredChatRow> = {}): StoredChatRow {
  return { id, role: "user", content, created_at: at, ...extra };
}

function text(id: string, content: string): StoredChatRow {
  return { id, role: "assistant", content, created_at: at };
}

function tool(id: string, name: string, input?: unknown): StoredChatRow {
  return { id, role: "assistant", content: "", created_at: at, tool_call: { name, input } };
}

test("keeps only each turn's final text, dropping tool calls and narration", () => {
  const messages = chatRowsToDockMessages(
    [
      user("u1", "Set up AI Radar"),
      text("a1:text:0", "The setup is confirmed."),
      tool("a1:tool:t1", "project_create"),
      text("a1:text:2", "AI Radar has been created."),
      tool("a1:tool:t2", "updateWorkingMemory"),
      text("a1:text:4", "Created **AI Radar**. It's ready."),
    ],
    { agent, callerUserId: "me" },
  );
  assert.deepEqual(
    messages.map((m) => [m.id, m.author_id, m.agent?.slug ?? null, m.body]),
    [
      ["u1", "me", null, "Set up AI Radar"],
      ["a1:text:4", null, "project-manager", "Created **AI Radar**. It's ready."],
    ],
  );
});

test("a turn ending on ask_user shows its question after the last text", () => {
  const [, reply] = chatRowsToDockMessages(
    [
      user("u1", "New project please"),
      text("a1:text:0", "A couple of details first."),
      tool("a1:tool:q", "ask_user", {
        question: "Who is it for?",
        options: [{ label: "Just me" }, { label: "My team", description: "Everyone in sales" }],
      }),
    ],
    { agent, callerUserId: "me" },
  );
  assert.equal(reply.id, "a1:tool:q");
  assert.equal(
    reply.body,
    "A couple of details first.\n\nWho is it for?\n\n- **Just me**\n- **My team** — Everyone in sales",
  );
});

test("text written after a question replaces it", () => {
  const [, reply] = chatRowsToDockMessages(
    [
      user("u1", "Hi"),
      tool("a1:tool:q", "ask_user", { question: "Which one?", options: [{ label: "A" }, { label: "B" }] }),
      text("a1:text:1", "Never mind, I picked A."),
    ],
    { agent, callerUserId: "me" },
  );
  assert.equal(reply.body, "Never mind, I picked A.");
});

test("withholds the turn an active run is still writing", () => {
  const messages = chatRowsToDockMessages(
    [
      user("u1", "First"),
      text("a1:text:0", "First answer"),
      user("u2", "Second"),
      text("a2:text:0", "Working on it…"),
    ],
    { agent, callerUserId: "me", activeTurnUserMessageId: "u2" },
  );
  assert.deepEqual(messages.map((m) => m.id), ["u1", "a1:text:0", "u2"]);
});

test("user attachments ride as file tokens and senders are kept", () => {
  const [message] = chatRowsToDockMessages(
    [
      user("u1", "See attached", {
        sender_user_id: "teammate",
        attachments: [{ driveObjectId: "8f1c2d3e-1111-4222-8333-944445555666", filename: "brief.pdf" }],
      }),
    ],
    { agent, callerUserId: "me" },
  );
  assert.equal(message.author_id, "teammate");
  assert.equal(message.body, "See attached\n<file:8f1c2d3e-1111-4222-8333-944445555666|brief.pdf>");
});

test("drops system rows, empty turns and other tools", () => {
  const messages = chatRowsToDockMessages(
    [
      { id: "s1", role: "system", content: "context", created_at: at },
      user("u1", "Go"),
      tool("a1:tool:t1", "project_create"),
    ],
    { agent, callerUserId: "me" },
  );
  assert.deepEqual(messages.map((m) => m.id), ["u1"]);
});

const roster = [
  { slug: "research-assistant", name: "Research Assistant" },
  { slug: "designer", name: "Designer" },
  { slug: "designer-2", name: "Designer" },
];
const t = (key: string, values?: Record<string, string | number>) =>
  key.replace(/\{(\w+)\}/g, (_m, name: string) => String(values?.[name] ?? ""));

test("a dock send hands mentioned agents to the chat agent like the chat composer", () => {
  const file = "8f1c2d3e-1111-4222-8333-944445555666";
  const turn = dockBodyToChatTurn(
    `Ask <@a:research-assistant|Research Assistant> about AI news\n<file:${file}|notes.md>`,
    roster,
    t,
  );
  assert.deepEqual(turn.attachmentIds, [file]);
  const [words, block] = turn.content.split("\n\n");
  assert.equal(words, "Ask @Research Assistant about AI news");
  assert.match(block, /^<agent-mention>\n[\s\S]*Research Assistant \(`research-assistant`\)[\s\S]*\n<\/agent-mention>$/);
});

const dockReply = `<dock-reply>\n${DOCK_REPLY_INSTRUCTION}\n</dock-reply>`;

test("every send carries the hidden reply instruction, last", () => {
  assert.equal(dockBodyToChatTurn("Plain question", roster, t).content, `Plain question\n\n${dockReply}`);
  const mentioned = dockBodyToChatTurn("Ask <@a:designer|Designer>", roster, t).content;
  assert.ok(mentioned.endsWith(`</agent-mention>\n\n${dockReply}`));
  const file = "8f1c2d3e-1111-4222-8333-944445555666";
  assert.equal(dockBodyToChatTurn(`<file:${file}|a.pdf>`, roster, t).content, dockReply);
});

test("the reply instruction never shows in the dock or a chat title", () => {
  const sent = dockBodyToChatTurn("Plan the launch", roster, t).content;
  const [message] = chatRowsToDockMessages([user("u1", sent)], { agent, callerUserId: "me" });
  assert.equal(message.body, "Plan the launch");
  assert.equal(collapseTemplateBlocks(sent, TEMPLATE_BLOCK_TAGS), "Plan the launch");
});

test("an ambiguous name goes by slug", () => {
  const turn = dockBodyToChatTurn("Ping <@a:designer-2|Designer>", roster, t);
  assert.ok(turn.content.startsWith("Ping @designer-2\n\n<agent-mention>"));
  assert.match(turn.content, /Designer \(`designer-2`\)/);
});

test("the hand-off block collapses and its @Names read back as chips", () => {
  const sent = dockBodyToChatTurn("Ask <@a:research-assistant|Research Assistant> please", roster, t);
  const [message] = chatRowsToDockMessages([user("u1", sent.content)], {
    agent,
    callerUserId: "me",
    mentionable: roster,
  });
  assert.equal(message.body, "Ask <@a:research-assistant|Research Assistant> please");
});

test("an @Name typed in chat without a hand-off stays plain text", () => {
  const [message] = chatRowsToDockMessages([user("u1", "email @Designer later")], {
    agent,
    callerUserId: "me",
    mentionable: roster,
  });
  assert.equal(message.body, "email @Designer later");
});

const later = (seconds: number) => new Date(Date.parse(at) + seconds * 1000).toISOString();

test("a finished answer is a done card with its turn's steps folded in", () => {
  const [, reply] = chatRowsToDockMessages(
    [
      user("u1", "How many projects do we have?"),
      { ...tool("a1:tool:t1", "project_list"), created_at: later(3) },
      { ...tool("a1:tool:t2", "updateWorkingMemory"), created_at: later(5) },
      { ...tool("a1:tool:t3", "exa_web_search"), created_at: later(9), tool_call: { name: "exa_web_search", status: "err" } },
      { ...text("a1:text:3", "You have 8 projects."), created_at: later(12) },
    ],
    { agent, callerUserId: "me", cardLang: "ja" },
  );
  assert.equal(reply.status, "complete");
  assert.deepEqual(reply.card, {
    state: "done",
    // A memory write shows like any step; a failed call keeps its mark.
    steps: ["📁 Working in a project", "🧠 Updating memory", "🔎 Searching the web ⚠️"],
    // The asker wrote English, so the card does too, whatever the app's language.
    status: "✓ 3 steps · 12s",
    error: null,
    buttons: [],
    mention: null,
    requestedBy: null,
    interrupted: false,
    requests: [],
  });
});

test("a plain answer's card has no footer, in the asker's language", () => {
  const [, reply] = chatRowsToDockMessages(
    [user("u1", "我们现在有几个项目？"), { ...text("a1:text:0", "8 个。"), created_at: later(2) }],
    { agent, callerUserId: "me", cardLang: "en" },
  );
  assert.equal(reply.card?.status, null);
  assert.deepEqual(reply.card?.steps, []);
});

const fold = (rows: Partial<ChatMessage>[]): ChatMessage[] =>
  rows.map((row, index) => ({ id: `r${index}`, author: "PM", role: "agent", time: "", body: "", ...row }) as ChatMessage);

test("a run being written is a working card with Stop on its run", () => {
  const message = liveRunToDockMessage({
    runId: "run-1",
    agent,
    askedText: "プロジェクトはいくつ？",
    cardLang: "en",
    startedAt: Date.parse(at),
    now: Date.parse(at) + 5_000,
    outcome: "working",
    rows: fold([
      { body: "__funfo_run_queued__" },
      { toolCall: { toolCallId: "t1", name: "project_list", status: "ok" } },
      { body: "Let me check." },
      { toolCall: { toolCallId: "t2", name: "project_list", status: "running" } },
      { body: "8 projects so far" },
    ]),
  });
  assert.equal(message.status, "streaming");
  assert.equal(message.turn_id, "run-1");
  assert.equal(message.body, "8 projects so far", "the latest text block, as the finished reply keeps");
  assert.deepEqual(message.card?.steps, ["📁 プロジェクトを操作 ×2"]);
  assert.equal(message.card?.status, "作業中…");
  assert.equal(message.card?.state, "working");
});

test("a run that ended shows how, and no longer offers Stop", () => {
  const base = { runId: "run-1", agent, askedText: "Count them", cardLang: "en" as const, startedAt: 0, now: 40_000 };
  const steps = fold([{ toolCall: { toolCallId: "t1", name: "project_list", status: "ok" } }, { body: "Partial" }]);
  const stopped = liveRunToDockMessage({ ...base, rows: steps, outcome: "stopped" });
  assert.equal(stopped.card?.status, "⏹ Stopped · 1 step · 40s");
  assert.equal(stopped.turn_id, null);
  const failed = liveRunToDockMessage({
    ...base,
    outcome: "done",
    rows: fold([{ role: "system", body: composeAssistantErrorBody({ reason: "Something went wrong", detail: "model overloaded" }) }]),
  });
  assert.equal(failed.card?.state, "failed", "an error in the stream fails the card");
  assert.equal(failed.card?.error, "model overloaded");
  assert.equal(failed.status, "failed");
  const waiting = workingDockMessage({ runId: null, agent, askedText: "", cardLang: "en", startedAt: 0 });
  assert.equal(waiting.turn_id, null, "no Stop before the run has an id");
  assert.equal(waiting.card?.status, "Working on it…");
});
