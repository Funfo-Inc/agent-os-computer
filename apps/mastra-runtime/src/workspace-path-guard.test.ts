import assert from "node:assert/strict";
import { test } from "node:test";

import { agentWorkspaceRoot, landingAllowed, lexicalWorkspacePath } from "./workspace-path-guard.js";

const realAgentRoot = "/vol/agents/sales";
const realProjectRoots = ["/vol/projects/p1"];
const lands = (lexicalRel: string, landing: string) =>
  landingAllowed({ realAgentRoot, realProjectRoots, lexicalRel, landing });

test("a path may land anywhere in the agent's own shared files", () => {
  assert.equal(lands("", "/vol/agents/sales"), true);
  assert.equal(lands("notes.md", "/vol/agents/sales/notes.md"), true);
  assert.equal(lands("reference/a.md", "/vol/agents/sales/skills/b.md"), true);
  assert.equal(lands("reference/a.md", "/vol/agents/sales/.config/x"), true);
});

test("it may not land outside the agent's folder", () => {
  for (const landing of [
    "/vol/data/mastra.db",
    "/vol/agents/other/secret.txt",
    "/vol/agents/sales-two/notes.md", // a sibling whose name merely starts the same
    "/vol/agents",
    "/proc/self/environ",
    "/etc/passwd",
  ]) {
    assert.equal(lands("reference/x", landing), false, landing);
    assert.equal(lands("users/u1/workspace/x", landing), false, landing);
  }
});

test("a personal tree stays with its person", () => {
  assert.equal(lands("users/u1/workspace/a.txt", "/vol/agents/sales/users/u1/workspace/a.txt"), true);
  assert.equal(lands("users/u1/workspace/a.txt", "/vol/agents/sales/users/u1/other/b.txt"), true);
  assert.equal(lands("users/u1/workspace/a.txt", "/vol/agents/sales/users/u2/workspace/a.txt"), false);
  assert.equal(lands("users/u1/workspace/a.txt", "/vol/agents/sales/notes.md"), false);
  assert.equal(lands("users/u1/workspace/a.txt", "/vol/agents/sales/.home/p-u1/token"), false);
  assert.equal(lands(".home/p-u1/x", "/vol/agents/sales/.home/p-u1/x"), true);
  assert.equal(lands(".home/p-u1/x", "/vol/agents/sales/.home/p-u2/x"), false);
  // Asked for from a shared tree, it must not land in anyone's personal tree.
  assert.equal(lands("reference/a.md", "/vol/agents/sales/users/u2/workspace/a.txt"), false);
  assert.equal(lands("skills/a.md", "/vol/agents/sales/.home/p-u2/token"), false);
  // The bare tree is itself, not one person's folder.
  assert.equal(lands("users", "/vol/agents/sales/users"), true);
  assert.equal(lands("users", "/vol/agents/sales/users/u2"), false);
});

test("a Project is reachable through projects/ only, and only one the agent is in", () => {
  assert.equal(lands("projects/p1/page.md", "/vol/projects/p1/page.md"), true);
  assert.equal(lands("projects/p1", "/vol/projects/p1"), true);
  assert.equal(lands("projects/p2/page.md", "/vol/projects/p2/page.md"), false);
  assert.equal(lands("reference/page.md", "/vol/projects/p1/page.md"), false);
  assert.equal(lands("users/u1/workspace/page.md", "/vol/projects/p1/page.md"), false);
  assert.equal(lands("projects/p1/page.md", "/vol/projects/p10/page.md"), false);
});

test("slugs and request paths cannot name anything outside agents/<slug>", () => {
  assert.equal(agentWorkspaceRoot("/vol", "sales"), "/vol/agents/sales");
  for (const slug of ["", "..", "../x", "a/b", ".hidden", "a b"]) assert.equal(agentWorkspaceRoot("/vol", slug), null, slug);
  assert.equal(lexicalWorkspacePath("/vol/agents/sales", "/notes.md"), "/vol/agents/sales/notes.md");
  assert.equal(lexicalWorkspacePath("/vol/agents/sales", ""), "/vol/agents/sales");
  assert.equal(lexicalWorkspacePath("/vol/agents/sales", "../other/x"), null);
  assert.equal(lexicalWorkspacePath("/vol/agents/sales", "a/../../other"), null);
});
