/**
 * The skill sync works in the agent's own folder, which the agent's commands
 * can write. A link a command left at `skills/` (or at one skill's folder, or
 * beside them) must be removed as a link, never followed: the sweep of
 * skills an agent no longer has once removed everything the link led to,
 * the Keychain's folder and every other agent's included.
 */
import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { sharedSkillsPath } from "./config.js";
import {
  layDownMissingSkillsForAgent,
  materializeAttachedSkillsForAgent,
  sweepSkillFromAllAgents,
  syncMembershipSkillsForAgent,
  type SkillMaterializeContext,
} from "./skill-editor.js";

function contextFor(root: string, known: string[]): SkillMaterializeContext {
  return {
    env: { root },
    editor: {
      skill: {
        getById: async (id: string) =>
          known.includes(id) ? { id, name: id, description: `${id} desc`, instructions: `body of ${id}` } : null,
      },
    },
    storage: { getStore: async () => undefined },
  } as unknown as SkillMaterializeContext;
}

/** A volume with a Keychain and another agent beside the one whose skills are synced. */
function volume() {
  const root = mkdtempSync(join(tmpdir(), "skill-links-"));
  // The Project index the sync asks about membership lives here.
  mkdirSync(join(root, "data"), { recursive: true });
  mkdirSync(join(root, "config"), { recursive: true });
  writeFileSync(join(root, "config", "runtime-secrets.enc.json"), "KEYCHAIN");
  mkdirSync(join(root, "agents", "other"), { recursive: true });
  writeFileSync(join(root, "agents", "other", "notes.txt"), "the other agent's");
  mkdirSync(join(root, "agents", "worker"), { recursive: true });
  const untouched = () => {
    assert.equal(readFileSync(join(root, "config", "runtime-secrets.enc.json"), "utf8"), "KEYCHAIN");
    assert.equal(readFileSync(join(root, "agents", "other", "notes.txt"), "utf8"), "the other agent's");
  };
  return { root, skills: sharedSkillsPath(root, "worker"), untouched, done: () => rmSync(root, { recursive: true, force: true }) };
}

test("a link at skills/ is removed, not followed: the sync and its sweep touch nothing it led to", async () => {
  const { root, skills, untouched, done } = volume();
  try {
    symlinkSync(root, skills);
    await materializeAttachedSkillsForAgent(contextFor(root, ["xlsx"]), "worker", ["xlsx"]);
    untouched();
    assert.equal(lstatSync(skills).isSymbolicLink(), false);
    assert.equal(readFileSync(join(skills, "xlsx", "SKILL.md"), "utf8").includes("body of xlsx"), true);
    assert.equal(existsSync(join(root, "xlsx")), false, "nothing was written where the link led");
    // Readable by the agent's commands, as skills always were.
    assert.equal(statSync(join(skills, "xlsx")).mode & 0o777, 0o755);
    assert.equal(statSync(join(skills, "xlsx", "SKILL.md")).mode & 0o777, 0o644);
  } finally {
    done();
  }
});

test("a link at one skill's folder, or beside the skills, is removed as a link", async () => {
  const { root, skills, untouched, done } = volume();
  try {
    mkdirSync(skills, { recursive: true });
    symlinkSync(join(root, "config"), join(skills, "xlsx"));
    symlinkSync(join(root, "agents", "other"), join(skills, "junk"));
    await materializeAttachedSkillsForAgent(contextFor(root, ["xlsx"]), "worker", ["xlsx"]);
    untouched();
    assert.deepEqual(readdirSync(skills), ["xlsx"]);
    assert.equal(lstatSync(join(skills, "xlsx")).isDirectory(), true);
  } finally {
    done();
  }
});

test("the narrower syncs and the fleet sweep do nothing through a link at skills/", async () => {
  const { root, skills, untouched, done } = volume();
  try {
    symlinkSync(root, skills);
    // Leaving its last Project: removes `skills/project-authoring`, which through the link is `<root>/project-authoring`.
    mkdirSync(join(root, "project-authoring"));
    await syncMembershipSkillsForAgent(contextFor(root, []), "worker", false);
    assert.ok(existsSync(join(root, "project-authoring")));
    // A retired skill swept from every agent: `config` through the link would be the Keychain's folder.
    await sweepSkillFromAllAgents(root, "config");
    untouched();
    // Laying down what is missing goes in a real folder.
    await layDownMissingSkillsForAgent(contextFor(root, ["config"]), "worker", ["config"]);
    untouched();
    assert.equal(lstatSync(skills).isSymbolicLink(), false);
    assert.ok(existsSync(join(skills, "config", "SKILL.md")));
  } finally {
    done();
  }
});
