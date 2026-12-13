/**
 * Retiring a default skill must reach the copies nobody listed: a
 * membership-implied skill (`project-slides`) was laid down on agents whose
 * `skill_names` never named it, so a sweep keyed on `skill_names` alone leaves
 * the retired guidance in front of them until their next update.
 */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";

import { sharedSkillsPath } from "./config.js";
import { RETIRED_DEFAULT_SKILL_IDS } from "./skill-bootstrap.js";
import { MEMBERSHIP_AUTO_SKILL_IDS, sweepSkillFromAllAgents } from "./skill-editor.js";

const exists = async (path: string) => Boolean(await stat(path).catch(() => null));

describe("sweepSkillFromAllAgents", () => {
  const roots: string[] = [];
  after(async () => {
    for (const dir of roots) await rm(dir, { recursive: true, force: true });
  });

  async function seed(root: string, slug: string, ids: string[]) {
    for (const id of ids) {
      const dir = join(sharedSkillsPath(root, slug), id);
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, "SKILL.md"), `---\nname: ${id}\n---\n`);
    }
  }

  it("removes the skill from every agent, listed or not, and leaves the rest", async () => {
    const root = await mkdtemp(join(tmpdir(), "agent-os-retire-sweep-"));
    roots.push(root);
    await seed(root, "manager", ["project-authoring", "project-slides"]);
    await seed(root, "writer", ["project-slides", "xlsx"]);
    await seed(root, "analyst", ["xlsx"]);

    const swept = await sweepSkillFromAllAgents(root, "project-slides");

    assert.deepEqual(swept.sort(), ["manager", "writer"]);
    assert.equal(await exists(join(sharedSkillsPath(root, "manager"), "project-slides")), false);
    assert.equal(await exists(join(sharedSkillsPath(root, "writer"), "project-slides")), false);
    assert.ok(await exists(join(sharedSkillsPath(root, "manager"), "project-authoring")));
    assert.ok(await exists(join(sharedSkillsPath(root, "writer"), "xlsx")));
    assert.ok(await exists(join(sharedSkillsPath(root, "analyst"), "xlsx")));
  });

  it("is a no-op on a volume with no agents", async () => {
    const root = await mkdtemp(join(tmpdir(), "agent-os-retire-sweep-"));
    roots.push(root);
    assert.deepEqual(await sweepSkillFromAllAgents(root, "project-slides"), []);
  });

  it("never reaches outside an agent's skills dir", async () => {
    const root = await mkdtemp(join(tmpdir(), "agent-os-retire-sweep-"));
    roots.push(root);
    await seed(root, "manager", ["xlsx"]);
    assert.deepEqual(await sweepSkillFromAllAgents(root, ".."), []);
    assert.deepEqual(await sweepSkillFromAllAgents(root, ""), []);
    assert.ok(await exists(join(sharedSkillsPath(root, "manager"), "xlsx")));
  });

  it("retires project-slides and no longer implies it through membership", () => {
    assert.ok(RETIRED_DEFAULT_SKILL_IDS.includes("project-slides"));
    assert.ok(!MEMBERSHIP_AUTO_SKILL_IDS.includes("project-slides"));
  });
});
