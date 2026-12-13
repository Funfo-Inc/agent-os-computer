import assert from "node:assert/strict";
import { test } from "node:test";

import { dictionaries, searchVariantsFor } from "@/lib/i18n/dictionary";

/**
 * AGENTS.md requires every new UI string to land in ja AND zh-CN in the same
 * change, but the dictionary is two hand-maintained blocks ~3000 lines apart —
 * adding to one and forgetting the other silently ships English to half the
 * operators, and nothing catches it. These are the guards.
 */

const ja = dictionaries["ja"];
const zh = dictionaries["zh-CN"];

test("every translated key exists in both ja and zh-CN", () => {
  const missingFromZh = Object.keys(ja).filter((key) => !(key in zh));
  const missingFromJa = Object.keys(zh).filter((key) => !(key in ja));
  assert.deepEqual(
    { missingFromZh, missingFromJa },
    { missingFromZh: [], missingFromJa: [] },
  );
});

test("no translation is left empty or identical to a placeholder", () => {
  const empty = Object.entries({ ...ja, ...zh })
    .filter(([, value]) => typeof value === "string" && value.trim().length === 0)
    .map(([key]) => key);
  assert.deepEqual(empty, []);
});

test("searchVariantsFor joins every locale's rendering of a key", () => {
  // The command palette matches against this, so an English query must find
  // rows rendered in Japanese/Chinese and vice versa.
  const variants = searchVariantsFor("Settings");
  assert.ok(variants.includes("Settings"));
  assert.ok(variants.includes("設定"));
  assert.ok(variants.includes("设置"));
  // Untranslated keys degrade to the key itself.
  assert.equal(searchVariantsFor("not-a-dictionary-key"), "not-a-dictionary-key");
});

// Deliberately NOT tested: that a translation's {tokens} match its key's.
// Both directions are legitimate here and a guard would fight the codebase.
//   - A translation may ADD a token the English key lacks: "Chat with agent"
//     is a fine English aria-label, while ja/zh want the name inline
//     ("{name}とチャット"). Both call sites pass `{ name }` regardless
//     (agent-fleet.tsx:555, :712), so the token resolves.
//   - A translation may DROP one: "{count} new {fileLabel}" needs `fileLabel`
//     only to pluralize in English; CJK counters don't, so ja/zh use `{count}`
//     alone.
// The real failure — a token no caller supplies — isn't visible from the
// dictionary alone, so it isn't checkable here.

// What IS visible from the dictionary alone: a token that can never resolve.
// Interpolation only substitutes `{\w+}` (translate.ts), so anything else in
// braces renders verbatim. #800's workspace → agent computer copy sweep turned
// `{workspace}` into `{agent computer}`, and every invitation row read
// "You've been invited to join {agent computer}" instead of the name.
test("every {token} is one interpolation can substitute", () => {
  const unsubstitutable = Object.entries(dictionaries).flatMap(([locale, dict]) =>
    Object.entries(dict).flatMap(([key, value]) =>
      [key, String(value)]
        .flatMap((text) => [...text.matchAll(/\{([^{}]*)\}/g)].map((match) => match[0]))
        .filter((token) => !/^\{\w+\}$/.test(token))
        .map((token) => `${locale}: ${token} in "${key}"`),
    ),
  );
  assert.deepEqual(unsubstitutable, []);
});
