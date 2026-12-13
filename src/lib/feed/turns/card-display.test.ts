import assert from "node:assert/strict";
import { test } from "node:test";

import { parseReplyCard, type ReplyCard } from "./card";
import {
  canStopTurn,
  replyCardActions,
  replyCardDisplay,
  replyCardWorkingCount,
  replyCardWorkingDetail,
  replyCardWorkingLabel,
  turnActionMessage,
} from "./card-display";

function card(overrides: Partial<ReplyCard> = {}): ReplyCard {
  return {
    state: "working",
    steps: [],
    status: null,
    error: null,
    buttons: [],
    mention: null,
    requestedBy: null,
    interrupted: false,
    requests: [],
    ...overrides,
  };
}

test("a card reads as its own state while it streams", () => {
  assert.equal(replyCardDisplay(card({ state: "working" }), "streaming"), "working");
  assert.equal(replyCardDisplay(card({ state: "continued" }), "streaming"), "continued");
});

test("working activity uses the latest reported label, preserving grouped calls", () => {
  for (const status of ["⏳ Working on it…", "⏳ 作業中…", "⏳ 处理中…", null]) {
    assert.equal(replyCardWorkingLabel(card({ status, steps: ["📁 Project operations ×2", "✏️ Editing a file"] })), "Editing a file");
  }
  assert.equal(replyCardWorkingLabel(card({ steps: ["📁 Project operations ×2"] })), "Project operations ×2");
  assert.equal(replyCardWorkingLabel(card({ status: "⏳ 作業中…" })), "作業中…");
  assert.equal(replyCardWorkingLabel(card()), null);
});

test("specific progress and approval notes take priority over previous tool activity", () => {
  for (const note of ["Waiting for approval", "承認待ち", "等待批准", "Checking the final draft…"]) {
    assert.equal(replyCardWorkingLabel(card({ status: `⏳ ${note}`, steps: ["📁 Project operations"] })), note);
  }
});

test("the platform's word wins over the card's last frame", () => {
  assert.equal(replyCardDisplay(card({ interrupted: true }), "failed"), "interrupted", "a lost run is interrupted");
  assert.equal(replyCardDisplay(card({ state: "working" }), "failed"), "failed");
  assert.equal(replyCardDisplay(card({ state: "stopped" }), "failed"), "stopped");
  assert.equal(
    replyCardDisplay(card({ state: "working" }), "complete"),
    "ended",
    "a turn ended from outside never keeps saying it is working",
  );
  assert.equal(replyCardDisplay(card({ state: "done" }), "complete"), "done");
});

test("Stop only while the card is being written, Retry only on one that didn't finish", () => {
  const can = { turnId: "t1", canStop: true, canRetry: true };
  assert.deepEqual(replyCardActions("working", can), { stop: true, retry: false });
  assert.deepEqual(replyCardActions("done", can), { stop: false, retry: false });
  assert.deepEqual(replyCardActions("continued", can), { stop: false, retry: false }, "Stop lives on the latest card");
  for (const display of ["failed", "stopped", "interrupted"] as const) {
    assert.deepEqual(replyCardActions(display, can), { stop: false, retry: true });
  }
  assert.deepEqual(replyCardActions("working", { ...can, canStop: false }), { stop: false, retry: false });
  assert.deepEqual(replyCardActions("failed", { ...can, turnId: null }), { stop: false, retry: false });
});

test("whoever asked, or an owner or admin, may stop a turn", () => {
  assert.equal(canStopTurn({ requestedBy: "u1", userId: "u1", isAdmin: false }), true);
  assert.equal(canStopTurn({ requestedBy: "u1", userId: "u2", isAdmin: false }), false);
  assert.equal(canStopTurn({ requestedBy: "u1", userId: "u2", isAdmin: true }), true);
  assert.equal(canStopTurn({ requestedBy: null, userId: "u2", isAdmin: false }), false);
});

test("stored cards parse leniently: unknown states read as done, bad buttons drop", () => {
  const parsed = parseReplyCard({
    state: "someday",
    steps: ["🔎 Searching the web", 3],
    buttons: [{ label: "Open", url: "https://example.com" }, { label: "Bad", url: "javascript:alert(1)" }],
  });
  assert.equal(parsed?.state, "done");
  assert.deepEqual(parsed?.steps, ["🔎 Searching the web"]);
  assert.deepEqual(parsed?.buttons, [{ label: "Open", url: "https://example.com/" }]);
  assert.equal(parseReplyCard(null), null);
  assert.equal(parseReplyCard({ error: "agent computer answered 503" })?.error, "agent computer answered 503");
});

test("a refused Stop or Retry says why, from the route's code", () => {
  const t = (key: string) => key;
  assert.match(turnActionMessage("cancel", 403, "forbidden", t), /^Only whoever asked/);
  assert.match(turnActionMessage("cancel", 500, null, t), /^Could not stop/);
  assert.equal(turnActionMessage("retry", 409, "busy", t), "This agent is already answering here.");
  assert.match(turnActionMessage("retry", 403, "forbidden", t), /^You can't ask this agent/);
  assert.match(turnActionMessage("retry", 409, "not_retryable", t), /^Could not retry/);
  assert.match(turnActionMessage("retry", 0, null, t), /^Could not retry/, "a network failure");
});

test("a working reply counts its steps from the second one, in its label's language", () => {
  const step = (label: string) => ({ id: label, tool: "x_delete_post", label, status: "done" as const });
  const two = card({ activity: [step("⚙️ X My Posts"), step("⚙️ X Delete Post")] });
  // English steps under a Japanese app stay English: one line, one language.
  assert.equal(replyCardWorkingCount(two, "X Delete Post", "ja"), "2 steps");
  assert.equal(replyCardWorkingCount(two, "ウェブを検索", "en"), "2 ステップ");
  // A label that doesn't say its language follows the app.
  assert.equal(replyCardWorkingCount(two, "動画", "zh"), "2 个步骤");
  // The first step is the label itself; labels alone are folded; at the cap the card holds the latest steps only.
  assert.equal(replyCardWorkingCount(card({ activity: [step("⚙️ X My Posts")] }), "X My Posts", "en"), null);
  assert.equal(replyCardWorkingCount(card({ steps: ["🔎 Searching the web ×3"] }), "Searching the web ×3", "en"), null);
  assert.equal(replyCardWorkingCount(card({ activity: Array.from({ length: 24 }, (_, i) => step(`Step ${i}`)) }), "Step 23", "en"), null);
});

test("a working reply shows how far the teammate it handed work to has got", () => {
  const stored = parseReplyCard({
    state: "working",
    steps: ["📘 スキルを確認", "🤝 他のエージェントに依頼"],
    activity: [
      { id: "a", tool: "skill", label: "📘 スキルを確認", status: "done", detail: "stale" },
      { id: "b", tool: "agent_run", label: "🤝 他のエージェントに依頼", status: "working", detail: "  テーブルを操作 · 412 ステップ " },
    ],
    status: "全案件を一つのテーブルに統合します。",
    buttons: [],
  })!;
  // Only a working step keeps its line; a finished one never shows a stale count.
  assert.equal(stored.activity?.[0]?.detail, undefined);
  assert.equal(stored.activity?.[1]?.detail, "テーブルを操作 · 412 ステップ");
  assert.equal(replyCardWorkingDetail(stored), "テーブルを操作 · 412 ステップ");
  // An older agent computer's card has no line, and the step count stands in.
  assert.equal(replyCardWorkingDetail(card({ activity: [{ id: "b", tool: "agent_run", label: "🤝 Asking another agent", status: "working" }] })), null);
  assert.equal(replyCardWorkingDetail(card()), null);
});
