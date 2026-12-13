import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  CARD_COPY,
  HIDDEN_STEPS,
  STEP_FAMILIES,
  VISIBLE_STEPS,
  ZH_ONLY,
  cardFooter,
  cardLangForLocale,
  compactSteps,
  detectCardLang,
  stepLabel,
} from "./card-steps";

// The agent computer writes every turn-engine card; this module is its port.
const runtime = readFileSync(
  fileURLToPath(new URL("../../../../apps/mastra-runtime/src/live-card.ts", import.meta.url)),
  "utf8",
);

function block(start: string, end: string): string {
  const from = runtime.indexOf(start);
  assert.ok(from >= 0, `${start} is still in live-card.ts`);
  return runtime.slice(from, runtime.indexOf(end, from));
}

test("the step lines match the agent computer's, family for family", () => {
  const rows = [...block("const STEP_FAMILIES", "\n];").matchAll(
    /\{ test: \/(.+?)\/, emoji: "(.+?)", en: "(.+?)", ja: "(.+?)", zh: "(.+?)" \}/g,
  )].map(([, source, emoji, en, ja, zh]) => ({ source, emoji, en, ja, zh }));
  assert.ok(rows.length > 10);
  assert.deepEqual(
    STEP_FAMILIES.map((family) => ({ source: family.test.source, emoji: family.emoji, en: family.en, ja: family.ja, zh: family.zh })),
    rows,
  );
});

test("hidden steps, the visible cap, the language pick and the copy match too", () => {
  const hidden = block("const HIDDEN_STEPS", ";").match(/\[(.*)\]/)?.[1] ?? "";
  assert.deepEqual([...HIDDEN_STEPS], [...hidden.matchAll(/"([^"]+)"/g)].map((match) => match[1]));
  assert.match(runtime, new RegExp(`const VISIBLE_STEPS = ${VISIBLE_STEPS};`));
  assert.ok(runtime.includes(`const ZH_ONLY = /${ZH_ONLY.source}/;`));
  for (const [lang, copy] of Object.entries(CARD_COPY)) {
    const section = block(`  ${lang}: {\n    working:`, "  },");
    assert.ok(section.includes(`working: "${copy.working}"`), `${lang} working`);
    assert.ok(section.includes(`stopped: "${copy.stopped}"`), `${lang} stopped`);
  }
});

test("a card reads the way the agent computer writes it", () => {
  assert.equal(stepLabel("exa_web_search", "en"), "🔎 Searching the web");
  assert.equal(stepLabel("project_list", "ja"), "📁 プロジェクトを操作");
  assert.equal(stepLabel("lark_message_search", "en"), "⚙️ Lark Message Search");
  assert.equal(stepLabel("updateWorkingMemory", "en"), "🧠 Updating memory");
  assert.equal(stepLabel("progress_update", "en"), null);
  assert.deepEqual(
    compactSteps([{ label: "🔎 Searching the web" }, { label: "🔎 Searching the web" }, { label: "📄 Reading files", error: true }], "en"),
    ["🔎 Searching the web ×2", "📄 Reading files ⚠️"],
  );
  assert.equal(compactSteps(Array.from({ length: 8 }, (_, i) => ({ label: `step ${i}` })), "en")[0], "+2 more");
  assert.equal(cardFooter({ outcome: "done", steps: 4, durationMs: 38_000 }, "en"), "✓ 4 steps · 38s");
  assert.equal(cardFooter({ outcome: "done", steps: 0, durationMs: 4_000 }, "en"), null, "a plain answer has no footer");
  assert.equal(cardFooter({ outcome: "stopped", steps: 1, durationMs: 12_000 }, "ja"), "⏹ 停止しました · 1 ステップ · 12秒");
  assert.equal(cardFooter({ outcome: "done", steps: 2, durationMs: null }, "zh"), "✓ 2 个步骤");
  assert.equal(detectCardLang("我们现在有几个项目？"), "zh");
  assert.equal(detectCardLang("修正不要"), null, "kanji alone can't tell");
  assert.equal(cardLangForLocale("zh-CN"), "zh");
  assert.equal(cardLangForLocale("ja"), "ja");
});
