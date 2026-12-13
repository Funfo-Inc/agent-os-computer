import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readlinkSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";

import { agentClaudeHome } from "./config.js";
import {
  LEGACY_ROOT,
  claudeProjectFolders,
  claudeProjectName,
  fromLegacyRoot,
  legacyRootLink,
  movedClaudeProjectName,
  moveClaudeProjects,
} from "./root-move.js";

test("a path under the old folder is named by the new one, and nothing else changes", () => {
  assert.equal(fromLegacyRoot("/home/mastra/agents/cody/app", "/home/agentos"), "/home/agentos/agents/cody/app");
  assert.equal(fromLegacyRoot("/home/mastra", "/home/agentos"), "/home/agentos");
  // Not under it: a folder whose name only starts the same, a relative path, a Mac path.
  assert.equal(fromLegacyRoot("/home/mastra-old/x", "/home/agentos"), "/home/mastra-old/x");
  assert.equal(fromLegacyRoot("users/u/on-this-mac/x", "/home/agentos"), "users/u/on-this-mac/x");
  assert.equal(fromLegacyRoot("/Users/me/Dev/acme", "/home/agentos"), "/Users/me/Dev/acme");
  // The cloud, where the folder has not moved.
  assert.equal(fromLegacyRoot("/home/mastra/agents/cody", LEGACY_ROOT), "/home/mastra/agents/cody");
});

test("Claude Code's folder for a directory, before and after the move", () => {
  assert.equal(claudeProjectName("/home/mastra/agents/cody"), "-home-mastra-agents-cody");
  assert.equal(claudeProjectName("/home/agentos/agents/cody/users/u_example.com"), "-home-agentos-agents-cody-users-u-example-com");
  assert.equal(movedClaudeProjectName("-home-mastra-agents-cody", "/home/agentos"), "-home-agentos-agents-cody");
  assert.equal(movedClaudeProjectName("-home-mastra", "/home/agentos"), "-home-agentos");
  // Already new, made from somewhere else, or nothing moved.
  assert.equal(movedClaudeProjectName("-home-agentos-agents-cody", "/home/agentos"), null);
  assert.equal(movedClaudeProjectName("-Users-wei-Dev-acme", "/home/agentos"), null);
  assert.equal(movedClaudeProjectName("-home-mastraX", "/home/agentos"), null);
  assert.equal(movedClaudeProjectName("-home-mastra-agents-cody", LEGACY_ROOT), null);
});

test("no link is claimed where the old folder is not one", () => {
  // A developer's machine or CI: there is no /home/mastra link to the root.
  const root = mkdtempSync(join(tmpdir(), "root-move-link-"));
  try {
    assert.equal(legacyRootLink(root), null);
    assert.equal(legacyRootLink(LEGACY_ROOT), null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

let scratch: string;
let root: string;

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), "root-move-"));
  root = join(scratch, "agentos");
});

afterEach(() => {
  rmSync(scratch, { recursive: true, force: true });
});

/** A Claude Code session file under `<home>/.claude/projects/<folder>/`. */
function session(home: string, folder: string, id: string): string {
  const dir = join(home, ".claude", "projects", folder);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${id}.jsonl`);
  writeFileSync(file, "{}\n");
  return file;
}

/** The same, where the `claude` front keeps an agent's sessions (shims/claude: CLAUDE_CONFIG_DIR). */
function frontSession(slug: string, folder: string, id: string): string {
  const dir = join(agentClaudeHome(root, slug), "config", "projects", folder);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${id}.jsonl`);
  writeFileSync(file, "{}\n");
  return file;
}

test("Claude Code's projects folders: each agent's own config folder, the server's HOME and every agent HOME", () => {
  frontSession("cody", "-x", "front");
  session(root, "-x", "s0");
  session(join(root, "agents", "cody", ".home"), "-x", "s1");
  session(join(root, "agents", "cody", ".home", "p-wei"), "-x", "s2");
  mkdirSync(join(root, "agents", "ada", ".home", "p-wei"), { recursive: true });
  assert.deepEqual(claudeProjectFolders(root).sort(), [
    join(root, "agents", "cody", ".config", "claude-code", "config", "projects"),
    join(root, ".claude", "projects"),
    join(root, "agents", "cody", ".home", ".claude", "projects"),
    join(root, "agents", "cody", ".home", "p-wei", ".claude", "projects"),
  ].sort());
});

test("an agent's session, kept where the claude front puts it, moves to the new path's name", () => {
  // What a Cody chat's `claude -p --resume <id>` looks for: the folder named
  // for the directory the run is in, under the agent's CLAUDE_CONFIG_DIR.
  const legacy = claudeProjectName(`${LEGACY_ROOT}/agents/cody/users/wei_example.com/workspace/4322c655`);
  frontSession("cody", legacy, "abc");
  assert.equal(moveClaudeProjects(root), 1);
  const current = claudeProjectName(`${root}/agents/cody/users/wei_example.com/workspace/4322c655`);
  const projects = join(agentClaudeHome(root, "cody"), "config", "projects");
  assert.ok(existsSync(join(projects, current, "abc.jsonl")));
  assert.equal(readlinkSync(join(projects, legacy)), current);
});

test("a session made under the old path is found under the new path's name, and the old name still leads to it", () => {
  const home = join(root, "agents", "cody", ".home", "p-wei");
  const legacy = claudeProjectName(`${LEGACY_ROOT}/agents/cody`);
  session(home, legacy, "abc");
  session(home, "-Users-wei-Dev-acme", "mac");

  assert.equal(moveClaudeProjects(root), 1);

  const projects = join(home, ".claude", "projects");
  const current = claudeProjectName(`${root}/agents/cody`);
  assert.ok(existsSync(join(projects, current, "abc.jsonl")), "the session is under the new name");
  assert.ok(lstatSync(join(projects, legacy)).isSymbolicLink(), "the old name is a link");
  assert.equal(readlinkSync(join(projects, legacy)), current);
  assert.ok(existsSync(join(projects, legacy, "abc.jsonl")), "and the old name still reaches the session");
  assert.ok(existsSync(join(projects, "-Users-wei-Dev-acme", "mac.jsonl")), "a folder from elsewhere is left alone");

  // The next boot finds nothing more to do.
  assert.equal(moveClaudeProjects(root), 0);
  assert.deepEqual(readdirSync(projects).sort(), [current, legacy, "-Users-wei-Dev-acme"].sort());
});

test("when both names already exist, neither is touched", () => {
  const home = join(root, "agents", "cody", ".home");
  const legacy = claudeProjectName(`${LEGACY_ROOT}/agents/cody`);
  const current = claudeProjectName(`${root}/agents/cody`);
  session(home, legacy, "old");
  session(home, current, "new");

  assert.equal(moveClaudeProjects(root), 0);
  const projects = join(home, ".claude", "projects");
  assert.ok(existsSync(join(projects, legacy, "old.jsonl")));
  assert.ok(!lstatSync(join(projects, legacy)).isSymbolicLink());
  assert.ok(existsSync(join(projects, current, "new.jsonl")));
});

test("nothing moves on a computer whose folder is still the old one", () => {
  assert.equal(moveClaudeProjects(LEGACY_ROOT), 0);
});
