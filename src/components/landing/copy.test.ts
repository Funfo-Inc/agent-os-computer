import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import sharp from "sharp";

import { LANDING_COPY, LANDING_META, LANDING_SHARE_CARD_SIZE, landingShareCardUrl } from "./copy";

// The landing page's copy guard, the same job docs/marketing/check-landing-page.mjs
// did for the static page: every string a component asks for exists in both
// locales, both tables carry the same keys, nothing is left untranslated, and
// no string sits in a table without a component using it.

const LANDING_DIR = __dirname;

function tsxFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) out.push(...tsxFiles(path));
    else if (entry.endsWith(".tsx")) out.push(path);
  }
  return out;
}

/**
 * Every string literal handed to `t(...)` / `tx(...)` across the landing
 * components, plus the nav's link labels, which reach `t` through `link.en`.
 */
function usedStrings(): Set<string> {
  const used = new Set<string>();
  const call = /\bt(?:x)?\(\s*"((?:[^"\\]|\\.)*)"/g;
  const navLink = /\bhref:\s*"[^"]*",\s*en:\s*"((?:[^"\\]|\\.)*)"/g;
  for (const file of tsxFiles(LANDING_DIR)) {
    const source = readFileSync(file, "utf8");
    for (const match of [...source.matchAll(call), ...source.matchAll(navLink)]) {
      used.add(JSON.parse(`"${match[1]}"`));
    }
  }
  return used;
}

const LOCALES = ["ja", "zh-CN"] as const;

/** Identifiers, not prose — a channel name is the same in every script. */
// A specialist's persona name is an identifier, not prose — it never translates
// (docs/specialists.md § Naming). The job label may translate.
const SAME_IN_EVERY_SCRIPT = new Set([
  "Google Workspace Sam",
  "© 2026 Funfo Inc.",
]);

test("both locale tables carry exactly the same English keys", () => {
  const ja = Object.keys(LANDING_COPY.ja).sort();
  const zh = Object.keys(LANDING_COPY["zh-CN"]).sort();
  assert.deepEqual(ja, zh);
});

test("every string a component uses is translated in every locale", () => {
  const used = usedStrings();
  assert.ok(used.size > 100, `expected the scan to find the page's strings, found ${used.size}`);
  for (const locale of LOCALES) {
    const missing = [...used].filter((en) => !(en in LANDING_COPY[locale]));
    assert.deepEqual(missing, [], `${locale}: strings used by a component but missing from the table`);
  }
});

test("no table entry is orphaned — a string nothing renders is a string nobody proofreads", () => {
  const used = usedStrings();
  const orphans = Object.keys(LANDING_COPY.ja).filter((en) => !used.has(en));
  assert.deepEqual(orphans, []);
});

test("translations are present and are not the English", () => {
  for (const locale of LOCALES) {
    for (const [en, translated] of Object.entries(LANDING_COPY[locale])) {
      assert.ok(translated.trim().length > 0, `${locale}: empty translation for ${JSON.stringify(en)}`);
      // Product names and prices are the same in every script; anything longer must differ.
      if (en.length > 12 && !SAME_IN_EVERY_SCRIPT.has(en)) {
        assert.notEqual(translated, en, `${locale}: untranslated English for ${JSON.stringify(en)}`);
      }
    }
  }
});

test("slot templates keep their slots in every locale", () => {
  const slots = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
  for (const [en, ja] of Object.entries(LANDING_COPY.ja)) {
    const expected = slots(en);
    if (expected.length === 0) continue;
    assert.deepEqual(slots(ja), expected, `ja: slots differ for ${JSON.stringify(en)}`);
    assert.deepEqual(slots(LANDING_COPY["zh-CN"][en] ?? ""), expected, `zh-CN: slots differ for ${JSON.stringify(en)}`);
  }
});

test("the tab title and description exist for every locale", () => {
  for (const locale of ["en", ...LOCALES] as const) {
    assert.ok(LANDING_META[locale].title.length > 0);
    assert.ok(LANDING_META[locale].description.length > 0);
  }
});

test("every locale has a share card of the size the metadata declares", async () => {
  for (const locale of ["en", ...LOCALES] as const) {
    const card = join(LANDING_DIR, "../../../public", landingShareCardUrl(locale));
    const { width, height } = await sharp(card).metadata();
    assert.deepEqual({ width, height }, LANDING_SHARE_CARD_SIZE, locale);
  }
});
