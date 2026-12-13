import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

/**
 * The first file in `supabase/migrations` is the baseline: the whole schema as
 * of 2026-12-12, in place of the 187 migrations written up to that day. It
 * keeps the number of the last of them, so a database that ran them all
 * counts it as applied and never runs it.
 *
 * Three things would break that quietly, and nothing else notices them:
 *
 * - A migration numbered before the baseline. On an empty database it would
 *   run first, before any table exists. A branch started before the baseline
 *   can carry one: give it a new number.
 * - An edit to the baseline. Every database that exists already counts it as
 *   applied, so the edit would reach new installs only.
 * - A change to the files it replaced. A database older than the baseline is
 *   brought to it with those (`local/vm/migrate.mjs`), and the baseline was
 *   proven equal to what exactly those files build.
 */

const MIGRATIONS = "supabase/migrations";
const BEFORE_BASELINE = "supabase/migrations-before-baseline";
const BASELINE = "20261212110000_baseline.sql";
const BASELINE_SHA256 = "8ae838296ecc752d1149d6097378b171af138b6f7c5579ddfed3d8d48dfe35d5";
/** Over every replaced file, in order: its name, a line break, its bytes. */
const BEFORE_BASELINE_SHA256 = "1fce36b608077a70d21e9f47dad6da04e0cec7ac9c8e4f9753e7169337138cfd";

const migrationsIn = (folder: string) =>
  existsSync(folder)
    ? readdirSync(folder)
        .filter((file) => /^\d+_.+\.sql$/.test(file))
        .sort()
    : [];
const numberOf = (file: string) => file.slice(0, file.indexOf("_"));

test("the baseline is the first migration and every other one is numbered after it", () => {
  const files = migrationsIn(MIGRATIONS);
  assert.equal(files[0], BASELINE, `${files[0]} sorts before the baseline: give it a number after ${numberOf(BASELINE)}`);
  for (const file of files.slice(1)) {
    assert.match(numberOf(file), /^\d{14}$/, `${file}: a migration's number is a 14-digit time`);
    assert.ok(numberOf(file) > numberOf(BASELINE), `${file} is numbered before the baseline`);
  }
});

test("the baseline is not edited", () => {
  const hash = createHash("sha256").update(readFileSync(`${MIGRATIONS}/${BASELINE}`)).digest("hex");
  assert.equal(hash, BASELINE_SHA256, "a change to the schema is a new migration file, never an edit to the baseline");
});

test("the migrations the baseline replaced are all there, unchanged, and end at its number", () => {
  const files = migrationsIn(BEFORE_BASELINE);
  // The open-source tree leaves them out: no database made from it is older than the baseline.
  if (files.length === 0) return;
  assert.equal(files.length, 187);
  assert.equal(numberOf(files[files.length - 1]), numberOf(BASELINE), "the last of them records the baseline's number");
  const hash = createHash("sha256");
  for (const file of files) hash.update(`${file}\n`).update(readFileSync(`${BEFORE_BASELINE}/${file}`));
  assert.equal(hash.digest("hex"), BEFORE_BASELINE_SHA256, "the replaced migrations are history: none is changed, added or removed");
});
