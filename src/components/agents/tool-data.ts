import { BookOpen, Command, FileCode2, Search, Wrench } from "lucide-react";

import type { BuiltinTool, CatalogTool, WorkspaceToolGroup } from "./types";

/**
 * FALLBACK copy of the tools every agent carries without anything being
 * attached. The live roster comes from the agent computer
 * (`builtinTools` on /api/agents/tools, derived in its `builtin-tools.ts`) and
 * `buildWorkspaceToolGroups` below prefers it; this list renders only for
 * tenants on a runtime image older than that endpoint.
 *
 * This mirrors the agent computer's real execution roster, NOT
 * `WORKSPACE_TOOLS` in @mastra/core: that constant names ids the framework
 * *can* expose, and the runtime's `Workspace` config decides which are
 * actually wired (`apps/mastra-runtime/src/workspace.ts`). Two consequences
 * worth stating, because the list drifted on both before:
 *
 * - **`mastra_workspace_ast_edit` is deliberately absent.** Core registers it
 *   only when `@ast-grep/napi` resolves, and the runtime image does not ship
 *   that package — so no agent has it. `src/lib/chat/workspace-events.ts`
 *   still knows the id, which is fine: reacting to a tool call we might one
 *   day see costs nothing, whereas promising a capability here does.
 * - **Nothing carries an approval gate.** The runtime removed the gates on
 *   `delete` and `execute_command` (see the comment in `workspace.ts`: an
 *   isolated per-tenant VM bounds the blast radius, and the suspend/resume
 *   round trip broke ordinary scripting and stalled unattended runs).
 *   Destructive-action safety rides the agent prompt instead. Every entry
 *   below therefore leaves `approval` unset — do not restore it from memory,
 *   check the tool's `requireApproval` on a live agent first.
 *
 * Verified against a real agent's `getToolsForExecution` roster: 17 built-ins,
 * all ungated. The self-management pair is listed separately because it is the
 * one group that is NOT unconditional (see `availability`).
 */
export const workspaceToolGroups: WorkspaceToolGroup[] = [
  {
    title: "Filesystem",
    icon: FileCode2,
    tools: [
      { id: "mastra_workspace_read_file", label: "Read file" },
      { id: "mastra_workspace_list_files", label: "List files" },
      { id: "mastra_workspace_file_stat", label: "File stat" },
      { id: "mastra_workspace_grep", label: "Grep" },
      { id: "mastra_workspace_mkdir", label: "Make directory" },
      { id: "mastra_workspace_write_file", label: "Write file" },
      { id: "mastra_workspace_edit_file", label: "Edit file" },
      { id: "mastra_workspace_delete", label: "Delete" },
    ],
  },
  {
    title: "Sandbox",
    icon: Command,
    tools: [
      { id: "mastra_workspace_execute_command", label: "Execute command" },
      { id: "mastra_workspace_get_process_output", label: "Get process output" },
      { id: "mastra_workspace_kill_process", label: "Kill process" },
    ],
  },
  {
    // Search rides the workspace's BM25 index (`bm25: true` in workspace.ts);
    // without it `skill_search` and this pair return nothing at all.
    title: "Search & code intelligence",
    icon: Search,
    tools: [
      { id: "mastra_workspace_search", label: "Search files" },
      { id: "mastra_workspace_index", label: "Index for search" },
    ],
  },
  {
    // Skill discovery/loading, wired by `Workspace.skills`. Distinct from the
    // attachable `skill_upsert`, which IS a catalog tool and lives in
    // tool_names — these three are always on and never appear there.
    title: "Skills",
    icon: BookOpen,
    tools: [
      { id: "skill", label: "Activate skill" },
      { id: "skill_read", label: "Read skill file" },
      { id: "skill_search", label: "Search skills" },
    ],
  },
  // Self-service configuration (`apps/mastra-runtime/src/tools/self-tools.ts`).
  // Injected per turn by the agent computer rather than stored in tool_names,
  // so it never appears in the attached list or the catalog picker — this
  // group is the only place an operator can see that the pair exists. Web
  // chat only, and only for the agent itself: reconfiguring OTHER agents
  // stays with the Agent Manager.
  {
    title: "Self-management",
    icon: Wrench,
    availability: "In web chat, for this agent only",
    tools: [
      { id: "self_capabilities", label: "Read its own tools, skills and instructions" },
      { id: "self_update", label: "Change its own tools, skills and instructions" },
    ],
  },
];

export const firstPartyToolCatalog: CatalogTool[] = [];

/**
 * Display names for the built-in ids. The agent computer reports ids and
 * groups; naming stays here because these strings are translated
 * (`src/lib/i18n/dictionary.ts`) and a runtime has no business shipping UI
 * copy. An id with no entry falls back to a humanized form rather than being
 * dropped — the whole point of serving the roster is that a tool we have not
 * heard of still shows up.
 */
const BUILTIN_TOOL_LABELS: Record<string, string> = {
  mastra_workspace_read_file: "Read file",
  mastra_workspace_list_files: "List files",
  mastra_workspace_file_stat: "File stat",
  mastra_workspace_grep: "Grep",
  mastra_workspace_mkdir: "Make directory",
  mastra_workspace_write_file: "Write file",
  mastra_workspace_edit_file: "Edit file",
  mastra_workspace_ast_edit: "AST edit",
  mastra_workspace_delete: "Delete",
  mastra_workspace_execute_command: "Execute command",
  mastra_workspace_get_process_output: "Get process output",
  mastra_workspace_kill_process: "Kill process",
  mastra_workspace_search: "Search files",
  mastra_workspace_index: "Index for search",
  mastra_workspace_lsp_inspect: "Inspect code (LSP)",
  skill: "Activate skill",
  skill_read: "Read skill file",
  skill_search: "Search skills",
};

/** Section heading + icon per group key the agent computer reports. */
const BUILTIN_GROUP_DISPLAY: Record<string, { title: string; icon: WorkspaceToolGroup["icon"] }> = {
  filesystem: { title: "Filesystem", icon: FileCode2 },
  sandbox: { title: "Sandbox", icon: Command },
  search: { title: "Search & code intelligence", icon: Search },
  skills: { title: "Skills", icon: BookOpen },
  other: { title: "Other built-ins", icon: Wrench },
};

/** Render order; anything the agent computer reports outside it lands last. */
const BUILTIN_GROUP_ORDER = ["filesystem", "sandbox", "search", "skills", "other"];

/**
 * `mastra_workspace_get_process_output` -> "Get process output". Only ever
 * reached for an id this app has not been taught, so it is deliberately dumb:
 * legible beats clever, and the real fix is adding it to the label map.
 */
export function humanizeBuiltinToolId(id: string): string {
  const words = id.replace(/^mastra_workspace_/, "").replace(/^mastra_/, "").split("_");
  const text = words.join(" ").trim();
  if (!text) return id;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * The groups the "Built-in tools" dialog renders: the agent computer's live
 * roster when it sends one, the static list above when it does not (older
 * image), plus the self-management pair — which is NOT part of that roster,
 * being a lane-gated first-party auto-attach rather than a workspace tool, so
 * it is appended either way.
 */
export function buildWorkspaceToolGroups(
  builtinTools: readonly BuiltinTool[] | null | undefined,
): WorkspaceToolGroup[] {
  if (!builtinTools || builtinTools.length === 0) return workspaceToolGroups;

  const byGroup = new Map<string, WorkspaceToolGroup["tools"]>();
  for (const tool of builtinTools) {
    const key = tool.group in BUILTIN_GROUP_DISPLAY ? tool.group : "other";
    const tools = byGroup.get(key) ?? [];
    tools.push({
      id: tool.id,
      label: BUILTIN_TOOL_LABELS[tool.id] ?? humanizeBuiltinToolId(tool.id),
      // Core reports a boolean; the dialog's finer "sensitive" tier has no
      // counterpart there, so a gated built-in reads as a plain approval.
      ...(tool.requiresApproval ? { approval: "always" as const } : {}),
    });
    byGroup.set(key, tools);
  }

  const ranked = [...byGroup.keys()].sort((a, b) => {
    const ia = BUILTIN_GROUP_ORDER.indexOf(a);
    const ib = BUILTIN_GROUP_ORDER.indexOf(b);
    return (ia === -1 ? BUILTIN_GROUP_ORDER.length : ia) - (ib === -1 ? BUILTIN_GROUP_ORDER.length : ib);
  });
  const live = ranked.map((key) => ({
    ...(BUILTIN_GROUP_DISPLAY[key] ?? BUILTIN_GROUP_DISPLAY.other),
    tools: byGroup.get(key) ?? [],
  }));
  return [...live, ...workspaceToolGroups.filter((group) => group.availability)];
}
