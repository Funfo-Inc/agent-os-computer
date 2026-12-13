/**
 * Tool ids renamed after agents had already stored them.
 *
 * An agent's `tool_names` live in this runtime's editor storage (the version
 * snapshot's `tools` record), and an id the registry doesn't know is dropped
 * silently at build — so a rename without an alias would quietly strip the
 * tool from every agent that carried it. Every read of stored tool names
 * (row load, editor/version reads) and every write (editor saves, admin
 * payloads) goes through `canonicalToolIds`, so old rows keep their tools and
 * converge onto the new ids on their next save.
 *
 * Keep entries forever: rows and version history written before a rename can
 * surface at any time, and the control plane may keep sending an old id while
 * part of the fleet still runs an image that predates the new one.
 *
 * A leaf module (no imports) so the storage helpers can use it without pulling
 * in the tool registry.
 */
export const RENAMED_TOOL_IDS: Readonly<Record<string, string>> = {
  // The HQ feed's lanes became "groups" (runtime 0.123.0).
  feed_post: "group_post",
  feed_read: "group_read",
  feed_channel_create: "group_create",
  // "Task" came to mean an agent's own scheduled work and the board's tickets
  // became "Project tasks" (runtime 0.149.0): the board tools moved to
  // `project_task_*`, and the chat-tab tool from `schedule_manage` to
  // `task_manage`. The new `task_manage` is NOT an alias target of any old
  // `task_*` id — those were always the board tools.
  // Then one kind of task (2026-12-10), and in runtime 0.387.0 the four board
  // tools became `task_assign` (tasks for people); an agent's own work stays
  // `task_manage`. Both generations of the board ids point at it: one hop.
  task_list: "task_assign",
  task_create: "task_assign",
  task_update: "task_assign",
  task_comment: "task_assign",
  project_task_list: "task_assign",
  project_task_create: "task_assign",
  project_task_update: "task_assign",
  project_task_comment: "task_assign",
  schedule_manage: "task_manage",
  // `project_create` grew an `update` action and became `project_manage`
  // (runtime 0.299.0), so every agent that could create Projects can now
  // rename them too, with no backfill.
  project_create: "project_manage",
};

export function canonicalToolId(id: string): string {
  return RENAMED_TOOL_IDS[id] ?? id;
}

/** Canonical ids, order-preserving, deduped (an old and a new id collapse). */
export function canonicalToolIds(ids: readonly string[]): string[] {
  return [...new Set(ids.map(canonicalToolId))];
}
