import { createSkillTools, createWorkspaceTools, WORKSPACE_TOOLS } from "@mastra/core/workspace";

import type { RuntimeEnv } from "./config.js";
import { workspaceFor } from "./workspace.js";

/**
 * The always-on tool roster: what every agent carries before anything is
 * attached, and what no `tool_names` can add or remove.
 *
 * This exists because the control plane had to hand-maintain the same list to
 * render the Tools screen's "Built-in tools" dialog, and a hand-maintained
 * mirror of someone else's registration logic drifts — it promised
 * `mastra_workspace_ast_edit` (which core registers only when `@ast-grep/napi`
 * resolves; the image ships no such dependency) while omitting search, index,
 * lsp_inspect and the three skill tools. Serving the roster from here makes
 * the runtime the single source of truth: the UI renders what the agent
 * computer actually built, so a Mastra upgrade that adds or drops a tool shows
 * up in the UI instead of silently making it lie.
 *
 * Derived from the SAME two functions the Agent uses, not from a list:
 * `createWorkspaceTools` (filesystem/sandbox/search/lsp, gated internally on
 * what the workspace config wires) and `createSkillTools` (the `skill` trio,
 * which the Agent adds from `workspace.skills`). Nothing here enumerates ids.
 */
export type BuiltinToolGroup = "filesystem" | "sandbox" | "search" | "skills" | "other";

export type BuiltinToolEntry = {
  id: string;
  group: BuiltinToolGroup;
  description: string;
  /**
   * Whether the tool suspends for a human. False for every built-in today —
   * `workspace.ts` removed the `delete` / `execute_command` gates on purpose —
   * but reported rather than assumed, so the UI stops promising "Allow" the
   * moment that changes.
   */
  requiresApproval: boolean;
};

/**
 * Core's bucket for a workspace tool id, mapped to the groups the Tools screen
 * renders. Built by reversing `WORKSPACE_TOOLS` rather than by listing ids, so
 * a new tool in an existing bucket groups itself; an unrecognized bucket falls
 * to "other" so it still surfaces instead of hiding. LSP folds into "search" —
 * one tool does not earn its own section.
 */
const WORKSPACE_BUCKET_GROUPS: Record<string, BuiltinToolGroup> = {
  FILESYSTEM: "filesystem",
  SANDBOX: "sandbox",
  SEARCH: "search",
  LSP: "search",
};

function workspaceToolGroups(): Map<string, BuiltinToolGroup> {
  const groups = new Map<string, BuiltinToolGroup>();
  for (const [bucket, ids] of Object.entries(
    WORKSPACE_TOOLS as Record<string, Record<string, string>>,
  )) {
    const group = WORKSPACE_BUCKET_GROUPS[bucket] ?? "other";
    for (const id of Object.values(ids)) groups.set(id, group);
  }
  return groups;
}

/** Exported for the test that pins grouping against core's constant. */
export function groupForBuiltinTool(id: string, skillToolIds: ReadonlySet<string>): BuiltinToolGroup {
  if (skillToolIds.has(id)) return "skills";
  return workspaceToolGroups().get(id) ?? "other";
}

function describe(tool: unknown): string {
  const description = (tool as { description?: unknown } | undefined)?.description;
  return typeof description === "string" ? description : "";
}

/**
 * Core accepts `requireApproval` as a boolean OR a predicate function. A
 * predicate cannot be evaluated without the call's arguments, and "sometimes
 * needs approval" must not be reported as "never" — so any declaration at all
 * counts as gated (the same conservative read `voice/tool-policy.ts` applies).
 */
function requiresApproval(tool: unknown): boolean {
  const declared = (tool as { requireApproval?: unknown } | undefined)?.requireApproval;
  return declared != null && declared !== false;
}

/**
 * Identical for every agent — `workspaceFor` varies only the paths, never
 * which tools register — and fixed for the life of the process, so it is built
 * once and reused. Cleared by nothing: a change here means a new image.
 */
let cached: Promise<BuiltinToolEntry[]> | null = null;

export function listBuiltinTools(env: RuntimeEnv, slug: string): Promise<BuiltinToolEntry[]> {
  cached = cached ?? buildBuiltinTools(env, slug);
  return cached;
}

async function buildBuiltinTools(env: RuntimeEnv, slug: string): Promise<BuiltinToolEntry[]> {
  const workspace = workspaceFor(env, slug);
  const tools: Record<string, unknown> = await createWorkspaceTools(workspace);
  // The Agent adds these from `workspace.skills` (Agent#listSkillTools), so
  // they are not in createWorkspaceTools' output but ARE on every agent.
  const skillTools: Record<string, unknown> = workspace.skills
    ? createSkillTools(workspace.skills)
    : {};
  const skillToolIds = new Set(Object.keys(skillTools));
  return Object.entries({ ...tools, ...skillTools })
    .map(([id, tool]) => ({
      id,
      group: groupForBuiltinTool(id, skillToolIds),
      description: describe(tool),
      requiresApproval: requiresApproval(tool),
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
}
