import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import { sanitizeWorkspaceSegment } from "../config.js";
import { resolveWorkspaceIdentity, WORKSPACE_CONVERSATION_CONTEXT_KEY } from "../workspace-scope.js";

export const WRITE_TODOS_TOOL_ID = "write_todos";
export const READ_TODOS_TOOL_ID = "read_todos";
const TODOS_FILENAME = ".todos.json";

const todoItemSchema = z.object({
  content: z.string().min(1).describe("Brief, actionable description of the task."),
  status: z
    .enum(["pending", "in_progress", "completed"])
    .describe("Lifecycle state of the todo item."),
});

export const TODOS_SYSTEM_PROMPT = `## Task tracking with write_todos

You have access to the \`write_todos\` tool for managing and planning complex objectives.

Use it for complex objectives to track each step and give the user visibility into your progress. It's especially helpful for breaking large objectives into smaller, parallel-discoverable steps.

Mark todos as completed AS SOON AS you finish each step — do not batch updates.

For simple objectives that need only a few steps, complete the work directly and do NOT use this tool.

## Storage

The list is persisted in the current thread workspace at \`users/<your-user>/workspace/<thread_id>/${TODOS_FILENAME}\`. This file is managed state — do NOT edit it directly with \`mastra_workspace_write_file\`, \`mastra_workspace_edit_file\`, or any other file-write tool. Always use \`write_todos\` (which replaces the entire list) and \`read_todos\` (which returns the parsed list). If you see \`${TODOS_FILENAME}\` in a directory listing, that's expected.

Never call \`write_todos\` multiple times in parallel.`;

export const writeTodosTool = createTool({
  id: WRITE_TODOS_TOOL_ID,
  description: `Use this tool to create and manage a structured task list for your current work session. This helps you track progress, organize complex tasks, and demonstrate thoroughness to the user.

The list is persisted to the current thread workspace (\`users/<user>/workspace/<thread_id>/${TODOS_FILENAME}\`) and REPLACES the entire previous list on each call. Always include every task you want to keep — not just the changes.

Only use this tool if you think it will be helpful in staying organized. If the user's request is trivial and takes fewer than 3 steps, it is better to NOT use this tool and just do the task directly.

## When to Use This Tool
1. Complex multi-step tasks — when a task requires 3 or more distinct steps
2. Non-trivial tasks requiring careful planning or multiple operations
3. User explicitly requests a todo list
4. User provides multiple tasks (numbered or comma-separated)
5. The plan may need future revisions based on results from earlier steps

## When NOT to Use
1. A single, straightforward task
2. Trivial tasks where tracking provides no benefit
3. Tasks completable in fewer than 3 trivial steps
4. Purely conversational or informational requests

## How to Use
1. When starting a task, mark it as in_progress BEFORE beginning work.
2. When finishing a task, mark it completed IMMEDIATELY — never batch completions.
3. You can update multiple items in one call (e.g. mark current complete and next in_progress together).
4. Revise the list freely: add discovered tasks, delete obsolete ones. Don't change completed items.
5. NEVER call this tool multiple times in parallel — it replaces the entire list, so concurrent calls create ambiguity.

## Task States
- pending: not yet started
- in_progress: currently being worked on. Multiple items can be in_progress if they are independent and parallelizable.
- completed: fully finished. Do NOT mark complete if there are unresolved issues, partial work, blockers, or unmet quality standards.

## Rule of thumb
Unless every task is completed, you should always have at least one task in_progress so the user can see what you're working on.`,
  inputSchema: z.object({
    todos: z
      .array(todoItemSchema)
      .describe(
        "Complete updated list of todo items. REPLACES the existing list — include every task you want to keep.",
      ),
  }),
  outputSchema: z.object({
    path: z.string(),
    count: z.number().int().nonnegative(),
    todos: z.array(todoItemSchema),
  }),
  execute: async (input, context) => {
    const filesystem = context?.workspace?.filesystem;
    if (!filesystem) {
      throw new Error(
        "write_todos requires a workspace filesystem. The runtime did not provide one for this tool call.",
      );
    }
    const path = resolveTodosPath(context);
    await filesystem.writeFile(path, JSON.stringify(input.todos, null, 2), {
      recursive: true,
    });
    return { path, count: input.todos.length, todos: input.todos };
  },
});

export const readTodosTool = createTool({
  id: READ_TODOS_TOOL_ID,
  description:
    "Read the current todo list from the thread workspace (`users/<user>/workspace/<thread_id>/.todos.json`). Use this when you need to recall task status after context compaction or before deciding the next step. Returns an empty list if no todos exist yet.",
  inputSchema: z.object({}),
  outputSchema: z.object({
    path: z.string(),
    count: z.number().int().nonnegative(),
    todos: z.array(todoItemSchema),
  }),
  execute: async (_input, context) => {
    const filesystem = context?.workspace?.filesystem;
    if (!filesystem) {
      throw new Error(
        "read_todos requires a workspace filesystem. The runtime did not provide one for this tool call.",
      );
    }
    const path = resolveTodosPath(context);
    const exists = await filesystem.exists(path);
    if (!exists) return { path, count: 0, todos: [] };
    let raw: unknown;
    try {
      raw = await filesystem.readFile(path);
    } catch {
      return { path, count: 0, todos: [] };
    }
    const text = typeof raw === "string" ? raw : Buffer.isBuffer(raw) ? raw.toString("utf-8") : "";
    try {
      const todos = z.array(todoItemSchema).parse(JSON.parse(text));
      return { path, count: todos.length, todos };
    } catch {
      // File exists but is corrupt — surface empty rather than crashing the loop.
      return { path, count: 0, todos: [] };
    }
  },
});

/**
 * Where this run's list lives: inside the folder the run may write. A shared
 * conversation (a Project discussion, a group, a Lark group chat) sees only
 * `users/<person>/workspace/<conversation>/`, and its turns carry the
 * conversation key, not a `session_id`; a channel sender's folder is named
 * after the platform and sender. Both used to land on the person's workspace
 * root, which such a turn may not touch, so every call failed ("not part of
 * this conversation"). A teammate run inside a conversation keeps its own list
 * in a subfolder named after its thread, so two at once don't share one.
 */
export function resolveTodosPath(context: unknown): string {
  const requestContext = isRecord(context) && isRecord(context.requestContext)
    ? (context.requestContext as { get?: (key: string) => unknown })
    : null;
  const get = (key: string) => requestContext?.get?.(key);
  const rawThread = get("session_id") ?? get("thread_id") ?? get("threadId") ?? get("sessionId");
  const threadSegment = sanitizeWorkspaceSegment(rawThread, "");
  const identity = resolveWorkspaceIdentity({ get: (key) => get(key) });
  const conversation = sanitizeWorkspaceSegment(get(WORKSPACE_CONVERSATION_CONTEXT_KEY), "");
  const workspaceUser = identity?.workspaceUser ?? "anonymous";
  const folder = identity?.threadId || threadSegment;
  const ownThread = conversation && threadSegment && threadSegment !== conversation ? `/${threadSegment}` : "";
  const workspaceRoot = folder
    ? `users/${workspaceUser}/workspace/${folder}${ownThread}`
    : `users/${workspaceUser}/workspace`;
  return `${workspaceRoot}/${TODOS_FILENAME}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
