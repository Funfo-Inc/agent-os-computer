import assert from "node:assert/strict";
import { test } from "node:test";

import { validateProfileHtml } from "@/lib/agents/profile-html";

import { PROJECT_MANAGER_PROFILE_HTML } from "./project-manager-profile";

const LOCALES = ["en", "ja", "zh-CN"] as const;

test("project manager profile ships every locale, distinct and non-empty", () => {
  for (const locale of LOCALES) {
    const html = PROJECT_MANAGER_PROFILE_HTML[locale];
    assert.ok(html && html.length > 0, `${locale} variant missing`);
  }
  assert.notEqual(PROJECT_MANAGER_PROFILE_HTML.en, PROJECT_MANAGER_PROFILE_HTML.ja);
  assert.notEqual(PROJECT_MANAGER_PROFILE_HTML.ja, PROJECT_MANAGER_PROFILE_HTML["zh-CN"]);
});

test("project manager profile passes the write-path validation (64 KB cap)", () => {
  for (const locale of LOCALES) {
    const checked = validateProfileHtml(PROJECT_MANAGER_PROFILE_HTML[locale]);
    assert.ok(checked.ok, `${locale} variant rejected by validateProfileHtml`);
  }
});

test("project manager profile shows all four Project surfaces", () => {
  // The card's centerpiece is a Project window: Chat, Pages, Tables,
  // Dashboards. A regression here means the card no longer reflects what a
  // Project actually is.
  for (const [locale, tabs] of [
    ["en", ["Chat", "Pages", "Tables", "Dashboards"]],
    ["ja", ["チャット", "ページ", "テーブル", "ダッシュボード"]],
    ["zh-CN", ["聊天", "页面", "表格", "仪表盘"]],
  ] as const) {
    for (const tab of tabs) {
      assert.ok(
        PROJECT_MANAGER_PROFILE_HTML[locale].includes(`>${tab}</span>`),
        `${locale} card missing the ${tab} tab`,
      );
    }
  }
});

test("project manager profile no longer says Project task or board", () => {
  // Since 2026-12-10 a task belongs to no Project (docs/tasks.md).
  for (const [locale, words] of [
    ["en", [/Project task/i, /\bboard\b/i]],
    ["ja", [/プロジェクトタスク/, /(?<!ダッシュ)ボード/]],
    ["zh-CN", [/项目任务/, /看板/]],
  ] as const) {
    for (const word of words) {
      assert.ok(!word.test(PROJECT_MANAGER_PROFILE_HTML[locale]), `${locale} card still says ${word}`);
    }
  }
});
