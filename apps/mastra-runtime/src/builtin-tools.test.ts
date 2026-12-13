import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { listBuiltinTools, type BuiltinToolEntry } from "./builtin-tools";
import type { RuntimeEnv } from "./config";

/**
 * Drift alarm for the always-on tool roster.
 *
 * The roster is now SERVED to the control plane (`/admin/editor/tools` →
 * `builtinTools`), so the Tools screen renders whatever the agent computer
 * built rather than a hand-copied list — but the control plane still keeps a
 * static fallback for tenants on an older image, and that copy is what went
 * stale before: it promised `mastra_workspace_ast_edit`, which core registers
 * only when `@ast-grep/napi` resolves (the image ships no such dependency),
 * while omitting search, index, lsp_inspect and the three skill tools.
 *
 * Pin the set here, on the side that actually changes. A Mastra upgrade that
 * adds or drops a built-in fails this test, and whoever fixes it is pointed at
 * the fallback in the same breath. Cheap by construction: no agent, no model,
 * no stores — `listBuiltinTools` builds off the real `workspaceFor` config.
 */
const EXPECTED_BUILTIN_TOOL_IDS = [
  "mastra_workspace_delete",
  "mastra_workspace_edit_file",
  "mastra_workspace_execute_command",
  "mastra_workspace_file_stat",
  "mastra_workspace_get_process_output",
  "mastra_workspace_grep",
  "mastra_workspace_index",
  "mastra_workspace_kill_process",
  "mastra_workspace_list_files",
  "mastra_workspace_mkdir",
  "mastra_workspace_read_file",
  "mastra_workspace_search",
  "mastra_workspace_write_file",
  "skill",
  "skill_read",
  "skill_search",
];

const FALLBACK = "Update the fallback `workspaceToolGroups` in src/components/agents/tool-data.ts to match, then this list.";

let root: string | null = null;

after(async () => {
  if (root) await rm(root, { recursive: true, force: true });
});

async function roster(): Promise<BuiltinToolEntry[]> {
  root = root ?? (await mkdtemp(join(tmpdir(), "agent-os-builtin-tools-")));
  // The two fields `workspaceFor` reads. `sandboxIsolation` is spelled out
  // rather than left undefined so this builds the same sandbox the image does
  // (Dockerfile: MASTRA_SANDBOX_ISOLATION=none).
  const env = { root, sandboxIsolation: "none" } as RuntimeEnv;
  return listBuiltinTools(env, "probe");
}

test("the built-in roster is exactly what every agent carries", async () => {
  const ids = (await roster()).map((tool) => tool.id).sort();
  assert.deepEqual(ids, EXPECTED_BUILTIN_TOOL_IDS, `Built-in tools changed. ${FALLBACK}`);
});

test("the skill trio is included — the Agent adds it from workspace.skills, not createWorkspaceTools", async () => {
  const skills = (await roster()).filter((tool) => tool.group === "skills").map((t) => t.id);
  assert.deepEqual(skills.sort(), ["skill", "skill_read", "skill_search"]);
});

test("ast_edit stays out: core registers it only when @ast-grep/napi resolves, and the image has no such dependency", async () => {
  const ids = (await roster()).map((tool) => tool.id);
  assert.ok(
    !ids.includes("mastra_workspace_ast_edit"),
    `ast_edit is now available — add it back to the Tools screen's Filesystem group. ${FALLBACK}`,
  );
});

test("no built-in carries an approval gate", async () => {
  // workspace.ts deliberately removed the gates on delete/execute_command; the
  // Tools screen renders every entry as 'Allow' on the strength of that.
  const gated = (await roster()).filter((tool) => tool.requiresApproval).map((tool) => tool.id);
  assert.deepEqual(
    gated,
    [],
    "A built-in now suspends for approval — the served roster will mark it, but check the Tools screen's fallback too.",
  );
});

test("every entry is grouped into a bucket the Tools screen renders", async () => {
  // "other" is the safety net for a bucket core adds later; nothing should be
  // landing there today, and if something is, it wants a real home.
  const stray = (await roster()).filter((tool) => tool.group === "other").map((tool) => tool.id);
  assert.deepEqual(stray, [], "Ungrouped built-ins — map their bucket in builtin-tools.ts.");
});

test("every entry carries the description the model sees", async () => {
  const blank = (await roster()).filter((tool) => tool.description.trim().length === 0);
  assert.deepEqual(blank.map((tool) => tool.id), []);
});
