/**
 * The skill-side mirror of the baseline toolset: every agent can write an
 * `.html` file the workspace previews, so the house style for that HTML
 * (`html-design`) has to be on every agent too — without anyone listing it in
 * `skill_names`, on agents built
 * before the image that ships it, and surviving the ordinary `skill_names`
 * sweep on every later agent update.
 */
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { sharedSkillsPath } from "./config.js";
import { RETIRED_DEFAULT_SKILL_IDS } from "./skill-bootstrap.js";
import {
  BASE_AUTO_SKILL_IDS,
  materializeAttachedSkillsForAgent,
  MEMBERSHIP_AUTO_SKILL_IDS,
  syncBaseSkillsForAgent,
  type SkillMaterializeContext,
} from "./skill-editor.js";

const BASE_ID = BASE_AUTO_SKILL_IDS[0]!;
const SLUG = "worker";
const DEFAULT_SKILLS_DIR = fileURLToPath(new URL("../default-skills", import.meta.url));

/** A context whose editor knows the given single-file skills and whose storage
 * has no blob store — enough to drive the single-file `SKILL.md` render path. */
function contextFor(root: string, knownSkillIds: string[]): SkillMaterializeContext {
  return {
    env: { root },
    editor: {
      skill: {
        getById: async (id: string) =>
          knownSkillIds.includes(id)
            ? { id, name: id, description: `${id} desc`, instructions: `body of ${id}` }
            : null,
      },
    },
    storage: { getStore: async () => undefined },
  } as unknown as SkillMaterializeContext;
}

const exists = async (path: string) => Boolean(await stat(path).catch(() => null));

describe("base skills every agent carries", () => {
  let root: string;
  let skillsDir: string;
  let ctx: SkillMaterializeContext;
  const roots: string[] = [];

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "agent-os-base-skill-"));
    roots.push(root);
    await mkdir(join(root, "data"), { recursive: true });
    skillsDir = sharedSkillsPath(root, SLUG);
    ctx = contextFor(root, [BASE_ID, "xlsx"]);
  });

  after(async () => {
    for (const dir of roots) await rm(dir, { recursive: true, force: true });
  });

  it("names html-design, the product map and goal-setting, disjoint from the membership-implied set", () => {
    assert.ok(BASE_AUTO_SKILL_IDS.includes("html-design"));
    assert.ok(BASE_AUTO_SKILL_IDS.includes("agent-os-platform"));
    assert.ok(BASE_AUTO_SKILL_IDS.includes("goal-setting"));
    for (const id of BASE_AUTO_SKILL_IDS) {
      assert.ok(!MEMBERSHIP_AUTO_SKILL_IDS.includes(id), `${id} is in both auto sets`);
    }
  });

  it("ships every base skill in the image and none under a retired id", async () => {
    // A base id with no baked dir never resolves, so it silently reaches no
    // agent; a retired id that still ships is torn down on every boot.
    for (const id of BASE_AUTO_SKILL_IDS) {
      assert.ok(await exists(join(DEFAULT_SKILLS_DIR, id, "SKILL.md")), `${id} is not baked`);
      assert.ok(!RETIRED_DEFAULT_SKILL_IDS.includes(id), `${id} is both base and retired`);
    }
    for (const id of RETIRED_DEFAULT_SKILL_IDS) {
      assert.equal(await exists(join(DEFAULT_SKILLS_DIR, id)), false, `${id} still ships`);
    }
  });

  it("is laid down on an agent build even though skill_names does not list it", async () => {
    await materializeAttachedSkillsForAgent(ctx, SLUG, ["xlsx"]);

    const skillFile = join(skillsDir, BASE_ID, "SKILL.md");
    assert.ok(await exists(join(skillsDir, "xlsx")), "explicit skill still there");
    assert.ok(await exists(skillFile), `${BASE_ID}/SKILL.md should exist`);
    assert.match(await readFile(skillFile, "utf8"), new RegExp(`name: "${BASE_ID}"`));
  });

  it("reaches an agent with no skills of its own", async () => {
    await materializeAttachedSkillsForAgent(ctx, SLUG, []);
    assert.ok(await exists(join(skillsDir, BASE_ID)));
  });

  it("survives a later skill_names sweep", async () => {
    await materializeAttachedSkillsForAgent(ctx, SLUG, ["xlsx"]);
    // An unrelated agent update re-materializes `skill_names` (still without
    // the base skill). It must not be treated as a detached orphan.
    await materializeAttachedSkillsForAgent(ctx, SLUG, ["xlsx"]);
    assert.ok(await exists(join(skillsDir, BASE_ID)));
  });

  it("is pushed by the boot sync to an agent built before the skill existed", async () => {
    // Built while the editor did not know the skill yet (fresh volume, first
    // boot of the image that adds it): nothing to lay down.
    await materializeAttachedSkillsForAgent(contextFor(root, ["xlsx"]), SLUG, ["xlsx"]);
    assert.equal(await exists(join(skillsDir, BASE_ID)), false);

    // The bootstrap published it and pushes it to every agent.
    await syncBaseSkillsForAgent(ctx, SLUG);
    assert.ok(await exists(join(skillsDir, BASE_ID, "SKILL.md")));
    assert.ok(await exists(join(skillsDir, "xlsx")), "the push touches only the base skill");
  });

  it("does not pin an unresolvable base skill against the sweep", async () => {
    await materializeAttachedSkillsForAgent(ctx, SLUG, ["xlsx"]);
    assert.ok(await exists(join(skillsDir, BASE_ID)));

    // The default skill was retired from the editor. The stale dir must be
    // reclaimed on the next build rather than kept alive forever.
    await materializeAttachedSkillsForAgent(contextFor(root, ["xlsx"]), SLUG, ["xlsx"]);
    assert.equal(await exists(join(skillsDir, BASE_ID)), false);
  });

  it("listing it in skill_names explicitly changes nothing", async () => {
    await materializeAttachedSkillsForAgent(ctx, SLUG, ["xlsx", BASE_ID]);
    assert.ok(await exists(join(skillsDir, BASE_ID, "SKILL.md")));
    await materializeAttachedSkillsForAgent(ctx, SLUG, ["xlsx"]);
    assert.ok(await exists(join(skillsDir, BASE_ID, "SKILL.md")));
  });
});
