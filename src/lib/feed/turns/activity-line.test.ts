import assert from "node:assert/strict";
import { test } from "node:test";

import { activityLine, type ActivityStep } from "./activity-line";

const settled = { working: false, workingLabel: null, lang: "en" as const };
const step = (label: string, extra: Partial<Exclude<ActivityStep, string>> = {}): ActivityStep => ({ label, status: "done", ...extra });

test("a finished reply reads as its footer, without the glyph the icon replaces", () => {
  const steps = [step("⚙️ X Delete Post"), step("⚙️ X Delete Post"), step("⚙️ X My Posts")];
  assert.deepEqual(activityLine({ ...settled, statusLine: "✓ 3 steps · 14s", steps }), {
    text: "3 steps · 14s",
    namesOnlyStep: false,
    canOpen: true,
  });
  assert.equal(activityLine({ ...settled, statusLine: "⏹ Stopped · 3 steps · 12s", steps }).text, "Stopped · 3 steps · 12s");
  assert.equal(activityLine({ ...settled, statusLine: "↓ Continued below", steps }).text, "Continued below");
});

test("a lone step is named in place of its count, in every card language", () => {
  for (const [statusLine, label, text] of [
    ["✓ 1 step · 9s", "🔎 Searching the web", "Searching the web · 9s"],
    ["✓ 1 ステップ · 9秒", "🔎 ウェブを検索", "ウェブを検索 · 9秒"],
    ["✓ 1 个步骤 · 9秒", "🔎 搜索网页", "搜索网页 · 9秒"],
    ["⏹ Stopped · 1 step · 12s", "⚙️ X Delete Post", "Stopped · X Delete Post · 12s"],
  ]) {
    assert.deepEqual(activityLine({ ...settled, statusLine, steps: [step(label)] }), {
      text,
      namesOnlyStep: true,
      canOpen: false,
    });
  }
});

test("a lone step still opens when it has an input or a result to show", () => {
  const steps = [step("🔎 Searching the web", { input: '{ "query": "beta" }' })];
  const line = activityLine({ ...settled, statusLine: "✓ 1 step · 9s", steps });
  assert.equal(line.text, "Searching the web · 9s");
  assert.equal(line.canOpen, true);
});

test("one folded label is not one step: its footer keeps the count", () => {
  assert.deepEqual(activityLine({ ...settled, statusLine: "✓ 3 steps · 20s", steps: ["🔎 Searching the web ×3"] }), {
    text: "3 steps · 20s",
    namesOnlyStep: false,
    canOpen: true,
  });
  // A lone label under a "1 step" footer is that step.
  assert.deepEqual(activityLine({ ...settled, statusLine: "✓ 1 step · 9s", steps: ["💻 Running a command"] }), {
    text: "Running a command · 9s",
    namesOnlyStep: true,
    canOpen: false,
  });
});

test("a card that ended without its footer counts its steps, but never past the cap", () => {
  const two = [step("⚙️ X My Posts"), step("⚙️ X Delete Post")];
  assert.equal(activityLine({ ...settled, statusLine: null, steps: two }).text, "2 steps");
  // English steps under a Japanese app are counted in English; steps that don't say follow the app.
  assert.equal(activityLine({ ...settled, lang: "ja", statusLine: null, steps: two }).text, "2 steps");
  assert.equal(activityLine({ ...settled, lang: "ja", statusLine: null, steps: [step("🔎 ウェブを検索"), step("🧭 ブラウザを操作")] }).text, "2 ステップ");
  assert.equal(activityLine({ ...settled, lang: "ja", statusLine: null, steps: [step("⚙️ 動画"), step("⚙️ 動画")] }).text, "2 ステップ");
  assert.equal(activityLine({ ...settled, statusLine: null, steps: two, cap: 2 }).text, null);
  assert.deepEqual(activityLine({ ...settled, statusLine: null, steps: [two[0]] }), {
    text: "X My Posts",
    namesOnlyStep: true,
    canOpen: false,
  });
  // Label-only steps are folded and capped: no number to give.
  assert.deepEqual(activityLine({ ...settled, statusLine: null, steps: ["🔎 Searching the web ×3"] }), {
    text: null,
    namesOnlyStep: false,
    canOpen: true,
  });
});

test("while working the line is the current step, then the count", () => {
  const steps = [step("⚙️ X My Posts"), step("⚙️ X Delete Post", { status: "working" })];
  assert.deepEqual(activityLine({ working: true, workingLabel: "X Delete Post", statusLine: "2 steps", steps, lang: "en" }), {
    text: "X Delete Post · 2 steps",
    namesOnlyStep: false,
    canOpen: true,
  });
  // The first step: the line already says all there is.
  assert.deepEqual(
    activityLine({ working: true, workingLabel: "X My Posts", statusLine: null, steps: [steps[0]], lang: "en" }),
    { text: "X My Posts", namesOnlyStep: true, canOpen: false },
  );
  // The agent's own note is not the step's name, so the step is worth opening.
  assert.equal(
    activityLine({ working: true, workingLabel: "Checking the account…", statusLine: null, steps: [steps[0]], lang: "en" }).canOpen,
    true,
  );
  assert.deepEqual(activityLine({ working: true, workingLabel: "Working on it…", statusLine: null, steps: [], lang: "en" }), {
    text: "Working on it…",
    namesOnlyStep: false,
    canOpen: false,
  });
});

test("nothing to say and nothing to open", () => {
  assert.deepEqual(activityLine({ ...settled, statusLine: null, steps: [] }), { text: null, namesOnlyStep: false, canOpen: false });
});
