import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

import { listAgentWorkspaceTree, type WorkspaceTreeEntry } from "./workspace-tree.js";

function flatten(entries: WorkspaceTreeEntry[]): string[] {
  return entries.flatMap((e) => [e.path, ...flatten(e.children ?? [])]);
}

describe("listAgentWorkspaceTree", () => {
  let root: string;
  const outputsRel = "users/u/workspace/t1/outputs";

  before(async () => {
    root = await mkdtemp(path.join(tmpdir(), "ws-tree-"));
    const agent = path.join(root, "agents", "browser-a");
    // A browser agent's Chromium profile: a dot-directory that sorts before
    // `users/` and holds more files than the walker's whole entry budget.
    const profile = path.join(agent, ".config", "browser", "profile", "Default");
    await mkdir(profile, { recursive: true });
    for (let i = 0; i < 1100; i += 1) {
      await writeFile(path.join(profile, `f${i}`), "x");
    }
    const outputs = path.join(agent, outputsRel);
    await mkdir(outputs, { recursive: true });
    await writeFile(path.join(outputs, "report.md"), "# report");
    await writeFile(path.join(outputs, ".hidden-file"), "h");
    await mkdir(path.join(outputs, ".venv", "lib"), { recursive: true });
    await writeFile(path.join(outputs, ".venv", "lib", "site.py"), "");
  });

  after(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("skips dot-directories so the entry budget reaches the user's files", async () => {
    const result = await listAgentWorkspaceTree(root, "browser-a", "");
    assert.ok("entries" in result, JSON.stringify(result));
    const paths = flatten(result.entries);
    assert.ok(!paths.some((p) => p === ".config" || p.startsWith(".config/")), "profile dir walked");
    assert.ok(paths.includes(`${outputsRel}/report.md`), `missing report.md in ${paths.join(",")}`);
    assert.ok(paths.length < 50, `budget still spent: ${paths.length} entries`);
  });

  it("keeps dot-files but not dot-directories, at any depth", async () => {
    const result = await listAgentWorkspaceTree(root, "browser-a", outputsRel);
    assert.ok("entries" in result, JSON.stringify(result));
    const names = result.entries.map((e) => e.name).sort();
    assert.deepEqual(names, [".hidden-file", "report.md"]);
  });
});

// The walk runs in the server, outside the sandbox the agent's commands run
// in. A link the agent made must not carry the listing out of its folder.
describe("listAgentWorkspaceTree and links", () => {
  let root: string;

  before(async () => {
    root = await mkdtemp(path.join(tmpdir(), "ws-tree-links-"));
    const agent = path.join(root, "agents", "sales");
    await mkdir(path.join(root, "data", "traces"), { recursive: true });
    await writeFile(path.join(root, "data", "mastra.db"), "conversations");
    await mkdir(path.join(root, "agents", "other", "private"), { recursive: true });
    await writeFile(path.join(root, "agents", "other", "private", "plan.md"), "theirs");
    await mkdir(path.join(agent, "reference"), { recursive: true });
    await mkdir(path.join(agent, "users", "u1", "workspace"), { recursive: true });
    await mkdir(path.join(agent, "users", "u2", "workspace"), { recursive: true });
    await writeFile(path.join(agent, "reference", "guide.md"), "guide");
    await writeFile(path.join(agent, "users", "u2", "workspace", "theirs.txt"), "u2");
    await symlink(path.join(root, "data"), path.join(agent, "reference", "data"));
    await symlink(path.join(root, "data", "mastra.db"), path.join(agent, "reference", "db.txt"));
    await symlink(path.join(root, "agents", "other"), path.join(agent, "users", "u1", "workspace", "other"));
    await symlink(path.join(agent, "users", "u2"), path.join(agent, "users", "u1", "workspace", "u2"));
    await symlink(path.join(agent, "reference", "guide.md"), path.join(agent, "reference", "guide-link.md"));
  });

  after(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("leaves out links that lead outside the agent's folder or into another person's", async () => {
    const result = await listAgentWorkspaceTree(root, "sales", "");
    assert.ok("entries" in result);
    const paths = flatten(result.entries);
    assert.ok(paths.includes("reference/guide.md"));
    assert.ok(paths.includes("reference/guide-link.md"), "a link that stays inside is listed");
    for (const hidden of [
      "reference/data",
      "reference/data/mastra.db",
      "reference/db.txt",
      "users/u1/workspace/other",
      "users/u1/workspace/other/private/plan.md",
      "users/u1/workspace/u2",
      "users/u1/workspace/u2/workspace/theirs.txt",
    ]) {
      assert.ok(!paths.includes(hidden), `${hidden} must not be listed`);
    }
    assert.ok(paths.includes("users/u2/workspace/theirs.txt"), "the real folder is still listed under its own name");
  });

  it("refuses to list a directory reached through such a link", async () => {
    assert.deepEqual(await listAgentWorkspaceTree(root, "sales", "reference/data"), {
      error: "path links outside the agent's files",
    });
    assert.deepEqual(await listAgentWorkspaceTree(root, "sales", "users/u1/workspace/u2"), {
      error: "path links outside the agent's files",
    });
    assert.deepEqual(await listAgentWorkspaceTree(root, "sales", "../other"), { error: "path escapes agent workspace" });
  });
});
