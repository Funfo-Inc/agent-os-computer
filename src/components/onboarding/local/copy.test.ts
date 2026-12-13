import assert from "node:assert/strict";
import test from "node:test";

import { SUPPORTED_LOCALES } from "@/lib/i18n/locales";

import { LOCAL_WELCOME_COPY } from "./copy";

test("every language has the same lines, none empty", () => {
  const keys = Object.keys(LOCAL_WELCOME_COPY.en).sort();
  for (const locale of SUPPORTED_LOCALES) {
    const copy = LOCAL_WELCOME_COPY[locale];
    assert.deepEqual(Object.keys(copy).sort(), keys, locale);
    for (const [key, line] of Object.entries(copy)) {
      assert.ok(line.trim().length > 0, `${locale}.${key}`);
    }
  }
});

test("the failure lines keep their {error} slot in every language", () => {
  for (const locale of SUPPORTED_LOCALES) {
    for (const key of ["failed", "codexNotAnswering", "checkFailed", "switchFailed"] as const) {
      assert.ok(LOCAL_WELCOME_COPY[locale][key].includes("{error}"), `${locale}.${key}`);
    }
  }
});

// On a Mac there is one person and one agent computer that already runs.
test("no team, invitation, email or cloud wording, and no internal names", () => {
  const banned = [
    /\bteams?\b/i,
    /teammates?/i,
    /invit/i,
    /e-?mail/i,
    /@/,
    /workspace/i,
    /runtime/i,
    /cloud/i,
    /チーム/,
    /メンバー/,
    /招待/,
    /メール/,
    /ワークスペース/,
    /ランタイム/,
    /クラウド/,
    /团队/,
    /成员/,
    /邀请/,
    /邮箱|邮件/,
    /工作区/,
    /云/,
  ];
  for (const locale of SUPPORTED_LOCALES) {
    for (const [key, line] of Object.entries(LOCAL_WELCOME_COPY[locale])) {
      for (const pattern of banned) {
        assert.ok(!pattern.test(line), `${locale}.${key} says ${pattern}`);
      }
    }
  }
});

test("each language names the agent computer in its own term", () => {
  assert.match(LOCAL_WELCOME_COPY.en.intro, /agent computer/);
  assert.match(LOCAL_WELCOME_COPY.ja.intro, /エージェントコンピューター/);
  assert.match(LOCAL_WELCOME_COPY["zh-CN"].intro, /智能体电脑/);
});
