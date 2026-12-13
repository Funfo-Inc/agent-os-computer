import assert from "node:assert/strict";
import { test } from "node:test";

import {
  CLAUDE_CODE_COMMAND_TAG,
  appendClaudeCodeCommandDirective,
  buildClaudeCodeCommandDirective,
  claudeCodeCommandAtStart,
  drivesClaudeCode,
  menuClaudeCodeCommands,
  type ClaudeCodeCommand,
  type ReportedClaudeCodeCommand,
} from "@/lib/chat/claude-code-commands";
import { slashMenuCommands } from "@/components/chat/slash-command-filter";
import {
  SLASH_COMMAND_IDS,
  TEMPLATE_BLOCK_TAGS,
  collapseTemplateBlocks,
  isTokenDirectiveTag,
} from "@/components/chat/slash-command-templates";
import { dictionaries } from "@/lib/i18n/dictionary";

const t = (key: string, values?: Record<string, string | number>) =>
  key.replace(/\{(\w+)\}/g, (_, name: string) => String(values?.[name] ?? `{${name}}`));

const reported = (name: string, builtin: boolean | null, description = `${name} does things`): ReportedClaudeCodeCommand => ({
  name,
  description,
  argumentHint: null,
  builtin,
});

test("an agent drives Claude Code when it carries the Claude Code token tool", () => {
  assert.equal(drivesClaudeCode({ tool_names: ["claude_code_pull_token", "github_pull_token"] }), true);
  assert.equal(drivesClaudeCode({ tool_names: ["codex_pull_token"] }), false);
  assert.equal(drivesClaudeCode(null), false);
});

test("the menu offers the agent's own commands and the built-ins that work in a one-shot run", () => {
  const menu = menuClaudeCodeCommands([
    reported("xlsx", null),
    reported("my-plugin:deploy", null),
    reported("deep-research", true),
    reported("code-review", true),
    reported("clear", true),
    reported("model", true),
    reported("color", true),
    reported("__remote-workflow", true),
    reported("has space", null),
    reported("xlsx", null, "a second xlsx"),
  ]);
  assert.deepEqual(
    menu.map((command) => command.name),
    ["xlsx", "my-plugin:deploy", "deep-research", "code-review"],
  );
  assert.equal(menu[0]?.description, "xlsx does things");
});

test("a Claude Code that marks built-ins is trusted: a skill of the agent's own may share a session command's name", () => {
  const menu = menuClaudeCodeCommands([reported("export", null), reported("clear", true)]);
  assert.deepEqual(menu.map((command) => command.name), ["export"]);
});

test("a Claude Code that marks nothing as built-in has its session commands left out by name", () => {
  const menu = menuClaudeCodeCommands([
    reported("clear", null),
    reported("model", null),
    reported("compact", null),
    reported("init", null),
    reported("xlsx", null),
  ]);
  assert.deepEqual(menu.map((command) => command.name), ["init", "xlsx"]);
});

test("names Agent OS uses for its own commands are left out", () => {
  const menu = menuClaudeCodeCommands(
    [reported("create-skill", null), reported("xlsx", null)],
    new Set(SLASH_COMMAND_IDS),
  );
  assert.deepEqual(menu.map((command) => command.name), ["xlsx"]);
});

const commands: ClaudeCodeCommand[] = [
  { name: "deep-research", description: "Research", argumentHint: null },
  { name: "pdf", description: "PDFs", argumentHint: null },
  { name: "my-plugin:deploy", description: "Deploy", argumentHint: "[env]" },
];

test("a command counts only at the start of the message, and only as a whole word", () => {
  assert.equal(claudeCodeCommandAtStart("/deep-research rice prices", commands)?.name, "deep-research");
  assert.equal(claudeCodeCommandAtStart("  \n/pdf", commands)?.name, "pdf");
  assert.equal(claudeCodeCommandAtStart("/my-plugin:deploy staging", commands)?.name, "my-plugin:deploy");
  assert.equal(claudeCodeCommandAtStart("please /pdf this", commands), null);
  assert.equal(claudeCodeCommandAtStart("/pdf-old file", commands), null);
  assert.equal(claudeCodeCommandAtStart("/unknown thing", commands), null);
  assert.equal(claudeCodeCommandAtStart("/pdf", []), null);
});

test("the note follows the person's words, which go out as typed", () => {
  const message = appendClaudeCodeCommandDirective("/deep-research rice prices", "/deep-research rice prices", commands, t);
  assert.ok(message.startsWith("/deep-research rice prices\n\n<claude-code-command>\n"));
  assert.ok(message.endsWith("\n</claude-code-command>"));
  assert.ok(message.includes("`/deep-research`"));
  assert.ok(message.includes("`claude -p`"));
  assert.equal(appendClaudeCodeCommandDirective("hello", "hello", commands, t), "hello");
});

test("display surfaces drop the note: the /command is already in the person's words", () => {
  assert.ok(TEMPLATE_BLOCK_TAGS.includes(CLAUDE_CODE_COMMAND_TAG));
  assert.equal(isTokenDirectiveTag(CLAUDE_CODE_COMMAND_TAG), true);
  const message = appendClaudeCodeCommandDirective("/pdf report.pdf", "/pdf report.pdf", commands, t);
  assert.equal(collapseTemplateBlocks(message, TEMPLATE_BLOCK_TAGS), "/pdf report.pdf");
});

test("the note is translated, keeping `claude -p` and the command verbatim", () => {
  const key = buildClaudeCodeCommandDirective({ name: "{command}", description: "", argumentHint: null }, (k) => k);
  for (const locale of ["ja", "zh-CN"] as const) {
    const translated = dictionaries[locale][key];
    assert.ok(translated, `${locale} has the note`);
    assert.ok(translated.includes("`claude -p`"));
    assert.equal(translated.split("`/{command}`").length - 1, 2);
  }
});

test("the menu lists Agent OS's commands first, then Claude Code's by how well the name matches", () => {
  const list = [
    { id: "compact", description: "Summarize this conversation" },
    { id: "create-skill", description: "Turn this into a skill" },
    { id: "xlsx", description: "Make a PDF-ready spreadsheet", source: "claude-code", atStartOnly: true },
    { id: "pdf-tools", description: "More", source: "claude-code", atStartOnly: true },
    { id: "pdf", description: "PDFs", source: "claude-code", atStartOnly: true },
  ];
  assert.deepEqual(slashMenuCommands(list, "pdf", true).map((command) => command.id), ["pdf-tools", "pdf", "xlsx"]);
  assert.deepEqual(slashMenuCommands(list, "", false).map((command) => command.id), ["compact", "create-skill"]);
  assert.deepEqual(slashMenuCommands(list, "s", true).map((command) => command.id), ["compact", "create-skill", "xlsx", "pdf-tools", "pdf"]);
});
