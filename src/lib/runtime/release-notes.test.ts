import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { SUPPORTED_LOCALES } from "@/lib/i18n/locales";
import { APP_RELEASE_NOTES, agentOsReleaseHistory } from "@/lib/release-notes";
import { RUNTIME_RELEASE_NOTES, runtimeReleaseNotesFor, runtimeReleaseVersion, type RuntimeReleaseNote } from "./release-notes";

test("every new agent computer version has reviewed release notes in all supported languages", () => {
  const { version } = JSON.parse(readFileSync("apps/mastra-runtime/package.json", "utf8"));
  assert.ok(RUNTIME_RELEASE_NOTES.some((entry) => entry.version === version),
    `Add user-facing release notes for ${version} in src/lib/runtime/release-notes.ts before releasing it.`);
  assert.equal(new Set(RUNTIME_RELEASE_NOTES.map((entry) => entry.version)).size, RUNTIME_RELEASE_NOTES.length);
  assert.equal(new Set(APP_RELEASE_NOTES.map((entry) => entry.id)).size, APP_RELEASE_NOTES.length);
  for (const entry of [...APP_RELEASE_NOTES, ...RUNTIME_RELEASE_NOTES]) {
    assert.match(entry.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(new Date(`${entry.date}T00:00:00Z`).toISOString().slice(0, 10), entry.date);
    for (const locale of SUPPORTED_LOCALES) {
      const copy = entry.copy[locale];
      assert.ok(copy.title.trim());
      assert.ok(copy.changes.length > 0 && copy.changes.every((change) => change.trim()));
      assert.equal(copy.changes.length, entry.copy.en.changes.length, `${entry.date}: ${locale} omitted a change`);
    }
  }
});

test("version parsing tolerates registry hosts and build hashes but does not invent notes for unknown builds", () => {
  for (const ref of ["0.196.0", "0.196.0-7360178", "ghcr.io/example/image:0.196.0-7360178", "localhost:5000/image:0.196.0"]) {
    assert.equal(runtimeReleaseVersion(ref), "0.196.0");
  }
  for (const ref of [null, "latest", "image@sha256:abc", "0.196.0-beta.1", "0.196.0-7360178-dirty"]) {
    assert.equal(runtimeReleaseVersion(ref), null);
  }
});

test("a pinned computer sees all skipped changes, excluding its installed version and future releases", () => {
  const notes = runtimeReleaseNotesFor("image:0.194.0-123abcd", "image:0.196.0-7360178");
  assert.equal(notes.mode, "update");
  assert.deepEqual(notes.entries.map((entry) => entry.version), ["0.196.0", "0.195.0"]);
  assert.equal(notes.targetNotesAvailable, true);
  const notYetShipped = runtimeReleaseNotesFor("image:0.194.0", "image:0.195.0");
  assert.deepEqual(notYetShipped.entries.map((entry) => entry.version), ["0.195.0"]);
});

test("an up-to-date computer still has installed-version notes after an automatic update", () => {
  const notes = runtimeReleaseNotesFor("example/image:0.196.0-7360178", "ghcr.io/example/image:0.196.0-7360178");
  assert.equal(notes.mode, "installed");
  assert.deepEqual(notes.entries.map((entry) => entry.version), ["0.196.0"]);
});

test("old, unknown, missing, and newer test versions show only what the catalog supports", () => {
  const old = runtimeReleaseNotesFor("image:0.100.0", "image:0.196.0");
  assert.equal(old.historyStartsAt, "0.194.0");
  const unknown = runtimeReleaseNotesFor(null, "image:0.196.0");
  assert.equal(unknown.mode, "latest");
  assert.equal(unknown.entries.length, 1);
  const unnoted = RUNTIME_RELEASE_NOTES.filter((entry) => entry.version !== "0.197.0");
  const missing = runtimeReleaseNotesFor("image:0.196.0", "image:0.197.0", unnoted);
  assert.equal(missing.targetNotesAvailable, false);
  assert.deepEqual(missing.entries, []);
  const ahead = runtimeReleaseNotesFor("image:0.196.0", "image:0.195.0");
  assert.equal(ahead.mode, "installed");
  assert.deepEqual(ahead.entries.map((entry) => entry.version), ["0.196.0"]);
  assert.equal(runtimeReleaseNotesFor("image:0.196.0", null).mode, "installed");
  assert.deepEqual(runtimeReleaseNotesFor(null, null).entries, []);
});

test("release ranges compare numeric versions, not alphabetical order", () => {
  const catalog: RuntimeReleaseNote[] = ["1.9.0", "1.10.0", "1.11.0"].map((version) => ({ ...RUNTIME_RELEASE_NOTES[0], version }));
  assert.deepEqual(runtimeReleaseNotesFor("1.9.0", "1.10.0", catalog).entries.map((entry) => entry.version), ["1.10.0"]);
});

test("product history includes web app releases independently of the computer version", () => {
  const history = agentOsReleaseHistory("image:0.195.0");
  assert.equal(history.filter((entry) => entry.kind === "app").length, APP_RELEASE_NOTES.length);
  assert.deepEqual(history.filter((entry) => entry.kind === "computer").map((entry) => entry.version), ["0.195.0", "0.194.0"]);
  assert.ok(history.every((entry, index) => index === 0 || entry.date <= history[index - 1].date));
  assert.deepEqual(agentOsReleaseHistory(null), APP_RELEASE_NOTES);
});

test("within a day, agent computer releases come before that day's web app changes", () => {
  const history = agentOsReleaseHistory("image:0.197.0");
  // 2026-10-29 has both 0.197.0 and several web app entries.
  const day = history.filter((entry) => entry.date === "2026-10-29");
  assert.ok(day.some((entry) => entry.kind === "app"));
  assert.equal(day[0].kind === "computer" && day[0].version, "0.197.0");
  assert.ok(history.every((entry, index) => index === 0 || entry.date !== history[index - 1].date
    || !(history[index - 1].kind === "app" && entry.kind === "computer")));
});
