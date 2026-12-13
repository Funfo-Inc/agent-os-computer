import assert from "node:assert/strict";
import { test } from "node:test";

import {
  collapseTemplateBlocks,
  isHiddenOnlyContent,
  SELF_INTRODUCTION_COMMAND,
  SLASH_COMMAND_IDS,
  TEMPLATE_BLOCK_TAGS,
  templateBlockLabel,
  wrapTemplateBlock,
} from "@/components/chat/slash-command-templates";
import {
  AGENT_INTRO_INSTRUCTION,
  needsAgentIntro,
} from "@/lib/chat/agent-intro";
import { threadSearchText } from "@/lib/chat/thread-search";
import { dictionaries } from "@/lib/i18n/dictionary";
import { translate } from "@/lib/i18n/translate";

const en = (key: string) => translate("en", key);

test("self introduction is a visible command block with a readable label", () => {
  const turn = wrapTemplateBlock(SELF_INTRODUCTION_COMMAND, AGENT_INTRO_INSTRUCTION);
  assert.ok(SLASH_COMMAND_IDS.includes(SELF_INTRODUCTION_COMMAND));
  assert.equal(isHiddenOnlyContent(turn), false);
  assert.equal(collapseTemplateBlocks(turn, TEMPLATE_BLOCK_TAGS), "/self-introduction");
  assert.equal(templateBlockLabel(SELF_INTRODUCTION_COMMAND, en), "Self introduction");
  assert.ok(threadSearchText({ id: "m1", role: "user", content: turn }).includes("Introduce yourself"));
});

test("previous automatic intro turns stay hidden", () => {
  const legacy = "<agent-intro>\nAn old automatic introduction.\n</agent-intro>";
  assert.equal(isHiddenOnlyContent(legacy), true);
  assert.equal(collapseTemplateBlocks(legacy, TEMPLATE_BLOCK_TAGS), "");
  assert.equal(threadSearchText({ id: "m1", role: "user", content: legacy }), "");
  assert.equal(isHiddenOnlyContent(`hello\n\n${legacy}`), false);
});

test("only hidden blocks suppress the user message", () => {
  assert.equal(isHiddenOnlyContent("<create-skill>\nx\n</create-skill>"), false);
  assert.equal(isHiddenOnlyContent("plain words"), false);
  assert.equal(isHiddenOnlyContent(""), false);
  assert.equal(isHiddenOnlyContent("<dock-reply>\nx\n</dock-reply>"), true);
});

test("the command label, description, prompt, and lookup error are translated", () => {
  for (const locale of ["ja", "zh-CN"] as const) {
    for (const key of [
      "Self introduction",
      "Ask this agent to introduce itself and explain how it can help",
      AGENT_INTRO_INSTRUCTION,
      "Couldn't prepare the introduction: {error}",
    ]) {
      assert.ok(dictionaries[locale][key], `${locale}: ${key}`);
    }
    const label = templateBlockLabel(SELF_INTRODUCTION_COMMAND, (key) => translate(locale, key));
    assert.equal(label, dictionaries[locale]["Self introduction"]);
  }
});

test("other command blocks keep their existing labels", () => {
  assert.equal(templateBlockLabel("create-skill", en), "create-skill");
});

test("only a runner with no conversation yet gets the automatic prefill", () => {
  assert.equal(needsAgentIntro({ canRun: true, hasConversation: false }), true);
  assert.equal(needsAgentIntro({ canRun: true, hasConversation: true }), false);
  assert.equal(needsAgentIntro({ canRun: false, hasConversation: false }), false);
});
