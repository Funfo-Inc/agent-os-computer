import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { seedBuiltInCliSkills } from "./builtin-cli-skills.js";
import { tenantSharedSkillsPath } from "./config.js";

const base = mkdtempSync(join(tmpdir(), "agent-os-builtin-cli-skills-"));
after(() => rmSync(base, { recursive: true, force: true }));

function skill(dir: string, id: string, body: string): void {
  mkdirSync(join(dir, id, "references"), { recursive: true });
  writeFileSync(join(dir, id, "SKILL.md"), `---\nname: ${id}\ndescription: ${body}\n---\n${body}\n`);
  writeFileSync(join(dir, id, "references", "notes.md"), body);
}

test("built-in packs land on the volume when absent, never over a copy already there, then publish", async () => {
  const source = join(base, "source");
  const root = join(base, "root");
  skill(source, "gws-gmail", "baked gmail");
  skill(source, "lark-im", "baked im");
  mkdirSync(join(source, "not a skill"), { recursive: true });
  // A newer copy an Update wrote earlier must survive.
  skill(tenantSharedSkillsPath(root), "lark-im", "updated im");

  const imports: string[] = [];
  const result = await seedBuiltInCliSkills({
    root,
    sourceDir: source,
    importFromDisk: async (dir) => {
      imports.push(dir);
      return { imported: ["gws-gmail"], skipped: ["lark-im"], errors: [] };
    },
  });

  assert.deepEqual(result.copied, ["gws-gmail"]);
  assert.deepEqual(imports, [source]);
  const skills = tenantSharedSkillsPath(root);
  assert.match(readFileSync(join(skills, "gws-gmail", "references", "notes.md"), "utf8"), /baked gmail/);
  assert.match(readFileSync(join(skills, "lark-im", "SKILL.md"), "utf8"), /updated im/);

  // A reboot copies nothing new.
  const again = await seedBuiltInCliSkills({
    root,
    sourceDir: source,
    importFromDisk: async () => ({ imported: [], skipped: ["gws-gmail", "lark-im"], errors: [] }),
  });
  assert.deepEqual(again.copied, []);
});

test("an image without built-in packs does nothing", async () => {
  let called = false;
  const result = await seedBuiltInCliSkills({
    root: join(base, "root2"),
    sourceDir: join(base, "missing"),
    importFromDisk: async () => {
      called = true;
      return { imported: [], skipped: [], errors: [] };
    },
  });
  assert.deepEqual(result, { copied: [], imported: [], skipped: [], errors: [] });
  assert.equal(called, false);
});
