import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { runInWorkspaceScope, setWorkspaceScopingActive } from "../workspace-scope.js";
import { resolveContainedWorkspacePath, setAgentProjectRoots } from "./common.js";

// A volume like the runtime's: data/ holds mastra.db, each agent has its own
// folder, and Projects live under projects/<id>.
const root = mkdtempSync(join(tmpdir(), "contained-path-"));
const agentRoot = join(root, "agents", "alpha");
mkdirSync(join(agentRoot, "users", "u1"), { recursive: true });
mkdirSync(join(root, "data"), { recursive: true });
mkdirSync(join(root, "agents", "beta"), { recursive: true });
mkdirSync(join(root, "projects", "p1"), { recursive: true });
mkdirSync(join(root, "projects", "p2"), { recursive: true });
mkdirSync(join(agentRoot, "projects"), { recursive: true });
writeFileSync(join(root, "data", "mastra.db"), "every member's conversations");
writeFileSync(join(root, "projects", "p1", "page.md"), "member project");
writeFileSync(join(agentRoot, "users", "u1", "in.pdf"), "own file");
after(() => rmSync(root, { recursive: true, force: true }));

const resolveIn = (rel: string) => resolveContainedWorkspacePath(agentRoot, rel);
const link = (target: string, at: string) => symlinkSync(target, join(agentRoot, at));

test("plain paths inside the agent's folder resolve, existing or not", () => {
  assert.equal(resolveIn("users/u1/in.pdf"), join(agentRoot, "users/u1/in.pdf"));
  assert.equal(resolveIn("users/u1/new/out.png"), join(agentRoot, "users/u1/new/out.png"));
});

test("absolute paths and ../ escapes are refused, as before", () => {
  assert.throws(() => resolveIn(join(root, "data", "mastra.db")), /workspace-relative/);
  assert.throws(() => resolveIn("../beta/x"), /escapes the workspace root/);
});

test("a link to a file the sandbox hides is refused", () => {
  link(join(root, "data", "mastra.db"), "db.png");
  assert.throws(() => resolveIn("db.png"), /links outside the workspace root/);
});

test("a dangling link is refused: writing through it would create its target", () => {
  link(join(root, "agents", "beta", "planted.txt"), "out.txt");
  assert.throws(() => resolveIn("out.txt"), /links outside/);
});

test("a linked directory carries the check to everything under it", () => {
  link(join(root, "agents", "beta"), "beta-dir");
  assert.throws(() => resolveIn("beta-dir/new.csv"), /links outside/);
  link(join(root, "agents", "nowhere"), "gone-dir");
  assert.throws(() => resolveIn("gone-dir/new.csv"), /links outside/);
});

test("links within the agent's own folder still work", () => {
  link(join(agentRoot, "users", "u1", "in.pdf"), "alias.pdf");
  assert.equal(resolveIn("alias.pdf"), join(agentRoot, "alias.pdf"));
});

test("project links reach member projects only", () => {
  symlinkSync(join(root, "projects", "p1"), join(agentRoot, "projects", "p1"));
  symlinkSync(join(root, "projects", "p2"), join(agentRoot, "projects", "p2"));
  // Before workspaceFor records memberships: own folder only.
  assert.throws(() => resolveIn("projects/p1/page.md"), /links outside/);
  setAgentProjectRoots(agentRoot, [join(root, "projects", "p1")]);
  assert.equal(resolveIn("projects/p1/page.md"), join(agentRoot, "projects/p1/page.md"));
  assert.equal(resolveIn("projects/p1/new.md"), join(agentRoot, "projects/p1/new.md"));
  // A link the agent made itself to a project it isn't on.
  assert.throws(() => resolveIn("projects/p2/x.md"), /links outside/);
});

test("a link loop fails instead of hanging", () => {
  link(join(agentRoot, "loop-b"), "loop-a");
  link(join(agentRoot, "loop-a"), "loop-b");
  assert.throws(() => resolveIn("loop-a/x"));
});

test("with per-request scoping on, a tool is held to its person or conversation", () => {
  mkdirSync(join(agentRoot, "users", "u2", "workspace", "g1"), { recursive: true });
  writeFileSync(join(agentRoot, "users", "u2", "workspace", "g1", "group.pdf"), "group");
  writeFileSync(join(agentRoot, "users", "u2", "secret.pdf"), "u2's own");
  link(join(agentRoot, "users", "u2", "secret.pdf"), "users/u1/to-u2.pdf");
  setWorkspaceScopingActive(true);
  try {
    runInWorkspaceScope({ kind: "person", key: "p-u1", person: "u1" }, () => {
      assert.equal(resolveIn("users/u1/in.pdf"), join(agentRoot, "users/u1/in.pdf"));
      assert.throws(() => resolveIn("users/u2/secret.pdf"), /another person or conversation/);
      assert.throws(() => resolveIn("users/u1/to-u2.pdf"), /another person or conversation/);
    });
    runInWorkspaceScope({ kind: "conversation", key: "c-g1", person: "u1", conversation: "g1" }, () => {
      assert.equal(resolveIn("users/u2/workspace/g1/group.pdf"), join(agentRoot, "users/u2/workspace/g1/group.pdf"));
      assert.throws(() => resolveIn("users/u1/in.pdf"), /another person or conversation/);
    });
    // A call that carries no scope while scoping is on gets nothing personal.
    assert.throws(() => resolveIn("users/u1/in.pdf"), /another person or conversation/);
    assert.ok(resolveIn("users-free-area.txt"));
  } finally {
    setWorkspaceScopingActive(false);
  }
});
