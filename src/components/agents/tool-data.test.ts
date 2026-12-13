import assert from "node:assert/strict";
import { test } from "node:test";

import {
  buildWorkspaceToolGroups,
  humanizeBuiltinToolId,
  workspaceToolGroups,
} from "@/components/agents/tool-data";
import type { BuiltinTool } from "@/components/agents/types";

/**
 * The "Built-in tools" dialog renders the agent computer's live roster when it
 * reports one and a static fallback when it does not. These pin the seam: the
 * fallback exists precisely for tenants whose runtime predates the endpoint,
 * so "no roster" must never render as "no built-in tools".
 */

function builtin(over: Partial<BuiltinTool> & { id: string }): BuiltinTool {
  return {
    group: "filesystem",
    description: "",
    requiresApproval: false,
    ...over,
  };
}

const ids = (groups: ReturnType<typeof buildWorkspaceToolGroups>) =>
  groups.flatMap((group) => group.tools.map((tool) => tool.id));

test("no roster from the agent computer falls back to the static list", () => {
  for (const absent of [null, undefined, []]) {
    assert.deepEqual(buildWorkspaceToolGroups(absent), workspaceToolGroups);
  }
});

test("the static fallback still describes a real agent — no ast_edit, and search/skills present", () => {
  const fallback = ids(workspaceToolGroups);
  assert.ok(!fallback.includes("mastra_workspace_ast_edit"));
  // Core registers lsp_inspect only when the workspace configures LSP, and ours doesn't.
  assert.ok(!fallback.includes("mastra_workspace_lsp_inspect"));
  for (const id of ["mastra_workspace_search", "skill_search"]) {
    assert.ok(fallback.includes(id), id);
  }
});

test("a live roster replaces the static groups and keeps the runtime's ids", () => {
  const groups = buildWorkspaceToolGroups([
    builtin({ id: "mastra_workspace_read_file" }),
    builtin({ id: "skill_search", group: "skills" }),
  ]);
  assert.deepEqual(ids(groups).slice(0, 2), ["mastra_workspace_read_file", "skill_search"]);
  assert.deepEqual(
    groups.filter((g) => !g.availability).map((g) => g.title),
    ["Filesystem", "Skills"],
  );
});

test("groups render in a fixed order regardless of the order tools arrive in", () => {
  const groups = buildWorkspaceToolGroups([
    builtin({ id: "skill", group: "skills" }),
    builtin({ id: "mastra_workspace_search", group: "search" }),
    builtin({ id: "mastra_workspace_execute_command", group: "sandbox" }),
    builtin({ id: "mastra_workspace_read_file", group: "filesystem" }),
  ]);
  assert.deepEqual(
    groups.filter((g) => !g.availability).map((g) => g.title),
    ["Filesystem", "Sandbox", "Search & code intelligence", "Skills"],
  );
});

test("the self-management pair survives a live roster — it is not an agent computer tool", () => {
  const groups = buildWorkspaceToolGroups([builtin({ id: "mastra_workspace_read_file" })]);
  const selfGroup = groups.find((g) => g.availability);
  assert.ok(selfGroup, "self-management group missing");
  assert.deepEqual(
    selfGroup.tools.map((t) => t.id),
    ["self_capabilities", "self_update"],
  );
});

test("a tool this app has never heard of is still shown, with a humanized label", () => {
  const groups = buildWorkspaceToolGroups([
    builtin({ id: "mastra_workspace_brand_new_thing", group: "filesystem" }),
  ]);
  assert.deepEqual(
    groups[0].tools.map((t) => t.label),
    ["Brand new thing"],
  );
});

test("an unrecognized group buckets into 'Other built-ins' and sorts last", () => {
  const groups = buildWorkspaceToolGroups([
    builtin({ id: "something_new", group: "quantum" }),
    builtin({ id: "mastra_workspace_read_file", group: "filesystem" }),
  ]);
  const titles = groups.filter((g) => !g.availability).map((g) => g.title);
  assert.deepEqual(titles, ["Filesystem", "Other built-ins"]);
});

test("a gated built-in is marked so the dialog stops promising 'Allow'", () => {
  const groups = buildWorkspaceToolGroups([
    builtin({ id: "mastra_workspace_delete", requiresApproval: true }),
    builtin({ id: "mastra_workspace_read_file" }),
  ]);
  assert.deepEqual(
    groups[0].tools.map((t) => t.approval ?? null),
    ["always", null],
  );
});

test("humanizeBuiltinToolId strips the runtime prefix and reads as a phrase", () => {
  assert.equal(humanizeBuiltinToolId("mastra_workspace_get_process_output"), "Get process output");
  assert.equal(humanizeBuiltinToolId("skill_read"), "Skill read");
  assert.equal(humanizeBuiltinToolId("mastra_workspace_"), "mastra_workspace_");
});
