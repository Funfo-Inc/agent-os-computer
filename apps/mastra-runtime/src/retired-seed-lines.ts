/**
 * Sentences retired from the default managers' prompts that still sit in stored
 * instructions.
 *
 * Stored rows aren't rewritten when a seed changes, and a skill can't talk a
 * model out of its own system prompt: on 2026-11-04 an Agent Manager loaded
 * `personal-setup`, read "don't write a plan file", and wrote one anyway because
 * its instructions said to draft plans before replying. So these come out where
 * the prompt is composed, on every turn. They match exactly, so an owner who
 * reworded a sentence keeps their wording. The row, and what `agent_get` shows,
 * stay as stored.
 */
const RETIRED_LINES = [
  "Draft plans and decisions in your thread workspace before replying.",
  "返信する前に、スレッドのワークスペースで計画と決定を下書きしてください。",
  "在回复之前，先在你的线程工作区中草拟计划和决策。",
  "Draft plans and decisions under the current user's thread workspace before replying.",
  "返信する前に、現在のユーザーのスレッドワークスペースで計画と決定を下書きしてください。",
  "在回复之前，先在当前用户的线程工作区中草拟计划和决策。",
];

/** The 管理者 also listed drafting among its jobs, in a sentence that stays. */
const RETIRED_CLAUSES: ReadonlyArray<readonly [RegExp, string]> = [
  [
    /\(1\) answer the user directly, \(2\) configure workers when asked or @-mentioned, and \(3\) draft plans in your (?:workspace|agent computer) before responding\./,
    "(1) answer the user directly and (2) configure workers when asked or @-mentioned.",
  ],
  [/、\(3\) 回答する前に(?:ワークスペース|エージェントコンピューター)で計画を下書きする、ことです。/, "、ことです。"],
  [/，\(3\) 在回复前先在你的(?:工作区|智能体电脑)中草拟计划。/, "。"],
];

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const RETIRED_LINE_PATTERNS = RETIRED_LINES.map((line) => {
  const escaped = escapeRegExp(line);
  return {
    // The line is its section's whole body: the heading goes with it.
    section: new RegExp(`(?:^|\\n+)## [^\\n]*\\n${escaped}[ \\t]*(?=\\n+## |\\s*$)`),
    line: new RegExp(`(^|\\n)${escaped}[ \\t]*(?=\\n|$)`),
  };
});

export function withoutRetiredSeedLines(instructions: string): string {
  let text = instructions;
  for (const pattern of RETIRED_LINE_PATTERNS) {
    text = text.replace(pattern.section, "").replace(pattern.line, "");
  }
  for (const [pattern, replacement] of RETIRED_CLAUSES) {
    text = text.replace(pattern, replacement);
  }
  return text === instructions ? instructions : text.trim();
}
