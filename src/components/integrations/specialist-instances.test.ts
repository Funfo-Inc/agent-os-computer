import assert from "node:assert/strict";
import { test } from "node:test";

import type { RuntimeAgentRow } from "@/components/shell/types";
import { getSpecialistTemplate } from "@/lib/specialists/templates";

import { specialistsInstallingOnServer, updatableSpecialists } from "./specialist-instances";

const office = getSpecialistTemplate("office")!;

function installed(slug: string, templateVersion: string | null, isOwner = true) {
  const row = {
    id: slug,
    slug,
    name: slug,
    status: "active",
    is_owner: isOwner,
    template_version: templateVersion,
  } as RuntimeAgentRow;
  return { fleet: { id: slug, isOwner }, row };
}

function slugsOf(entries: ReturnType<typeof installed>[]) {
  return updatableSpecialists(
    entries.map((e) => e.fleet),
    entries.map((e) => e.row),
  ).map((tpl) => tpl.slug);
}

test("a specialist of yours behind its template counts as an update", () => {
  assert.deepEqual(slugsOf([installed("office-c639fcc9", "2.0.0")]), ["office"]);
});

test("one on the template's version, or with no stamped version, does not", () => {
  assert.deepEqual(slugsOf([installed("office-c639fcc9", office.version)]), []);
  assert.deepEqual(slugsOf([installed("office-c639fcc9", null)]), []);
});

test("a teammate's instance is theirs to update, not yours", () => {
  assert.deepEqual(slugsOf([installed("office-0a1b2c3d", "2.0.0", false)]), []);
});

test("an instance still under a renamed template's old slug is found", () => {
  // `excel-<hash>` agents were installed before the rename to `office`; their
  // slug never changes, so the count has to match it through `legacySlugs`.
  assert.deepEqual(slugsOf([installed("excel-c639fcc9", "1.3.0")]), ["office"]);
});

test("an install (update or hire) this member started that the agent computer is still running is found", () => {
  const me = "user-me";
  const tools = [
    { key: "claude-code", installing: { startedBy: me } },
    { key: "codex", installing: { startedBy: "user-teammate" } },
    { key: "lark-cli", installing: null },
    { key: "browser", installing: { startedBy: null } },
  ];
  assert.deepEqual([...specialistsInstallingOnServer(tools, me)], ["claude-code"]);
  assert.equal(specialistsInstallingOnServer(tools, null).size, 0, "not signed in yet");
  assert.equal(specialistsInstallingOnServer(null, me).size, 0, "tools not loaded yet");
});
