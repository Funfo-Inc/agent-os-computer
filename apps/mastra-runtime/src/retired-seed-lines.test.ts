import assert from "node:assert/strict";
import { test } from "node:test";

import { composeSystemPrompt } from "./agents.js";
import { withoutRetiredSeedLines } from "./retired-seed-lines.js";

const DRAFTING = /draft plans|計画と決定を下書き|計画を下書き|草拟计划/i;

test("a closing draft-plans section goes, heading included, in every seeded wording", () => {
  const sections = [
    ["## Agent computer", "Draft plans and decisions in your thread workspace before replying."],
    ["## Agent computer", "Draft plans and decisions under the current user's thread workspace before replying."],
    ["## エージェントコンピューター", "返信する前に、スレッドのワークスペースで計画と決定を下書きしてください。"],
    ["## エージェントコンピューター", "返信する前に、現在のユーザーのスレッドワークスペースで計画と決定を下書きしてください。"],
    ["## 智能体电脑", "在回复之前，先在你的线程工作区中草拟计划和决策。"],
    ["## 智能体电脑", "在回复之前，先在当前用户的线程工作区中草拟计划和决策。"],
  ];
  for (const [heading, line] of sections) {
    assert.equal(withoutRetiredSeedLines(`Intro.\n\n## Feed\nGroups.\n\n${heading}\n${line}`), "Intro.\n\n## Feed\nGroups.");
    assert.equal(withoutRetiredSeedLines(`Intro.\n\n${heading}\n${line}\n\n## Feed\nGroups.`), "Intro.\n\n## Feed\nGroups.");
  }
});

test("a section with other content keeps its heading and that content", () => {
  const prompt = "## Agent computer\nDraft plans and decisions in your thread workspace before replying.\nUse the shared folder.";
  assert.equal(withoutRetiredSeedLines(prompt), "## Agent computer\nUse the shared folder.");
});

test("the 管理者's list of jobs loses only the drafting clause", () => {
  for (const place of ["workspace", "agent computer"]) {
    assert.equal(
      withoutRetiredSeedLines(
        `Your job here is to (1) answer the user directly, (2) configure workers when asked or @-mentioned, and (3) draft plans in your ${place} before responding.`,
      ),
      "Your job here is to (1) answer the user directly and (2) configure workers when asked or @-mentioned.",
    );
  }
  for (const place of ["ワークスペース", "エージェントコンピューター"]) {
    assert.equal(
      withoutRetiredSeedLines(
        `ここでのあなたの役割は、(1) ユーザーに直接回答する、(2) 依頼または @メンション された際にワーカーを設定する、(3) 回答する前に${place}で計画を下書きする、ことです。`,
      ),
      "ここでのあなたの役割は、(1) ユーザーに直接回答する、(2) 依頼または @メンション された際にワーカーを設定する、ことです。",
    );
  }
  assert.equal(
    withoutRetiredSeedLines("你在这里的职责是：(1) 直接回答用户，(2) 在被请求或被 @提及 时配置工作者，(3) 在回复前先在你的智能体电脑中草拟计划。"),
    "你在这里的职责是：(1) 直接回答用户，(2) 在被请求或被 @提及 时配置工作者。",
  );
});

test("other drafting instructions and reworded lines stay", () => {
  // All three are real stored sentences, on specialists and custom agents.
  for (const prompt of [
    "ユーザーが自分の判断で返信してよいと明示している場合を除き、必ず返信文を下書きし、`gbp_reply_review` を呼ぶ前にユーザーの確認を得てください。",
    "- 下書きは安く、仕上げは丁寧に：探索は 480p・4〜5 秒で行い、ショットがうまくいってから本番を 720p・本来の長さでレンダリングします。",
    "接收零散问题，负责日常问答、翻译润色、文案草拟、资料摘要、思路梳理、简单文件整理和分析。",
    "Draft plans and decisions with the team before replying.",
  ]) {
    assert.equal(withoutRetiredSeedLines(prompt), prompt);
  }
});

test("a prompt with nothing retired comes back untouched, whitespace included", () => {
  const prompt = "  Intro.\n\n## Feed\nGroups.\n";
  assert.equal(withoutRetiredSeedLines(prompt), prompt);
  assert.equal(withoutRetiredSeedLines(""), "");
});

test("the composed system prompt no longer carries the line", () => {
  const prompt = composeSystemPrompt({
    storedInstructions: "You are the Agent Manager.\n\n## エージェントコンピューター\n返信する前に、スレッドのワークスペースで計画と決定を下書きしてください。",
    toolSystemPrompts: null,
  });
  assert.match(prompt, /You are the Agent Manager\./);
  assert.doesNotMatch(prompt, DRAFTING);
});
