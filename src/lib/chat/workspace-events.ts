/** Dispatched when an agent tool mutates files under the runtime workspace. */
export const AGENT_OS_WORKSPACE_CHANGED_EVENT = "agent-os:workspace-changed";

/** Runtime workspace tool ids that create, change, or remove files on disk. */
const WORKSPACE_MUTATING_TOOL_NAMES: ReadonlySet<string> = new Set([
  "mastra_workspace_write_file",
  "mastra_workspace_edit_file",
  "mastra_workspace_ast_edit",
  "mastra_workspace_mkdir",
  "mastra_workspace_delete",
  "mastra_workspace_execute_command",
]);

const WORKSPACE_MUTATING_TOOL_SUFFIXES = [
  "write_file",
  "edit_file",
  "ast_edit",
  "mkdir",
  "delete",
  "execute_command",
] as const;

export function isWorkspaceMutatingTool(toolName: string): boolean {
  if (WORKSPACE_MUTATING_TOOL_NAMES.has(toolName)) return true;
  const normalized = toolName
    .replace(/^mastra_workspace_/, "")
    .replace(/^mastra_/, "")
    .replace(/^workspace_/, "");
  return WORKSPACE_MUTATING_TOOL_SUFFIXES.includes(
    normalized as (typeof WORKSPACE_MUTATING_TOOL_SUFFIXES)[number],
  );
}

export function notifyWorkspaceChanged(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(AGENT_OS_WORKSPACE_CHANGED_EVENT));
}

/** Attachment staging on the runtime happens after POST /api/chat; poll briefly. */
const ATTACHMENT_STAGING_REFRESH_DELAYS_MS = [0, 1_500, 4_000] as const;

export function scheduleWorkspaceRefreshForAttachments(): void {
  if (typeof window === "undefined") return;
  for (const delayMs of ATTACHMENT_STAGING_REFRESH_DELAYS_MS) {
    window.setTimeout(() => notifyWorkspaceChanged(), delayMs);
  }
}
