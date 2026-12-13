// Phone hand-offs originate from an unauthenticated caller, even when caller
// ID looks familiar. Expose only the fixed team-only roster below. Unknown
// tools, shell, browser and external writes are withheld. A member starts a
// new turn to authorize follow-up work. Delegated children inherit call_origin.

export const CALL_ORIGIN_CONTEXT_KEY = "call_origin";

const CALLER_SAFE_TOOL_IDS: ReadonlySet<string> = new Set([
  // Reading the agent's own files.
  "mastra_workspace_read_file",
  "mastra_workspace_list_files",
  "mastra_workspace_grep",
  "mastra_workspace_file_stat",
  "mastra_workspace_search",
  "mastra_workspace_versions",
  // Web search. Not the URL fetchers (exa_get_contents, gemini_url_context):
  // a fetched URL is a way to send data out.
  "exa_web_search",
  "brave_web_search",
  // Projects: reading, and team-only writes (rows, tasks for people). Not
  // project_upsert — pages, including the Reception guide, need a member's turn.
  "project_list",
  "project_search",
  "project_read",
  "project_history",
  "table_list",
  "table_query",
  "table_row_add",
  "table_rows_add",
  "table_row_update",
  // A callback for a colleague is a task for them. Stored rows that still list
  // project_task_* or the pre-0.149.0 task_* ids resolve to it at build.
  "task_assign",
  // Telling the team.
  "group_read",
  "group_post",
  "project_chat_post",
  "member_list",
  // Asking a teammate; the child run inherits this restriction.
  "agent_list",
  "agent_get",
  "agent_run",
  "agent_directory",
  // Bookkeeping that changes nothing anyone else sees.
  "read_todos",
  "write_todos",
  "progress_update",
  "self_capabilities",
  "tool_catalog_list",
  "skill_library_list",
]);

type ContextLike = { get?: (key: string) => unknown } | Record<string, unknown> | undefined | null;

function readKey(context: ContextLike, key: string): unknown {
  if (!context) return undefined;
  if (typeof (context as { get?: unknown }).get === "function") {
    return (context as { get: (k: string) => unknown }).get(key);
  }
  return (context as Record<string, unknown>)[key];
}

export function isCallerOriginRun(context: ContextLike): boolean {
  const value = readKey(context, CALL_ORIGIN_CONTEXT_KEY);
  return typeof value === "string" && value.length > 0;
}

/** A caller may request team work, but cannot authorize external side effects.
 * A team member can start a normal follow-up turn to perform those actions. */
export function callerOriginTools<T>(tools: Record<string, T>, context: ContextLike): Record<string, T> {
  if (!isCallerOriginRun(context)) return tools;
  return Object.fromEntries(Object.entries(tools).filter(([name]) => CALLER_SAFE_TOOL_IDS.has(name)));
}
