import assert from "node:assert/strict";
import { test } from "node:test";
import { dictionaries } from "@/lib/i18n/dictionary";

import { appendMentionDirective } from "@/components/chat/agent-mention";
import {
  MAX_MENTIONED_SKILLS,
  appendSkillDirective,
  buildUseSkillDirective,
  composerSkills,
  filterComposerSkills,
  findSkillTokenAtCaret,
  formatSkillInsertion,
  matchSkillTokens,
  mentionedSkills,
  type ComposerSkill,
} from "@/components/chat/skill-mention";
import {
  TEMPLATE_BLOCK_TAGS,
  USE_SKILL_TAG,
  collapseTemplateBlocks,
  splitTemplateBlocks,
} from "@/components/chat/slash-command-templates";
import { userMessageCopyText } from "@/components/chat/user-message-copy";

const SKILLS: ComposerSkill[] = [
  { id: "docx", description: "Write and edit Word documents." },
  { id: "sales_report", description: "Build the weekly sales report." },
  { id: "xlsx", description: "Read, build and fix spreadsheets." },
  { id: "xlsx-charts" },
];

const identity = (key: string, values?: Record<string, string | number>) =>
  key.replace(/\{(\w+)\}/g, (match, token) => String(values?.[token] ?? match));

test("the offered skills are the agent's attached ids, described, de-duplicated and sorted", () => {
  assert.deepEqual(
    composerSkills(
      ["xlsx", "shared/skills/docx/SKILL.md", "skills/xlsx", " pptx ", "Not An Id", ""],
      { xlsx: { description: " Spreadsheets. " }, docx: { description: null }, pptx: { description: "" } },
    ),
    [{ id: "docx", origin: "default" }, { id: "pptx", origin: "default" }, { id: "xlsx", origin: "default", description: "Spreadsheets." }],
  );
  assert.deepEqual(composerSkills(null), []);
  assert.deepEqual(composerSkills(undefined, { xlsx: { description: "Spreadsheets." } }), []);
});

test("a retired default skill still on the agent's row is not offered", () => {
  // Seeded rosters older than the rename keep `funfo-platform` in `skill_names`.
  assert.deepEqual(composerSkills(["skill-creator", "funfo-platform", "project-slides"]), [
    { id: "skill-creator", origin: "default" },
  ]);
});

test("skill origins distinguish team work, built-ins, tool imports and unknown provenance", () => {
  const skills = composerSkills(
    ["xlsx", "weekly-report", "uploaded-guide", "lark-calendar", "unindexed", "custom-default"],
    {
      xlsx: { source: "chat", isDefault: false }, // Editing a built-in does not make it user-created.
      "weekly-report": { source: "chat" },
      "uploaded-guide": { source: "upload" },
      "custom-default": { source: "chat", isDefault: true },
    },
  );
  assert.deepEqual(Object.fromEntries(skills.map((skill) => [skill.id, skill.origin])), {
    "custom-default": "default",
    "lark-calendar": "tool",
    "unindexed": "unknown",
    "uploaded-guide": "member",
    "weekly-report": "member",
    xlsx: "default",
  });
});

test("source filtering combines with text search without changing attached skills", () => {
  const skills = composerSkills(["xlsx", "weekly-report", "lark-calendar", "unindexed"], {
    "weekly-report": { source: "chat", description: "Build spreadsheets for the weekly report." },
    xlsx: { description: "Read and build spreadsheets." },
  });
  assert.deepEqual(filterComposerSkills(skills, " SPREADSHEETS ", "member").map((skill) => skill.id), ["weekly-report"]);
  assert.deepEqual(filterComposerSkills(skills, "spreadsheets", "default").map((skill) => skill.id), ["xlsx"]);
  assert.deepEqual(filterComposerSkills(skills, "", "tool").map((skill) => skill.id), ["lark-calendar"]);
  assert.deepEqual(filterComposerSkills(skills, "", "unknown").map((skill) => skill.id), ["unindexed"]);
  assert.deepEqual(filterComposerSkills(skills, "missing", "member"), []);
  assert.equal(filterComposerSkills(skills, "", "all").length, 4);
  assert.equal(skills.length, 4);
});

test("picker orders user-created, imported, other and built-in skills while retaining search ranking", () => {
  const skills = composerSkills(["docx", "report-helper", "weekly-report", "z-summary", "reports", "lark-report", "report-calendar", "unindexed-report"], {
    docx: { source: "chat", description: "Write reports." }, // An edited built-in stays below user-created skills.
    "report-helper": { source: "chat" },
    "weekly-report": { source: "upload" },
    "z-summary": { source: "chat", description: "Review reports." },
    reports: { source: "default" },
    "report-calendar": { source: "import" },
  });
  const originalOrder = skills.map((skill) => skill.id);
  assert.deepEqual(filterComposerSkills(skills, "").map((skill) => skill.id), [
    "report-helper", "weekly-report", "z-summary", "lark-report", "report-calendar", "unindexed-report", "docx", "reports",
  ]);
  assert.deepEqual(filterComposerSkills(skills, "report").map((skill) => skill.id), [
    "report-helper", "weekly-report", "z-summary", "report-calendar", "lark-report", "unindexed-report", "reports", "docx",
  ]);
  assert.deepEqual(filterComposerSkills(skills, "report", "default").map((skill) => skill.id), ["reports", "docx"]);
  assert.deepEqual(skills.map((skill) => skill.id), originalOrder);
});

test("caret token opens on a word-start $ and carries the typed query", () => {
  assert.deepEqual(findSkillTokenAtCaret("$", 1), { start: 0, end: 1, query: "" });
  assert.deepEqual(findSkillTokenAtCaret("$xl", 3), { start: 0, end: 3, query: "xl" });
  assert.deepEqual(findSkillTokenAtCaret("use $sales_r", 12), {
    start: 4,
    end: 12,
    query: "sales_r",
  });
  // Uppercase still opens the menu; the pick writes the real id.
  assert.deepEqual(findSkillTokenAtCaret("$XL", 3), { start: 0, end: 3, query: "XL" });
  // After an `@agent` mention, whose own query may hold a space.
  assert.deepEqual(findSkillTokenAtCaret("@Lark $xl", 9), { start: 6, end: 9, query: "xl" });
  // CJK prose puts no space before the token.
  assert.deepEqual(findSkillTokenAtCaret("これを$xl", 6), { start: 3, end: 6, query: "xl" });
});

test("caret token stays closed where a $ isn't a skill", () => {
  assert.equal(findSkillTokenAtCaret("US$20", 5), null);
  assert.equal(findSkillTokenAtCaret("no skill here", 13), null);
  // Typed on past the token into ordinary prose.
  assert.equal(findSkillTokenAtCaret("$xlsx sum this", 14), null);
  assert.equal(findSkillTokenAtCaret("$xlsx.", 6), null);
  // The caret is before the token, not in it.
  assert.equal(findSkillTokenAtCaret("see $xlsx", 3), null);
});

test("a price opens the token but matches no skill, so the menu stays hidden", () => {
  assert.deepEqual(findSkillTokenAtCaret("costs $20", 9), { start: 6, end: 9, query: "20" });
  assert.deepEqual(filterComposerSkills(SKILLS, "20"), []);
});

test("suggestions rank id prefixes, then id substrings, then descriptions", () => {
  assert.deepEqual(filterComposerSkills(SKILLS, "").map((skill) => skill.id), [
    "docx",
    "sales_report",
    "xlsx",
    "xlsx-charts",
  ]);
  assert.deepEqual(filterComposerSkills(SKILLS, "XL").map((skill) => skill.id), [
    "xlsx",
    "xlsx-charts",
  ]);
  assert.deepEqual(filterComposerSkills(SKILLS, "report").map((skill) => skill.id), [
    "sales_report",
  ]);
  // "s" starts one id, sits inside others, and "spreadsheets" describes none
  // that an id match did not already list.
  assert.deepEqual(filterComposerSkills(SKILLS, "s").map((skill) => skill.id), [
    "sales_report",
    "xlsx",
    "xlsx-charts",
    "docx",
  ]);
  assert.deepEqual(filterComposerSkills(SKILLS, "word").map((skill) => skill.id), ["docx"]);
});

test("a picked skill is written as its id with a trailing space", () => {
  assert.equal(formatSkillInsertion(SKILLS[2]!), "$xlsx ");
});

test("tokens resolve to the agent's skills, whole ids only", () => {
  const body = "Use $xlsx and $sales_report, then $xlsx-charts. Not $docxx or $pptx.";
  assert.deepEqual(
    matchSkillTokens(body, SKILLS).map((match) => [
      match.skill.id,
      body.slice(match.start, match.end),
    ]),
    [
      ["xlsx", "$xlsx"],
      ["sales_report", "$sales_report"],
      ["xlsx-charts", "$xlsx-charts"],
    ],
  );
});

test("a $ that isn't one of the agent's skills is left alone", () => {
  // Prices, a different case, a longer handle, a mid-word `$`.
  assert.deepEqual(matchSkillTokens("$20 and US$xlsx and $XLSX and $xlsx-old", SKILLS), []);
  assert.deepEqual(matchSkillTokens("echo $HOME $docx_path", SKILLS), []);
  assert.deepEqual(matchSkillTokens("$xlsx", []), []);
});

test("a token ends at punctuation and CJK text", () => {
  for (const body of ["($xlsx)", "$xlsx.", "$xlsx's sheet", "$xlsxで集計", "这个用$xlsx，谢谢"]) {
    assert.deepEqual(
      matchSkillTokens(body, SKILLS).map((match) => match.skill.id),
      ["xlsx"],
      body,
    );
  }
});

test("asked skills are de-duplicated in first-use order and capped", () => {
  assert.deepEqual(
    mentionedSkills("$xlsx then $docx then $xlsx again", SKILLS).map((skill) => skill.id),
    ["xlsx", "docx"],
  );
  const many = Array.from({ length: MAX_MENTIONED_SKILLS + 2 }, (_, index) => ({
    id: `skill-${String.fromCharCode(97 + index)}`,
  }));
  const body = many.map((skill) => `$${skill.id}`).join(" ");
  assert.deepEqual(
    mentionedSkills(body, many).map((skill) => skill.id),
    many.slice(0, MAX_MENTIONED_SKILLS).map((skill) => skill.id),
  );
});

test("the directive names each skill by id and the tool that loads it", () => {
  const directive = buildUseSkillDirective([SKILLS[2]!, SKILLS[0]!], identity);
  assert.match(directive, /`xlsx`, `docx`/);
  assert.match(directive, /`skill` tool/);
  // The chat route reads `@slug` out of a message that carries no
  // `<agent-mention>` block; this block must never look like a mention.
  assert.doesNotMatch(directive, /@/);
});

test("the directive is translated, with the ids and the tool id kept verbatim", () => {
  const english = buildUseSkillDirective(SKILLS.slice(0, 1), identity);
  for (const locale of ["ja", "zh-CN"] as const) {
    const dictionary = dictionaries[locale];
    const translate = (key: string, values?: Record<string, string | number>) =>
      identity(String(dictionary[key] ?? key), values);
    const directive = buildUseSkillDirective(SKILLS.slice(0, 1), translate);
    assert.notEqual(directive, english, locale);
    assert.match(directive, /`docx`/, locale);
    assert.match(directive, /`skill`/, locale);
    assert.doesNotMatch(directive, /\{skills\}/, locale);
  }
});

test("a send appends the block after the person's words and leaves the token in place", () => {
  const sent = appendSkillDirective("$xlsx total this", "$xlsx total this", SKILLS, identity);
  const parts = splitTemplateBlocks(sent, TEMPLATE_BLOCK_TAGS);
  assert.equal(parts.length, 2);
  assert.deepEqual(parts[0], { kind: "text", text: "$xlsx total this\n\n" });
  assert.equal(parts[1]!.kind, "template");
  assert.equal(parts[1]!.kind === "template" && parts[1]!.id, USE_SKILL_TAG);
  // Nothing typed but a command block: the instruction stands alone.
  assert.equal(
    appendSkillDirective("", "$xlsx", SKILLS, identity),
    `<${USE_SKILL_TAG}>\n${buildUseSkillDirective([SKILLS[2]!], identity)}\n</${USE_SKILL_TAG}>`,
  );
});

test("a send without one of the agent's skills is untouched", () => {
  assert.equal(appendSkillDirective("costs $20", "costs $20", SKILLS, identity), "costs $20");
  assert.equal(appendSkillDirective("$xlsx", "$xlsx", [], identity), "$xlsx");
});

test("skills are read off the typed words, never off a block the composer wrote", () => {
  const withMention = appendMentionDirective(
    "@Sales check this",
    "@Sales check this",
    [{ slug: "sales", name: "Sales" }],
    // A directive that happens to hold a `$id`: not something the person asked for.
    () => "hand over $xlsx",
  );
  assert.equal(
    appendSkillDirective(withMention, "@Sales check this", SKILLS, identity),
    withMention,
  );
});

test("one-line surfaces and Copy show the person's words, not the block", () => {
  const sent = appendSkillDirective("$xlsx total this", "$xlsx total this", SKILLS, identity);
  assert.equal(collapseTemplateBlocks(sent, TEMPLATE_BLOCK_TAGS), "$xlsx total this");
  assert.equal(userMessageCopyText(sent), "$xlsx total this");
});
