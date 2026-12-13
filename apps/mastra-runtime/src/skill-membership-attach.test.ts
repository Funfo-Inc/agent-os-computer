/**
 * The skill-side mirror of the auto-attached member toolset: an agent that is a
 * Project member gets the Page/Table authoring conventions without anyone
 * putting them in `skill_names`, and loses them when it leaves its last
 * Project — while the ordinary `skill_names` sweep leaves the auto-attached dir
 * alone instead of deleting it on the next agent update.
 */
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, beforeEach, describe, it } from "node:test";

import { sharedSkillsPath } from "./config.js";
import { getProjectIndexStore } from "./projects/store.js";
import {
  materializeAttachedSkillsForAgent,
  MEMBERSHIP_AUTO_SKILL_IDS,
  syncMembershipSkillsForAgent,
  type SkillMaterializeContext,
} from "./skill-editor.js";

const SLUG = "worker";

/** A context whose editor knows two single-file skills and whose storage has no
 * blob store — enough to drive the single-file `SKILL.md` render path. */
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

const exists = async (path: string) =>
  Boolean(await stat(path).catch(() => null));

for (const AUTO_ID of MEMBERSHIP_AUTO_SKILL_IDS) {
describe(`membership-implied skill: ${AUTO_ID}`, () => {
  let root: string;
  let skillsDir: string;
  let ctx: SkillMaterializeContext;

  const roots: string[] = [];

  beforeEach(async () => {
    // A fresh root per test: getProjectIndexStore memoizes by root, so reusing
    // one would leak membership state between cases.
    root = await mkdtemp(join(tmpdir(), "agent-os-auto-skill-"));
    roots.push(root);
    await mkdir(join(root, "data"), { recursive: true });
    skillsDir = sharedSkillsPath(root, SLUG);
    ctx = contextFor(root, [AUTO_ID, "xlsx"]);
  });

  after(async () => {
    for (const dir of roots) await rm(dir, { recursive: true, force: true });
  });

  it("lays the skill down for a Project member", async () => {
    await syncMembershipSkillsForAgent(ctx, SLUG, true);

    const skillFile = join(skillsDir, AUTO_ID, "SKILL.md");
    assert.ok(await exists(skillFile), `${AUTO_ID}/SKILL.md should exist`);
    // Frontmatter values are YAML-quoted since the renderSkillMarkdown fix.
    assert.match(await readFile(skillFile, "utf8"), new RegExp(`name: "${AUTO_ID}"`));
  });

  it("writes nothing for an agent with no memberships", async () => {
    await syncMembershipSkillsForAgent(ctx, SLUG, false);
    assert.equal(await exists(join(skillsDir, AUTO_ID)), false);
  });

  it("removes the skill once the agent leaves its last Project", async () => {
    await syncMembershipSkillsForAgent(ctx, SLUG, true);
    assert.ok(await exists(join(skillsDir, AUTO_ID)));

    await syncMembershipSkillsForAgent(ctx, SLUG, false);
    assert.equal(await exists(join(skillsDir, AUTO_ID)), false);
  });

  it("keeps the skill on leaving when it was ALSO attached by name", async () => {
    await syncMembershipSkillsForAgent(ctx, SLUG, true);
    // An operator put it in `skill_names` too — that attachment outlives the
    // membership, so the sweep must not take it.
    await syncMembershipSkillsForAgent(ctx, SLUG, false, [AUTO_ID]);
    assert.ok(await exists(join(skillsDir, AUTO_ID)));
  });

  it("survives the skill_names sweep while the agent is still a member", async () => {
    await getProjectIndexStore(root).syncAgentMembership(SLUG, [
      { projectId: "p-1", role: "contributor" },
    ]);
    await syncMembershipSkillsForAgent(ctx, SLUG, true);

    // An unrelated agent update re-materializes `skill_names`, which does NOT
    // list the auto skill. Before the membership carve-out this deleted it.
    await materializeAttachedSkillsForAgent(ctx, SLUG, ["xlsx"]);

    assert.ok(await exists(join(skillsDir, "xlsx")), "explicit skill still there");
    assert.ok(await exists(join(skillsDir, AUTO_ID)), "auto skill must survive the sweep");
  });

  it("is swept by skill_names once the agent is no longer a member", async () => {
    await syncMembershipSkillsForAgent(ctx, SLUG, true);
    // No membership rows for this slug → the mirror fails closed to "not a
    // member", so the ordinary sweep reclaims the dir.
    await materializeAttachedSkillsForAgent(ctx, SLUG, ["xlsx"]);

    assert.ok(await exists(join(skillsDir, "xlsx")));
    assert.equal(await exists(join(skillsDir, AUTO_ID)), false);
  });

  it("does not pin an unresolvable auto skill against the sweep", async () => {
    await getProjectIndexStore(root).syncAgentMembership(SLUG, [
      { projectId: "p-1", role: "contributor" },
    ]);
    await syncMembershipSkillsForAgent(ctx, SLUG, true);

    // The default skill was deleted from the editor. A member agent's stale dir
    // should still be reclaimed rather than kept alive forever.
    await materializeAttachedSkillsForAgent(contextFor(root, ["xlsx"]), SLUG, ["xlsx"]);
    assert.equal(await exists(join(skillsDir, AUTO_ID)), false);
  });
});
}
